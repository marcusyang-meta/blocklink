//! On-demand discovery. Inspect launcher manifests only; never read launcher account files.
use super::*;
use anyhow::ensure;
fn manifest(path:&Path)->Option<Value>{
    worlds::safe_tree(path).ok()?;
    if !path.is_file()||fs::metadata(path).ok()?.len()>4*1024*1024{return None}
    serde_json::from_reader(fs::File::open(path).ok()?.take(4*1024*1024)).ok()
}
fn hint(v:&Value)->Option<&str>{
    v.as_str().filter(|value|blocklink_model::validate_version(value,true).is_ok())
}
fn labels(folder:&Path,game:&Path)->Value{
    let mut version=None;
    let mut loader=None;
    let mut number=None;
    if let Some(meta)=manifest(&folder.join("mmc-pack.json")){
        for c in meta["components"].as_array().into_iter().flatten(){
            let Some(v)=hint(&c["version"]) else{continue};
            let kind=match c["uid"].as_str().unwrap_or(""){
                "net.minecraft"=>{version=Some(v.to_owned());continue},
                "net.fabricmc.fabric-loader"=>"fabric",
                "org.quiltmc.quilt-loader"=>"quilt",
                "net.minecraftforge"=>"forge",
                "net.neoforged"=>"neoforge",
                _=>continue,
            };
            loader=Some(kind.to_owned());number=Some(v.to_owned());
        }
    }
    if let Some(meta)=manifest(&folder.join("minecraftinstance.json")){
        if let Some(v)=hint(&meta["gameVersion"]){version=Some(v.to_owned());}
        if let Some(n)=meta["baseModLoader"]["name"].as_str(){
            for k in ["neoforge","forge","fabric","quilt"]{
                if let Some(s)=n.strip_prefix(&format!("{k}-")){
                    loader=Some(k.to_string());
                    let value=version.as_ref().and_then(|mc|s.strip_suffix(&format!("-{mc}"))).unwrap_or(s);
                    if blocklink_model::validate_version(value,true).is_ok(){number=Some(value.to_owned())}
                }
            }
        }
    }
    if let Some(name)=game.file_name().and_then(|v|v.to_str()).filter(|n|n.len()<128){
        if let Some(v)=manifest(&game.join(format!("{name}.json"))){
            if let Some(mc)=hint(&v["inheritsFrom"]).or_else(||hint(&v["id"]).filter(|s|s.chars().all(|ch|ch.is_ascii_digit()||ch=='.'))){
                version=Some(mc.to_owned());
            }
            for library in v["libraries"].as_array().into_iter().flatten(){
                let Some(key)=library["name"].as_str() else{continue};
                for (prefix,k) in [("net.fabricmc:fabric-loader:","fabric"),("org.quiltmc:quilt-loader:","quilt"),
                    ("net.minecraftforge:forge:","forge"),("net.neoforged:neoforge:","neoforge")]{
                    if let Some(raw)=key.strip_prefix(prefix){
                        let raw=version.as_ref().and_then(|mc|raw.strip_prefix(&format!("{mc}-"))).unwrap_or(raw);
                        if blocklink_model::validate_version(raw,true).is_ok(){loader=Some(k.into());number=Some(raw.into());}
                    }
                }
            }
        }
    }
    let mods=game.join("mods");
    if loader.is_none()&&!mods.exists()&&version.is_some(){loader=Some("vanilla".into());}
    json!({"minecraft":version,"loader":loader,"loaderVersion":number})
}
fn inspect(path:&Path)->Result<Value>{
    ensure!(path.is_absolute()&&path.is_dir(),"请选择游戏文件夹");
    worlds::safe_tree(path)?;
    let parent=if matches!(path.file_name().and_then(|n|n.to_str()),Some(".minecraft"|"minecraft"))&&path.parent().is_some_and(|p|p.join("mmc-pack.json").is_file()){path.parent().unwrap()}else{path};
    let game=[".minecraft","minecraft",""].iter().map(|n|parent.join(n)).find(|p|p.is_dir()&&
        worlds::safe_tree(p).is_ok()&&["saves","options.txt","mods","config","resourcepacks","shaderpacks","servers.dat"].iter().any(|s|p.join(s).exists())).context("这个文件夹中没有找到游戏")?;
    let mut item=labels(parent,&game);
    item["name"]=json!(parent.file_name().unwrap_or_default().to_string_lossy().chars().take(80).collect::<String>());
    item["path"]=json!(game);
    Ok(item)
}
pub(super) fn find(p:&Value)->Result<Value>{
    if let Some(path)=p["path"].as_str(){return inspect(Path::new(path))}
    let home=directories::BaseDirs::new().context("无法读取用户目录")?;
    let mut seen=std::collections::HashSet::new();
    let mut found=Vec::new();
    let mut add=|path:&Path|{
        if let Ok(row)=inspect(path){
            if let Some(dir)=row["path"].as_str().and_then(|s|Path::new(s).canonicalize().ok()){
                if seen.insert(dir)&&found.len()<120{found.push(row);}
            }
        }
    };
    for base in [home.data_dir(),home.home_dir(),home.data_local_dir()]{
        for n in [".minecraft","minecraft","PrismLauncher/instances","MultiMC/instances","com.modrinth.theseus/profiles","ModrinthApp/profiles","curseforge/minecraft/Instances","CurseForge/Minecraft/Instances"]{
            let mut root=base.join(n);
            if worlds::safe_tree(&root).is_err(){continue}
            if matches!(n,".minecraft"|"minecraft"){add(&root);root=root.join("versions");}
            if worlds::safe_tree(&root).is_err(){continue}
            if let Ok(entries)=fs::read_dir(root){for entry in entries.flatten().take(180){add(&entry.path())}}
        }
    }
    Ok(json!(found))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn matches_prism_and_curse_and_ignores_accounts()->Result<()>{
        let d=tempfile::tempdir()?;
        fs::create_dir_all(d.path().join(".minecraft/mods"))?;
        write_json(&d.path().join("mmc-pack.json"),&json!({"components":[{"uid":"net.minecraft","version":"1.21.1"},{"uid":"net.fabricmc.fabric-loader","version":"0.16.10"}]}))?;
        write_json(&d.path().join("launcher_accounts.json"),&json!({"name":"private"}))?;
        let info=inspect(d.path())?;
        assert_eq!(info["loader"],"fabric");assert_eq!(info["minecraft"],"1.21.1");
        assert!(!info.to_string().contains("private"));
        let d=tempfile::tempdir()?;
        fs::create_dir_all(d.path().join("saves"))?;
        write_json(&d.path().join("minecraftinstance.json"),&json!({"gameVersion":"1.20.1","baseModLoader":{"name":"forge-47.2.0"}}))?;
        assert_eq!(inspect(d.path())?["loaderVersion"],"47.2.0");
        Ok(())
    }
}

fn physical_mib()->Option<u64>{
    #[cfg(target_os="linux")]
    {
        let data=fs::read_to_string("/proc/meminfo").ok()?;
        let total=data.lines().find(|l|l.starts_with("MemTotal:"))?.split_whitespace().nth(1)?.parse::<u64>().ok()?;
        return Some(total/1024);
    }
    #[cfg(target_os="windows")]
    {
        #[link(name="kernel32")]
        unsafe extern "system" { fn GetPhysicallyInstalledSystemMemory(total:*mut u64)->i32; }
        let mut total=0;
        if unsafe{GetPhysicallyInstalledSystemMemory(&mut total)}!=0{return Some(total/1024)}
    }
    #[cfg(target_os="macos")]
    {
        let result=Command::new("/usr/sbin/sysctl").args(["-n","hw.memsize"]).output().ok()?;
        return Some(std::str::from_utf8(&result.stdout).ok()?.trim().parse::<u64>().ok()? /1048576);
    }
    #[allow(unreachable_code)]
    None
}
pub(super) fn memory()->u64{
    match physical_mib(){Some(0..=6144)=>2048,Some(14336..)=>6144,_=>4096}
}
