//! Per-instance local preferences. No shell, argument files or classpath overrides.
use super::*;
use anyhow::ensure;

fn flags(input: &str) -> Result<Vec<String>> {
    ensure!(input.len() <= 2048, "JVM 参数过长");
    let mut result = Vec::new();
    let mut keys = std::collections::HashSet::new();
    for token in input.split_whitespace() {
        let option = token.strip_prefix("-XX:").context("仅支持列出的 -XX: 性能参数")?;
        let key = if let Some(name) = option.strip_prefix('+').or_else(|| option.strip_prefix('-')) {
            match name {
                "UseG1GC" | "UseZGC" | "UseParallelGC" | "UseSerialGC" if option.starts_with('+') => "collector",
                "AlwaysPreTouch" | "UseStringDeduplication" | "DisableExplicitGC" | "ParallelRefProcEnabled" => name,
                _ => bail!("不支持的 JVM 参数：{token}"),
            }
        } else {
            let (name, value) = option.split_once('=').context("JVM 参数需要数值")?;
            let max = match name {
                "MaxGCPauseMillis" => 60000,
                "ParallelGCThreads" | "ConcGCThreads" | "ActiveProcessorCount" => 256,
                "InitiatingHeapOccupancyPercent" => 100,
                _ => bail!("不支持的 JVM 参数：{token}"),
            };
            ensure!(value.bytes().all(|b| b.is_ascii_digit()) &&
                value.parse::<u32>().is_ok_and(|n| (1..=max).contains(&n)), "JVM 参数数值无效：{token}");
            name
        };
        ensure!(keys.insert(key), "重复或冲突的 JVM 参数：{token}");
        result.push(token.to_owned());
    }
    Ok(result)
}

pub(super) fn validate(p: &Value, server: bool) -> Result<Value> {
    let raw = p["jvm"].as_str().context("JVM 参数格式错误")?;
    flags(raw)?;
    let display = p["display"].as_str().context("请选择显示模式")?;
    ensure!(display == "default" || (!server && matches!(display,"window"|"fullscreen")), "显示模式无效");
    let mut out = json!({"jvm":raw.trim(),"display":display});
    if display == "window" {
        let w = p["width"].as_u64().unwrap_or_default();
        let h = p["height"].as_u64().unwrap_or_default();
        ensure!((320..=16384).contains(&w) && (240..=16384).contains(&h), "窗口尺寸无效");
        out["width"] = json!(w);
        out["height"] = json!(h);
    }
    Ok(out)
}

pub(super) fn apply(args: &mut Vec<String>, config: &Value, server: bool) -> Result<()> {
    if config["launchOptions"].is_null() { return Ok(()); }
    let options = validate(&config["launchOptions"], server)?;
    let extra = flags(field(&options,"jvm")?)?;
    // Insert before loader JVM arguments, main class and @server-args file.
    args.splice(0..0, extra);
    match options["display"].as_str() {
        Some("fullscreen") => args.push("--fullscreen".into()),
        Some("window") => args.extend(["--width".to_owned(),options["width"].to_string(),
                                     "--height".to_owned(),options["height"].to_string()]),
        _ => {}
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn client_and_server_argument_boundaries() -> Result<()> {
        let mut client = vec!["-Xmx2048M".into(),"Main".into()];
        apply(&mut client,&json!({"launchOptions":{"display":"window","width":3840,"height":2160,
            "jvm":"-XX:+UseG1GC\n-XX:MaxGCPauseMillis=80"}}),false)?;
        assert_eq!(client, ["-XX:+UseG1GC","-XX:MaxGCPauseMillis=80","-Xmx2048M","Main","--width","3840","--height","2160"]);
        let mut server = vec!["-Xmx2048M".into(),"@server.txt".into()];
        apply(&mut server,&json!({"launchOptions":{"display":"default","jvm":"-XX:+AlwaysPreTouch"}}),true)?;
        assert_eq!(server[1], "-Xmx2048M");
        let full = json!({"launchOptions":{"display":"fullscreen","jvm":""}});
        assert!(apply(&mut server,&full,true).is_err());
        apply(&mut client,&full,false)?;
        assert_eq!(client.last().unwrap(),"--fullscreen");
        Ok(())
    }

    #[test]
    fn rejects_conflicts_and_overrides() {
        for s in ["-Xmx10G","@file","-jar another.jar","-XX:+UseG1GC -XX:+UseZGC",
                  "-XX:ParallelGCThreads=0","-XX:OnError=cmd","-XX:+AlwaysPreTouch -XX:-AlwaysPreTouch"] {
            assert!(flags(s).is_err(),"{s}");
        }
        assert!(validate(&json!({"jvm":"","display":"window","width":1,"height":900}),false).is_err());
    }

    #[test]
    fn preferences_survive_restart_and_invalid_save_is_rejected() -> Result<()> {
        let root=tempfile::tempdir()?;
        let e=Arc::new(Engine::new(root.path())?);
        let a=e.execute("create",&json!({"name":"Local","install":false}),Arc::new(|_|{}))?;
        let id=field(&a,"id")?;
        let mut p=json!({"id":id,"launchOptions":{"display":"fullscreen","jvm":""}});
        e.execute("configure",&p,Arc::new(|_|{}))?;
        p["launchOptions"]["jvm"]=json!("-jar");
        assert!(e.execute("configure",&p,Arc::new(|_|{})).is_err());
        drop(e);
        assert_eq!(Engine::new(root.path())?.config(id)["launchOptions"]["display"],"fullscreen");
        Ok(())
    }
}
