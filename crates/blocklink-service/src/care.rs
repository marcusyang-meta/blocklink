//! Local opt-in maintenance. Never stop an active game to take a backup.
use super::*;
use std::time::Instant;

#[derive(Default)]
pub(super) struct Watch {
    desired: bool,
    retry_at: Option<u64>,
    attempts: Vec<u64>,
    backup_after: u64,
}
impl Watch {
    fn crashed(&mut self, now:u64) {
        self.attempts.retain(|t| now.saturating_sub(*t)<600);
        if self.desired && self.attempts.len()<3 {
            self.retry_at=Some(now+15);
        } else {
            self.desired=false;
            self.retry_at=None;
        }
    }
    fn manual_stop(&mut self) {
        self.desired=false; self.retry_at=None; self.attempts.clear();
    }
}
fn marker(e:&Engine,id:&str)->Result<PathBuf>{Ok(e.ws.instance_dir(id)?.join("resume-server.json"))}
pub(super) fn launched(e:&Engine,id:&str,c:&Value,auto:bool) {
    if c["care"]["restart"]!=true && c["care"]["resume"]!=true {return}
    let mut all=e.watches.lock().unwrap();
    let watch=all.entry(id.into()).or_default();
    if !auto{watch.attempts.clear();}
    watch.desired=true;
    watch.retry_at=None;
    if c["care"]["resume"]==true {
        if let Ok(path)=marker(e,id){let _=write_json(&path,&json!({"id":id}));}
    }
}
pub(super) fn stop(e:&Engine,id:&str) {
    e.watches.lock().unwrap().entry(id.to_owned()).or_default().manual_stop();
    if let Ok(path)=marker(e,id){let _=fs::remove_file(path);}
}
pub(super) fn exited(e:&Engine,id:&str,ok:bool) {
    if e.shutting_down.load(std::sync::atomic::Ordering::SeqCst){return}
    let c=e.config(id);
    if c["server"]!=true{return}
    if ok||c["care"]["restart"]!=true {stop(e,id);return}
    let mut all=e.watches.lock().unwrap();
    let w=all.entry(id.to_owned()).or_default();
    w.crashed(auth::now());
    if !w.desired{if let Ok(path)=marker(e,id){let _=fs::remove_file(path);}}
}
pub(super) fn options(v:&Value,server:bool)->Value{
    json!({"backup":v["backup"]==true,"restart":server&&v["restart"]==true,"resume":server&&v["resume"]==true})
}
pub(super) fn allow(e:&Engine,id:&str)->bool {
    e.watches.lock().unwrap().get(id).is_some_and(|w| w.desired)
}
pub(super) fn start(e:&Arc<Engine>){
    let weak=Arc::downgrade(e);
    std::thread::spawn(move||{
        let since=Instant::now();
        let mut startup=true;
        loop {
            std::thread::sleep(Duration::from_secs(10));
            let Some(e)=weak.upgrade() else{return};
            if e.shutting_down.load(std::sync::atomic::Ordering::SeqCst){return}
            let Ok(_guard)=e.gate.try_lock() else{continue};
            let configs=e.settings.lock().unwrap()["instances"].clone();
            let Some(items)=configs.as_object() else{continue};
            for (id,c) in items {
                let opts=options(&c["care"],c["server"]==true);
                if !["restart","backup","resume"].iter().any(|k|opts[*k]==true){continue}
                if e.is_running(id)||e.jobs.lock().unwrap().iter().any(|j|j["instanceId"]==*id&&(j["status"]=="queued"||j["status"]=="running")){continue}
                let Ok(dir)=e.ws.instance_dir(id) else{continue};
                if !dir.join("instance.json").is_file(){continue}
                let now=auth::now();
                let mut all=e.watches.lock().unwrap();
                let w=all.entry(id.clone()).or_default();
                if startup && opts["resume"]==true && read_json(&dir.join("resume-server.json")).is_ok_and(|v|v["id"]==*id){
                    w.desired=true; w.retry_at=Some(now);
                }
                if w.desired && w.retry_at.is_some_and(|n|now>=n) && (opts["restart"]==true||opts["resume"]==true){
                    w.attempts.push(now); w.retry_at=None;
                    drop(all);
                    e.job("launch".into(),json!({"id":id,"automatic":true}));
                    continue;
                }
                if opts["backup"]==true&&!w.desired&&since.elapsed().as_secs()>=30&&w.backup_after<=now {
                    w.backup_after=now+3600;
                    drop(all);
                    let stamp=dir.join("automatic-backup.json");
                    let last=read_json(&stamp).ok().and_then(|v|v["last"].as_u64()).unwrap_or(0);
                    if now.saturating_sub(last)>=86400 && worlds::list(&e,id).is_ok_and(|v|v["worlds"].as_array().is_some_and(|a|!a.is_empty())){
                        e.job("world-backup".into(),json!({"id":id,"automatic":true}));
                    }
                }
            }
            startup=false;
        }
    });
}
#[cfg(test)]mod tests{
    use super::*;
    #[test]fn restarts_are_bounded_and_stop_wins(){
        let mut w=Watch{desired:true,..Default::default()};
        for n in [1,20,40] {w.crashed(n);assert_eq!(w.retry_at,Some(n+15));w.attempts.push(n);}
        w.crashed(60);assert!(!w.desired&&w.retry_at.is_none());
        w.manual_stop();w.crashed(1000);assert!(w.retry_at.is_none());
        assert_eq!(options(&json!({"resume":true,"restart":true,"backup":true}),false),json!({"resume":false,"restart":false,"backup":true}));
    }
}
