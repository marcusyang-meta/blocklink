//! Explicit, temporary pairing. No generic RPC forwarding or account data.
use super::*;
use futures_util::{SinkExt,StreamExt};
use tokio_tungstenite::tungstenite::{Message,client::IntoClientRequest};
use sha2::{Digest,Sha256};

#[derive(Default)]
pub(super) struct Pair {
    code:String,
    expires:u64,
    online:bool,
    error:bool,
}
impl Pair {
    fn valid(&self,code:&str)->bool{
        !code.is_empty() && self.code==code && auth::now()<self.expires
    }
}
pub(super) fn pair(e:&Arc<Engine>,action:&str)->Result<Value>{
    let mut state=e.phone.lock().unwrap();
    if action=="phone-disable" || auth::now()>=state.expires{ *state=Pair::default() }
    if action=="phone-enable" {
        let code=uuid::Uuid::new_v4().simple().to_string();
        *state=Pair{code:code.clone(),expires:auth::now()+43200,..Default::default()};
        let weak=Arc::downgrade(e);
        std::thread::spawn(move||{
            let run=tokio::runtime::Builder::new_current_thread().enable_all().build();
            if let Ok(rt)=run {
                for _ in 0..4 {
                    let Some(host)=weak.upgrade() else {return};
                    if !host.phone.lock().unwrap().valid(&code){return}
                    let _=rt.block_on(serve(&host,&code));
                    let mut s=host.phone.lock().unwrap();
                    if !s.valid(&code){return}
                    s.online=false;
                    drop(s);
                    std::thread::sleep(Duration::from_secs(3));
                }
            }
            if let Some(host)=weak.upgrade(){
                let mut s=host.phone.lock().unwrap();
                if s.valid(&code){s.error=true;}
            }
        });
    }
    Ok(json!({"code":state.code,"online":state.online,"error":state.error,"expires":state.expires}))
}

async fn serve(e:&Arc<Engine>,code:&str)->Result<()>{
    let id=format!("{:x}",Sha256::digest(code.as_bytes()));
    let url=format!("wss://blocklink.jyang.dev/api/phone/{id}/desktop");
    let mut request=url.into_client_request()?;
    request.headers_mut().insert("Authorization",format!("Bearer {code}").parse()?);
    let (mut ws,_)=tokio::time::timeout(Duration::from_secs(12),tokio_tungstenite::connect_async(request)).await??;
    {
        let mut state=e.phone.lock().unwrap();
        if !state.valid(code){return Ok(())}
        state.online=true;
    }
    let mut last=String::new();
    let mut changes=0u32;
    loop {
        if !e.phone.lock().unwrap().valid(code){break}
        let frame=match tokio::time::timeout(Duration::from_secs(2),ws.next()).await{
            Err(_)=>continue,Ok(None)=>break,Ok(Some(v))=>v?,
        };
        let Message::Text(raw)=frame else {continue};
        if raw.len()>1024{continue}
        let Ok(p)=serde_json::from_str::<Value>(&raw) else {continue};
        if p["code"].as_str()!=Some(code) || !e.phone.lock().unwrap().valid(code){continue}
        let op=p["op"].as_str().unwrap_or("");
        let mut busy=false;
        let mut failed=false;
        if !last.is_empty(){
            let jobs=e.jobs.lock().unwrap();
            if let Some(job)=jobs.iter().find(|j|j["id"]==last){
                busy=job["status"]=="queued"||job["status"]=="running";
                failed=job["status"]=="error"||job["status"]=="cancelled";
            }
        }
        let mut response=if op=="list" {
            hosting::snapshot(e).unwrap_or(json!({"error":true}))
        } else if busy || changes>=60 {
            json!({"error":true})
        } else {
            changes+=1;
            if let Ok(reply)=hosting::control(e,&p){
                last=reply["jobId"].as_str().unwrap_or("").to_string();
                busy=!last.is_empty();
                failed=false;
                json!({"accepted":true})
            } else {json!({"error":true})}
        };
        response["busy"]=json!(busy);
        response["failed"]=json!(failed);
        ws.send(Message::Text(response.to_string().into())).await?;
    }
    Ok(())
}
