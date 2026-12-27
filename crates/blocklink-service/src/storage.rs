use super::*;
use anyhow::ensure;

fn size(path:&Path,depth:usize)->Result<u64>{
    if depth>64||!path.try_exists()? {return Ok(0)}
    if worlds::safe_tree(path).is_err(){return Ok(0)}
    let meta=fs::symlink_metadata(path)?;
    if meta.is_file(){return Ok(meta.len())}
    let mut bytes=0u64;
    for entry in fs::read_dir(path)?{bytes=bytes.saturating_add(size(&entry?.path(),depth+1)?);}
    Ok(bytes)
}
fn cache(root:&Path,clear:bool)->Result<u64>{
    let base=root.join("downloads");
    if !base.try_exists()?{return Ok(0)}
    worlds::safe_tree(&base)?;
    let mut bytes=0u64;
    for (dir,suffix) in [("packs",".mrpack"),("pack-files","")]{
        let path=base.join(dir);
        if !path.try_exists()?{continue}
        worlds::safe_tree(&path)?;
        for entry in fs::read_dir(&path)?{
            let file=entry?;
            if !file.file_type()?.is_file()||worlds::safe_tree(&file.path()).is_err(){continue}
            let name=file.file_name();let Some(hash)=name.to_str().and_then(|s|s.strip_suffix(suffix)) else{continue};
            if blocklink_model::validate_hash(hash).is_err(){continue}
            let n=file.metadata()?.len();
            if clear{
                if hash_file(&file.path(),"sha512")?!=hash{continue}
                fs::remove_file(file.path())?;
            }
            bytes=bytes.saturating_add(n);
        }
    }
    Ok(bytes)
}
pub(super) fn usage(e:&Engine)->Result<Value>{
    let root=e.ws.root();
    let mut rows=Vec::new();
    for i in e.ws.instances()? {
        let d=e.ws.instance_dir(&i.instance_id)?;
        let game=d.join("game");
        let mut bytes=0u64;
        if game.is_dir(){
            worlds::safe_tree(&game)?;
            for child in fs::read_dir(&game)?{
                let child=child?;
                if child.file_name()!="mods"{bytes+=size(&child.path(),0)?;}
            }
        }
        rows.push(json!({"id":i.instance_id,"name":i.name,"game":bytes,"backups":size(&d.join("world-backups"),0)?}));
    }
    Ok(json!({"cache":cache(root,false)?,"runtime":size(&root.join("runtime"),0)?,"trash":size(&e.ws.trash_dir()?,0)?,"rows":rows}))
}
pub(super) fn clean(e:&Engine,p:&Value)->Result<Value>{
    ensure!(p["confirmed"]==true,"请先确认清理下载缓存");
    Ok(json!({"bytes":cache(e.ws.root(),true)?}))
}
#[cfg(test)]mod tests{
    use super::*;
    #[test] fn removes_only_reproducible_downloads()->Result<()>{
        let tmp=tempfile::tempdir()?;let base=tmp.path().join("downloads/pack-files");fs::create_dir_all(&base)?;
        let keep=base.join("my-world.zip");fs::write(&keep,b"world")?;
        let cached=base.join(hash_file(&keep,"sha512")?);fs::copy(&keep,&cached)?;
        let other=base.join("0".repeat(128));fs::write(&other,b"changed")?;
        assert_eq!(cache(tmp.path(),true)?,5);
        assert!(!cached.exists()&&keep.exists()&&other.exists());Ok(())
    }
}
