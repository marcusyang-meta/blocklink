//! Optional CurseForge source. Only use official metadata and authorized file URLs.
use super::*;
use anyhow::ensure;
use std::collections::{HashSet,VecDeque};
use blocklink_model::{Artifact,Source,Dependency};
const API:&str="https://api.curseforge.com/v1";
fn key()->Result<String>{
    std::env::var("BLOCKLINK_CURSEFORGE_API_KEY").ok().filter(|s|!s.trim().is_empty()).context("CurseForge 下载暂未开放，可以先导入已安装的游戏")
}
pub(super) fn enabled()->bool{key().is_ok()}
fn get(path:&str,params:&[(&str,String)])->Result<Value>{
    transfers::check()?;
    let mut auth=reqwest::header::HeaderValue::from_bytes(key()?.as_bytes())?;
    auth.set_sensitive(true);
    let res=reqwest::blocking::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(30)).build()?
        .get(format!("{API}/{path}")).query(params).header("x-api-key",auth).send()?;
    ensure!(res.status().is_success(),"CurseForge 暂时无法提供内容（{}）",res.status().as_u16());
    Ok(serde_json::from_reader(res.take(16*1024*1024))?)
}
fn loader(k:&str)->Result<&'static str>{
    match k{"fabric"=>Ok("4"),"forge"=>Ok("1"),"quilt"=>Ok("5"),"neoforge"=>Ok("6"),_=>bail!("请选择支持模组的游戏")}
}
fn number(v:&Value)->Result<u64>{
    v.as_u64().or_else(||v.as_str()?.parse().ok()).filter(|n|*n>0&&*n<=u32::MAX as u64).context("无效的 CurseForge 编号")
}
pub(super) fn search(p:&Value)->Result<Value>{
    let q=gallery::keyword(p["query"].as_str().unwrap_or(""));
    let sort=match p["index"].as_str(){Some("updated")=>"3",Some("newest")=>"11",Some("relevance")=>"1",_=>"6"};
    let response=get("mods/search",&[("gameId","432".into()),("classId","6".into()),("gameVersion",field(p,"minecraft")?.into()),("modLoaderType",loader(field(p,"loader")?)?.into()),("searchFilter",q.into()),("index",p["offset"].as_u64().unwrap_or(0).min(9999).to_string()),("pageSize","24".into()),("sortField",sort.into()),("sortOrder","desc".into())])?;
    let hits:Vec<_>=response["data"].as_array().context("搜索暂不可用")?.iter().filter(|m|m["allowModDistribution"]!=false).map(|m|json!({"project_id":m["id"].to_string(),"title":m["name"],"author":m["authors"][0]["name"],"description":m["summary"],"downloads":m["downloadCount"],"date_modified":m["dateModified"],"curse":true})).collect();
    Ok(json!({"total_hits":response["pagination"]["totalCount"].as_u64().unwrap_or(hits.len() as u64).min(10000),"hits":hits}))
}
fn files(project:u64,mc:&str,k:&str)->Result<Vec<Value>>{
    let mut r=get(&format!("mods/{project}/files"),&[("gameVersion",mc.into()),("modLoaderType",loader(k)?.into()),("pageSize","50".into())])?;
    let mut a=r["data"].as_array_mut().context("没有兼容版本")?.drain(..).filter(|v|v["modId"]==project&&v["isAvailable"]==true&&v["downloadUrl"].is_string()&&v["gameVersions"].as_array().is_some_and(|vs|vs.iter().any(|v|v==mc))).collect::<Vec<_>>();
    a.sort_by(|a,b|b["fileDate"].as_str().cmp(&a["fileDate"].as_str()));
    Ok(a)
}
pub(super) fn versions(p:&Value)->Result<Value>{
    let a=files(number(&p["project"])?,field(p,"minecraft")?,field(p,"loader")?)?;
    Ok(json!(a.iter().map(|v|json!({"id":v["id"].to_string(),"version_number":v["displayName"],"date_published":v["fileDate"],"version_type":match v["releaseType"].as_u64(){Some(1)=>"release",Some(2)=>"beta",_=>"alpha"}})).collect::<Vec<_>>()))
}
fn check(v:&Value,project:u64,id:u64)->Result<(&str,&str,String,u64)>{
    ensure!(v["gameId"]==432&&v["modId"]==project&&v["id"]==id&&v["isAvailable"]==true,"作者暂未开放此版本");
    let url=v["downloadUrl"].as_str().context("作者没有开放启动器下载，请从已安装的游戏导入")?;
    let u=reqwest::Url::parse(url)?;
    ensure!(u.scheme()=="https"&&u.port_or_known_default()==Some(443)&&u.username().is_empty()&&u.password().is_none()&&matches!(u.host_str(),Some("mediafilez.forgecdn.net"|"edge.forgecdn.net"|"media.forgecdn.net")),"下载来源不可用");
    let file=field(v,"fileName")?;
    packs::portable(file)?;
    ensure!(!file.contains('/'),"文件名无效");
    let length=v["fileLength"].as_u64().filter(|n|*n>0&&*n<=536870912).context("文件大小异常")?;
    let hash=v["hashes"].as_array().into_iter().flatten().find(|h|h["algo"]==1).and_then(|h|h["value"].as_str()).filter(|h|h.len()==40&&h.bytes().all(|c|c.is_ascii_hexdigit())).context("缺少文件校验信息")?;
    Ok((file,url,hash.to_lowercase(),length))
}
fn save(v:&Value,project:u64,id:u64,base:&Path,used:&mut u64)->Result<PathBuf>{
    let (file,url,hash,len)=check(v,project,id)?;
    *used=used.checked_add(len).context("内容过大")?;
    ensure!(*used<=8589934592,"内容超过 8 GB");
    let path=base.join(file);
    ensure!(!path.try_exists()?,"文件重名，请检查整合包");
    let response=reqwest::blocking::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(240)).build()?.get(url).send()?;
    ensure!(response.status().is_success(),"作者提供的下载暂不可用");
    fs::create_dir_all(base)?;
    let mut tmp=tempfile::NamedTempFile::new_in(base)?;
    let n=transfers::copy(&mut response.take(len+1),&mut tmp,Some(len),file)?;
    ensure!(n==len&&hash_file(tmp.path(),"sha1")?==hash,"内容校验未通过");
    tmp.persist_noclobber(&path).map_err(|e|e.error)?;
    Ok(path)
}
pub(super) fn install(e:&Engine,i:&Instance,p:&Value,report:game::Reporter)->Result<Value>{
    e.idle(&i.instance_id)?;
    let root=number(&p["project"])?;
    let preferred=number(&p["version"])?;
    let mut pending=VecDeque::from([root]);
    let mut seen=HashSet::new();
    let stage=tempfile::tempdir_in(e.ws.root())?;
    let mut items=HashMap::new();
    let mut lock=mods::lock(&e.ws,i)?;
    let mut size=0;
    let loader=json!(i.loader);
    let mut links=HashMap::new();
    while let Some(project)=pending.pop_front(){
        if !seen.insert(project){continue}
        ensure!(seen.len()<=80,"此模组需要的依赖太多");
        let list=files(project,&i.minecraft,field(&loader,"kind")?)?;
        let v=list.iter().find(|v|if project==root{v["id"]==preferred}else{v["releaseType"]==1}).context("缺少兼容的模组或依赖，未修改游戏")?;
        report(format!("正在准备 {}",field(v,"fileName")?));
        let path=save(v,project,number(&v["id"])?,stage.path(),&mut size)?;
        let file=field(v,"fileName")?.to_owned();
        blocklink_model::validate_filename(&file)?;
        let (mod_id,version,side)=mods::inspect(&path,&i.loader)?;
        ensure!(side!=Side::Client||e.config(&i.instance_id)["server"]!=true,"这个模组只适合客户端");
        let blob=e.ws.import_jar(&path)?;
        let mut deps=Vec::new();
        for d in v["dependencies"].as_array().into_iter().flatten().filter(|d|d["relationType"]==3){
            let dep=number(&d["modId"])?;
            pending.push_back(dep);deps.push(dep);
        }
        links.insert(project,deps);
        items.insert(project,Artifact{mod_id,version,file,side,sha512:blob.sha512,bytes:blob.bytes,source:Source::Local,dependencies:vec![]});
    }
    let mut names=HashSet::new();
    for (project,mut item) in items.clone(){
        ensure!(names.insert(item.mod_id.clone()),"发现重复模组");
        if let Some(old)=lock.mods.iter().find(|m|m.mod_id==item.mod_id){
            if old.sha512==item.sha512{continue}
            ensure!(project==root,"已有其他版本的依赖 {}，为避免冲突已取消安装",old.mod_id);
        }
        for dep in &links[&project]{
            let other=items.get(dep).context("缺少模组依赖")?;
            item.dependencies.push(Dependency{mod_id:other.mod_id.clone(),version:other.version.clone()});
        }
        lock.mods.retain(|m|m.mod_id!=item.mod_id);
        lock.mods.push(item);
    }
    lock.validate()?;
    mods::check_pins(&mods::lock(&e.ws,i)?,&lock,&mods::labels(&e.ws,i)?)?;
    mods::apply(&e.ws,i,&lock)
}

pub(super) fn manifest(v:&Value,prefix:&str)->Result<Value>{
    let game=&v["minecraft"];
    let mut deps=json!({"minecraft":field(game,"version")?});
    if let Some(loaders)=game["modLoaders"].as_array(){
        ensure!(loaders.len()<=1,"整合包包含多个加载器");
        if let Some(row)=loaders.first(){
            let (kind,version)=field(row,"id")?.split_once('-').context("无法识别整合包环境")?;
            let k=match kind{"forge"|"neoforge"=>kind,"fabric"=>"fabric-loader","quilt"=>"quilt-loader",_=>bail!("不支持这个整合包环境")};
            blocklink_model::validate_version(version,true)?;
            deps[k]=json!(version);
        }
    }
    let layer=v["overrides"].as_str().unwrap_or("overrides");
    packs::portable(layer)?;
    let list=v["files"].as_array().context("整合包缺少清单")?;
    ensure!(list.len()<=1500,"整合包文件过多");
    let mut seen=HashSet::new();
    for f in list{
        ensure!(seen.insert(number(&f["fileID"])?),"整合包有重复内容");
        number(&f["projectID"])?;
    }
    Ok(json!({"dependencies":deps,"name":field(v,"name")?,"versionId":field(v,"version")?,"_localLayer":format!("{prefix}{layer}/"),"files":[],"_localCount":list.len(),"_curse":list}))
}
pub(super) fn pack(list:&[Value],game:&Path,optional:bool,report:&game::Reporter)->Result<()>{
    let mut size=0;
    for (n,f) in list.iter().enumerate(){
        if f["required"]==false&&!optional{continue}
        let project=number(&f["projectID"])?;
        let id=number(&f["fileID"])?;
        report(format!("准备 CurseForge 内容 {}/{}",n+1,list.len()));
        let result=get(&format!("mods/{project}/files/{id}"),&[])?;
        let v=&result["data"];
        let (file,_,_,_)=check(v,project,id)?;
        let dir=if file.ends_with(".jar"){
            blocklink_model::validate_filename(file)?;
            "mods"
        }else if file.ends_with(".zip"){
            let info=get(&format!("mods/{project}"),&[])?;
            match info["data"]["classId"].as_u64(){Some(12)=>"resourcepacks",Some(6552)=>"shaderpacks",_=>bail!("暂不支持这个整合包中的附加内容")}
        }else{bail!("整合包中有未知类型的文件")};
        save(v,project,id,&game.join(dir),&mut size)?;
    }
    Ok(())
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn authorized_files_only()->Result<()>{
        let mut v=json!({"gameId":432,"modId":11,"id":7,"isAvailable":true,"fileLength":110,"hashes":[{"algo":1,"value":"a".repeat(40)}],"fileName":"a.jar","downloadUrl":"https://mediafilez.forgecdn.net/files/test.jar"});
        check(&v,11,7)?;
        assert!(check(&v,10,7).is_err());
        for url in [Value::Null,json!("https://mediafilez.forgecdn.net.example.com/f.jar"),json!("http://edge.forgecdn.net/f.jar")]{
            v["downloadUrl"]=url;
            assert!(check(&v,11,7).is_err());
        }
        Ok(())
    }
    #[test]
    fn pack_ignores_launcher_arguments()->Result<()>{
        let mut v=json!({"name":"Sample","version":"1","minecraft":{"version":"1.21.1","modLoaders":[{"id":"fabric-0.16.10"}]},"files":[{"projectID":11,"fileID":7}],"arguments":"unused"});
        let m=manifest(&v,"")?;
        assert_eq!(m["dependencies"]["fabric-loader"],"0.16.10");
        assert!(m.get("arguments").is_none());
        v["overrides"]=json!("../private");
        assert!(manifest(&v,"").is_err());
        Ok(())
    }
}
