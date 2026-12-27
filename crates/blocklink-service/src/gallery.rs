use super::*;
use anyhow::ensure;

pub(super) fn keyword(q:&str)->&str {
    match q.trim() {
        "钠"|"钠优化"=>"sodium", "锂"=>"lithium", "光影"|"高清修复"=>"iris",
        "玉"|"玉信息提示"=>"jade", "连锁采集"|"连锁挖矿"=>"vein mining",
        "机械动力"=>"create", "农夫乐事"|"农夫的乐事"=>"farmer's delight",
        "暮色森林"=>"twilight forest", "旅行地图"|"旅行者地图"=>"journeymap",
        "小地图"=>"xaero's minimap", "世界地图"=>"xaero's world map",
        "投影"=>"litematica", "建筑之杖"=>"building wands", "创世神"=>"worldedit",
        "物品管理器"|"物品查询"=>"jei", "苹果皮"=>"appleskin", "模组菜单"=>"mod menu",
        "背包"=>"backpacks", "精妙背包"=>"sophisticated backpacks", "传送石碑"=>"waystones",
        "语音"|"语音聊天"=>"simple voice chat", "动态光源"=>"dynamic lights",
        "方块概览"=>"wthit", "自然罗盘"=>"nature's compass", "远景"=>"distant horizons",
        "更多生物群系"=>"biomes o plenty", "家具"=>"furniture", "美食"=>"food",
        "优化"=>"optimization", "Complementary光影"|"互补光影"=>"complementary",
        "高清原版"=>"faithful", "新生光影"=>"bliss", "改变动画"=>"fresh animations",
        other=>other,
    }
}

fn kind(p:&Value)->Result<(&'static str,&'static str)> {
    match field(p,"kind")? {
        "resourcepack"=>Ok(("resourcepack","minecraft")),
        "datapack"=>Ok(("datapack","datapack")),
        "shader"=>Ok(("shader","iris")),
        _=>bail!("未知内容类型"),
    }
}
pub(super) fn search(e:&Engine,p:&Value)->Result<Value>{
    let i=e.ws.instance(field(p,"id")?)?;
    let (kind,_)=kind(p)?;
    let mut facets=json!([[format!("project_type:{kind}")],[format!("versions:{}",i.minecraft)]]);
    if kind=="shader"{facets.as_array_mut().unwrap().push(json!(["categories:iris"]));}
    let q=keyword(p["query"].as_str().unwrap_or(""));
    let index=if q.is_empty(){"downloads"}else{"relevance"};
    let offset=p["offset"].as_u64().unwrap_or(0).min(10000);
    Ok(client()?.get("https://api.modrinth.com/v2/search").query(&[
        ("query",q),("index",index),("limit","12"),("offset",&offset.to_string()),("facets",&facets.to_string())
    ]).send()?.error_for_status()?.json()?)
}
fn verify_zip(path:&Path,kind:&str)->Result<()> {
    let mut z=zip::ZipArchive::new(fs::File::open(path)?)?;
    ensure!(z.len()<=100000,"压缩包文件过多");
    let mut meta=false;
    let mut content=false;
    let mut size=0u64;
    for n in 0..z.len() {
        let f=z.by_index(n)?;
        ensure!(f.enclosed_name().is_some()&&!f.name().contains('\\')&&!f.is_symlink(),"压缩包包含异常路径");
        size=size.saturating_add(f.size());
        ensure!(size<=4_294_967_296,"解压后文件过大");
        meta|=f.name()=="pack.mcmeta";
        content|=f.name().starts_with(match kind{"shader"=>"shaders/","resourcepack"=>"assets/",_=>"data/"});
    }
    ensure!(content&&(kind=="shader"||meta),"文件不是可直接使用的游戏内容");
    Ok(())
}
fn dir(e:&Engine,i:&Instance,p:&Value)->Result<PathBuf>{
    let game=e.ws.instance_dir(&i.instance_id)?.join("game");
    let (k,_)=kind(p)?;
    worlds::safe_tree(&game)?;
    if k!="datapack" {
        ensure!(e.config(&i.instance_id)["server"]!=true,"只能装到本地游戏");
    }
    let parent=if k=="datapack" {
        worlds::checked_world(e,i,field(p,"folder")?)?
    }else{game};
    let dest=parent.join(match k{"shader"=>"shaderpacks","resourcepack"=>"resourcepacks",_=>"datapacks"});
    match fs::symlink_metadata(&dest){
        Ok(_)=>worlds::safe_tree(&dest)?,
        Err(x) if x.kind()==std::io::ErrorKind::NotFound=>fs::create_dir(&dest)?,
        Err(x)=>return Err(x.into())
    }
    ensure!(dest.is_dir(),"内容目录不可用");
    Ok(dest)
}
fn pack_name(s:&str)->bool{
    let Some(stem)=s.strip_suffix(".zip") else{return false};
    !stem.is_empty()&&blocklink_model::validate_filename(&format!("{stem}.jar")).is_ok()
}
fn pack_paths(dest:&Path,name:&str,restore:bool)->Result<(PathBuf,PathBuf)>{
    ensure!(pack_name(name),"请选择有效的内容文件");
    let active=dest.join(name);
    let disabled=dest.join(format!("{name}.blocklink-off"));
    let pair=if restore{(disabled,active)}else{(active,disabled)};
    worlds::safe_tree(&pair.0)?;
    ensure!(pair.0.is_file()&&matches!(fs::symlink_metadata(&pair.1),Err(e) if e.kind()==std::io::ErrorKind::NotFound),"目标文件已存在，请先检查内容目录");
    Ok(pair)
}
pub(super) fn list(e:&Engine,p:&Value)->Result<Value>{
    let i=e.ws.instance(field(p,"id")?)?;
    ensure!(kind(p)?.0!="shader","请在我的光影中管理");
    let mut entries=Vec::new();
    for f in fs::read_dir(dir(e,&i,p)?)?.flatten(){
        if !f.file_type()?.is_file()||worlds::safe_tree(&f.path()).is_err(){continue}
        let Ok(file)=f.file_name().into_string() else{continue};
        let base=file.strip_suffix(".blocklink-off");
        let name=base.unwrap_or(&file);
        if pack_name(name){entries.push(json!({"file":name,"disabled":base.is_some()}))}
    }
    entries.sort_by_key(|v|v["file"].as_str().unwrap_or_default().to_lowercase());
    Ok(json!({"packs":entries}))
}
pub(super) fn toggle(e:&Engine,i:&Instance,p:&Value,report:game::Reporter)->Result<Value>{
    e.idle(&i.instance_id)?;
    let k=kind(p)?.0;
    ensure!(k!="shader","请在我的光影中管理");
    let dest=dir(e,i,p)?;
    let file=field(p,"file")?;
    let restore=p["restore"].as_bool().context("请选择停用或恢复")?;
    let (from,to)=pack_paths(&dest,file,restore)?;
    if restore{verify_zip(&from,k)?}
    if k=="datapack"{worlds::backup_all(e,&i.instance_id,"调整数据包前",&report)?;}
    fs::hard_link(&from,&to)?;
    fs::remove_file(&from)?;
    Ok(json!({"file":file,"disabled":!restore}))
}
#[test]
fn toggle_rejects_escapes_and_preserves_existing_files()->Result<()>{
    let tmp=tempfile::tempdir()?;
    let d=tmp.path();
    fs::write(d.join("flora.zip"),"one")?;
    assert!(pack_paths(d,"../flora.zip",false).is_err());
    let (from,to)=pack_paths(d,"flora.zip",false)?;
    fs::rename(&from,&to)?;
    assert_eq!(pack_paths(d,"flora.zip",true)?.1,from);
    fs::write(&from,"two")?;
    assert!(pack_paths(d,"flora.zip",true).is_err());
    Ok(())
}
pub(super) fn install(e:&Engine,i:&Instance,p:&Value,report:game::Reporter)->Result<Value>{
    let id=&i.instance_id;
    e.idle(id)?;
    let (k,loader)=kind(p)?;
    let dest=dir(e,i,p)?;
    let project=field(p,"project")?;
    ensure!((1..=64).contains(&project.len())&&project.bytes().all(|c|c.is_ascii_alphanumeric()),"无效项目");
    let versions:Value=client()?.get(format!("https://api.modrinth.com/v2/project/{project}/version"))
        .query(&[("game_versions",json!([i.minecraft]).to_string()),("loaders",json!([loader]).to_string())])
        .send()?.error_for_status()?.json()?;
    let v=versions.as_array().context("无法读取版本")?.iter().filter(|v|v["version_type"]=="release"&&v["project_id"]==project)
        .max_by_key(|v|v["date_published"].as_str()).context("暂时没有适合这个游戏的正式版")?;
    ensure!(!v["dependencies"].as_array().is_some_and(|a| a.iter().any(|d|d["dependency_type"]=="required")),
        "这个内容需要额外文件，暂时不能自动安装");
    let files=v["files"].as_array().context("没有可用文件")?;
    let f=files.iter().filter(|f|f["filename"].as_str().is_some_and(|n|n.to_ascii_lowercase().ends_with(".zip")))
        .max_by_key(|f|f["primary"]==true).context("没有可用的 ZIP 文件")?;
    let url=field(f,"url")?;
    ensure!(url.starts_with("https://cdn.modrinth.com/")&&f["size"].as_u64().is_some_and(|s|s>0&&s<=536870912),"不支持此下载");
    let hash=field(&f["hashes"],"sha512")?;
    blocklink_model::validate_hash(hash)?;
    let name=format!("Blocklink-{project}.zip");
    let target=dest.join(&name);
    ensure!(!dest.join(format!("{name}.blocklink-off")).try_exists()?,"此内容已停用，请在已下载列表中恢复");
    if let Ok(m)=fs::symlink_metadata(&target) {
        ensure!(m.file_type().is_file()&&hash_file(&target,"sha512")?==hash,"已有其他版本，请先移出旧文件");
    }else{
        report("正在下载并检查文件".into());
        let tmp=tempfile::tempdir_in(e.ws.instance_dir(id)?)?;
        let file=tmp.path().join("download.zip");
        download(url,&file,Some(("sha512",hash)))?;
        verify_zip(&file,k)?;
        if k=="datapack"{worlds::backup_all(e,id,"安装数据包前",&report)?;}
        fs::hard_link(&file,&target)?;
    }
    if k=="shader" {
        if !mods::lock(&e.ws,i)?.mods.iter().any(|m|m.mod_id=="iris"){
            mods::add(&e.ws,i,"iris",None,false,report)?;
        }
        shaders::select(&e.ws,i,&name,true)?;
    }
    Ok(json!({"file":name,"kind":k}))
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn recognizes_archives_by_content_and_maps_aliases()->Result<()> {
        assert_eq!(keyword(" 投影 "),"litematica");
        assert_eq!(keyword("other"),"other");
        let d=tempfile::tempdir()?;
        let path=d.path().join("pack.zip");
        let mut z=zip::ZipWriter::new(fs::File::create(&path)?);
        for k in ["pack.mcmeta","data/test/value.json"]{
            z.start_file(k,zip::write::SimpleFileOptions::default())?;
            z.write_all(b"{}")?;
        }
        z.finish()?;
        verify_zip(&path,"datapack")?;
        assert!(verify_zip(&path,"resourcepack").is_err());
        assert!(verify_zip(&path,"shader").is_err());
        Ok(())
    }
}
