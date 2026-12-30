//! Local Bedrock processes and the deliberately small phone command surface.
use super::*;
use anyhow::ensure;
use std::process::Stdio;

fn supported() -> bool {
    cfg!(all(target_arch="x86_64", any(target_os="windows",target_os="linux")))
}
fn root(e:&Engine)->PathBuf { e.ws.root().join("bedrock") }
fn server_dir(e:&Engine,id:&str)->Result<PathBuf>{
    let raw=id.strip_prefix("bds-").context("Invalid Bedrock id")?;
    ensure!(uuid::Uuid::parse_str(raw)?.simple().to_string()==raw,"Invalid Bedrock id");
    let d=root(e).join(raw);
    ensure!(!d.is_symlink() && d.is_dir(),"Server unavailable");
    Ok(d)
}
fn binary()->&'static str { if cfg!(windows) {"bedrock_server.exe"} else {"bedrock_server"} }
fn official(data:&Value,windows:bool)->Result<String>{
    let (kind,folder)=if windows {("serverBedrockWindows","bin-win")} else {("serverBedrockLinux","bin-linux")};
    let link=data["result"]["links"].as_array().context("Missing downloads")?.iter()
        .find(|v|v["downloadType"]==kind).context("Bedrock download unavailable")?;
    let url=field(link,"downloadUrl")?;
    let prefix=format!("https://www.minecraft.net/bedrockdedicatedserver/{folder}/bedrock-server-");
    let version=url.strip_prefix(&prefix).and_then(|v|v.strip_suffix(".zip")).context("Unexpected Bedrock source")?;
    ensure!(version.split('.').count()>=3 && version.split('.').all(|n|n.parse::<u32>().is_ok()),"Invalid version");
    Ok(url.into())
}
fn download_server(dir:&Path)->Result<()>{
    let client=reqwest::blocking::Client::builder().https_only(true)
        .redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(300))
        .user_agent("Blocklink server manager").build()?;
    let data:Value=client.get("https://net-secondary.web.minecraft-services.net/api/v1.0/download/links").send()?.error_for_status()?.json()?;
    let url=official(&data,cfg!(windows))?;
    let mut archive=tempfile::NamedTempFile::new_in(dir.parent().context("Invalid root")?)?;
    let reply=client.get(url).send()?;
    ensure!(reply.status().as_u16()==200,"Minecraft download failed ({})",reply.status());
    let limit=1024*1024*1024u64;
    ensure!(std::io::copy(&mut reply.take(limit+1),archive.as_file_mut())?<=limit,"Bedrock archive too large");
    extract_zip(archive.path(),dir)?;
    ensure!(dir.join(binary()).is_file(),"Bedrock binary missing");
    #[cfg(unix)] {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir.join(binary()),fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}
fn properties(name:&str,port:u64)->Result<String>{
    ensure!((1024..=65534).contains(&port),"Invalid UDP port");
    ensure!(!name.trim().is_empty() && name.chars().count()<=40 && !name.chars().any(|c|c.is_control()||matches!(c,'='|'\\'|';'|'#')),"Invalid server name");
    Ok(format!("server-name={name}\nlevel-name=world\ngamemode=survival\ndifficulty=normal\nallow-cheats=false\nonline-mode=true\nserver-port={port}\nserver-portv6={}\nenable-lan-visibility=false\nmax-players=10\n",port+1))
}
fn install(e:&Engine,p:&Value,report:game::Reporter)->Result<Value>{
    ensure!(supported(),"Bedrock requires x64 Windows or Ubuntu");
    ensure!(p["eula"]==true,"Minecraft EULA required");
    let name=field(p,"name")?.trim();
    let port=p["port"].as_u64().context("UDP port required")?;
    let config=properties(name,port)?;
    let base=root(e);
    fs::create_dir_all(&base)?;
    ensure!(!base.is_symlink(),"Invalid server directory");
    let servers=bedrock_rows(e)?;
    ensure!(servers.len()<12,"Server limit reached");
    ensure!(!servers.iter().any(|v|v["port"].as_u64().is_some_and(|n|n.abs_diff(port)<2)),"UDP port in use");
    let tmp=tempfile::tempdir_in(&base)?;
    report("Downloading Minecraft Bedrock Server".into());
    download_server(tmp.path())?;
    fs::write(tmp.path().join("server.properties"),config)?;
    let uuid=uuid::Uuid::new_v4().simple().to_string();
    let id=format!("bds-{uuid}");
    write_json(&tmp.path().join("blocklink.json"),&json!({"name":name,"port":port,"id":id}))?;
    fs::rename(tmp.path(),base.join(uuid))?;
    Ok(json!({"id":id}))
}
// Startup evidence and process liveness are distinct from remote UDP
// reachability or a successful Bedrock client join.
fn startup_logged(dir:&Path)->bool {
    let path=dir.join("blocklink-server.log");
    if path.is_symlink(){return false}
    let Ok(file)=fs::File::open(path) else{return false};
    let mut bytes=Vec::new();
    if file.take(128*1024).read_to_end(&mut bytes).is_err(){return false}
    String::from_utf8_lossy(&bytes).lines().any(|line|line.trim_end().ends_with("Server started."))
}
fn wait_start(e:&Engine,id:&str,dir:&Path,timeout:Duration)->Result<()> {
    let deadline=std::time::Instant::now()+timeout;
    loop {
        ensure!(e.is_running(id),"Bedrock process exited before confirming startup; inspect the server log");
        if startup_logged(dir){
            ensure!(e.is_running(id),"Bedrock process exited after logging startup");
            return Ok(())
        }
        ensure!(std::time::Instant::now()<deadline,"Bedrock startup not confirmed; check the host process and log");
        std::thread::sleep(Duration::from_millis(100));
    }
}
fn bedrock_rows(e:&Engine)->Result<Vec<Value>>{
    let mut rows=Vec::new();
    if !root(e).exists(){return Ok(rows)}
    for item in fs::read_dir(root(e))?{
        let item=item?;
        let id=format!("bds-{}",item.file_name().to_string_lossy());
        let Ok(dir)=server_dir(e,&id) else {continue};
        let Ok(v)=read_json(&dir.join("blocklink.json")) else {continue};
        let running=e.is_running(&id);
        let readiness=if running && startup_logged(&dir){"startup_log"}else if running{"starting"}else{"stopped"};
        rows.push(json!({"id":id,"edition":"bedrock","name":v["name"],"port":v["port"],"running":running,"readiness":readiness}));
    }
    Ok(rows)
}
pub(super) fn snapshot(e:&Engine)->Result<Value>{
    let mut rows=bedrock_rows(e)?;
    for i in e.ws.instances()?{
        let id=&i.instance_id;
        let cfg=e.config(id);
        if cfg["server"]==true{
            let running=e.is_running(id);
            rows.push(json!({"id":id,"name":i.name,"port":cfg["port"],"running":running,"edition":"java","readiness":if running{"unverified"}else{"stopped"}}));
        }
    }
    Ok(json!({"servers":rows,"bedrock":supported()}))
}
pub(super) fn execute(e:&Engine,action:&str,p:&Value,report:game::Reporter)->Result<Value>{
    if action=="bds-create"{return install(e,p,report)}
    let id=field(p,"id")?;
    let dir=server_dir(e,id)?;
    ensure!(action=="bds-start" && supported(),"Unsupported server");
    ensure!(!e.is_running(id),"Already running");
    let meta=read_json(&dir.join("blocklink.json"))?;
    let port=meta["port"].as_u64().context("Invalid port")?;
    ensure!((1024..=65534).contains(&port),"Invalid port");
    let exe=dir.join(binary());
    ensure!(!exe.is_symlink() && exe.is_file(),"Bedrock binary missing");
    let log=fs::File::create(dir.join("blocklink-server.log"))?;
    let mut cmd=Command::new(exe);
    cmd.current_dir(&dir).stdin(Stdio::piped()).stdout(log.try_clone()?).stderr(log);
    #[cfg(target_os="linux")] cmd.env("LD_LIBRARY_PATH",&dir);
    let child=hidden(&mut cmd).spawn()?;
    e.children.lock().unwrap().insert(id.into(),child);
    report("Waiting for Bedrock startup log; remote join is not verified".into());
    wait_start(e,id,&dir,Duration::from_secs(60))?;
    Ok(json!({"started":true,"readiness":"startup_log","joinVerified":false}))
}
pub(super) fn control(e:&Arc<Engine>,p:&Value)->Result<Value>{
    let op=field(p,"op")?;
    if op=="list"{return snapshot(e)}
    if op=="create"{
        ensure!(p["eula"]==true,"Minecraft EULA required");
        let name=field(p,"name")?.trim();
        let port=p["port"].as_u64().context("Invalid port")?;
        properties(name,port)?;
        if p["edition"]=="bedrock"{
            ensure!(supported(),"Unsupported host");
            return Ok(e.job("bds-create".into(),json!({"name":name,"port":port,"eula":true})))
        }
        ensure!(p["edition"]=="java" && e.ws.instances()?.len()<30,"Invalid edition or server limit");
        let version=field(p,"version")?;
        ensure!(version.len()<24 && version.split('.').all(|n|n.parse::<u16>().is_ok()),"Invalid version");
        return Ok(e.job("create".into(),json!({"server":true,"name":name,"port":port,"minecraft":version,"loader":"vanilla","install":true})))
    }
    ensure!(matches!(op,"start"|"stop"),"Unknown server operation");
    let id=field(p,"id")?;
    if id.starts_with("bds-"){
        server_dir(e,id)?;
        if op=="start"{return Ok(e.job("bds-start".into(),json!({"id":id})))}
        let mut children=e.children.lock().unwrap();
        children.get_mut(id).and_then(|v|v.stdin.as_mut()).context("Bedrock is offline")?.write_all(b"stop\n")?;
        return Ok(json!({"stopping":true}))
    }
    e.ws.instance(id)?;
    ensure!(e.config(id)["server"]==true,"Server only");
    let action=if op=="start" {"launch"} else {"stop"};
    e.dispatch(action,json!({"id":id,"eula":p["eula"]==true}))
}

#[cfg(test)]
mod tests{
    use super::*;
    #[cfg(target_os="linux")]
    #[test] fn fixture_server_starts_and_receives_a_graceful_stop()->Result<()> {
        use std::os::unix::fs::PermissionsExt;
        let tmp=tempfile::tempdir()?;
        let e=Arc::new(Engine::new(tmp.path())?);
        let raw=uuid::Uuid::new_v4().simple().to_string();
        let id=format!("bds-{raw}");
        let dir=root(&e).join(raw);
        fs::create_dir_all(&dir)?;
        write_json(&dir.join("blocklink.json"),&json!({"port":19132,"name":"Sandbox"}))?;
        fs::write(dir.join(binary()),"#!/bin/sh\nsleep 0.3\necho Server started.\nread command\n[ \"$command\" = stop ] && echo saved > stopped\n")?;
        fs::set_permissions(dir.join(binary()),fs::Permissions::from_mode(0o700))?;
        let started=std::time::Instant::now();
        let response=execute(&e,"bds-start",&json!({"id":id}),Arc::new(|_|{}))?;
        assert!(started.elapsed()>=Duration::from_millis(250));
        assert_eq!(response["joinVerified"],false);
        assert_eq!(snapshot(&e)?["servers"][0]["readiness"],"startup_log");
        assert_eq!(snapshot(&e)?["servers"][0]["running"],true);
        control(&e,&json!({"op":"stop","id":id}))?;
        for _ in 0..100 {
            if !e.is_running(&id){break;}
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(!e.is_running(&id));
        assert_eq!(fs::read_to_string(dir.join("stopped"))?.trim(),"saved");
        Ok(())
    }
    #[cfg(target_os="linux")]
    #[test] fn fixture_early_exit_is_not_ready()->Result<()>{
        use std::os::unix::fs::PermissionsExt;
        let tmp=tempfile::tempdir()?;
        let e=Arc::new(Engine::new(tmp.path())?);
        let raw=uuid::Uuid::new_v4().simple().to_string();let id=format!("bds-{raw}");
        let dir=root(&e).join(raw);fs::create_dir_all(&dir)?;
        write_json(&dir.join("blocklink.json"),&json!({"port":19132,"name":"Failure"}))?;
        fs::write(dir.join(binary()),"#!/bin/sh\nexit 1\n")?;
        fs::set_permissions(dir.join(binary()),fs::Permissions::from_mode(0o700))?;
        let error=execute(&e,"bds-start",&json!({"id":id}),Arc::new(|_|{})).unwrap_err();
        assert!(error.to_string().contains("exited before"));
        assert_eq!(snapshot(&e)?["servers"][0]["readiness"],"stopped");
        Ok(())
    }
    #[test] fn source_and_properties(){
        let url="https://www.minecraft.net/bedrockdedicatedserver/bin-linux/bedrock-server-1.26.2.0.zip";
        let links=|u:&str|json!({"result":{"links":[{"downloadType":"serverBedrockLinux","downloadUrl":u}]}});
        assert_eq!(official(&links(url),false).unwrap(),url);
        assert!(official(&links("https://example.org/server.zip"),false).is_err());
        assert!(properties("World\nonline-mode=false",19132).is_err());
        assert!(properties("World",65535).is_err());
        assert!(properties("World",19132).unwrap().contains("server-portv6=19133"));
    }
    #[test] fn phone_cannot_launch_a_client_or_run_commands()->Result<()>{
        let tmp=tempfile::tempdir()?;
        let e=Arc::new(Engine::new(tmp.path())?);
        let game=e.execute("create",&json!({"name":"Play","server":false,"install":false}),Arc::new(|_|{}))?;
        assert!(control(&e,&json!({"op":"start","id":game["id"]})).is_err());
        assert!(control(&e,&json!({"op":"console","id":game["id"]})).is_err());
        assert!(control(&e,&json!({"op":"create","edition":"bedrock","name":"x","port":19132})).is_err());
        assert!(server_dir(&e,"bds-../../x").is_err());
        Ok(())
    }
}
