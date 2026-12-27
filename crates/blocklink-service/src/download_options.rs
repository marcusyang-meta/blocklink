use super::*;
use anyhow::ensure;
use std::{sync::{OnceLock,RwLock,atomic::{AtomicU64,Ordering}},time::Instant};
#[derive(Clone)]
pub(super) struct Config{
    pub mirror:bool,
    pub http:reqwest::blocking::Client,
}
static CURRENT:OnceLock<RwLock<Option<Config>>>=OnceLock::new();
static RATE:AtomicU64=AtomicU64::new(0);
static NEXT:Mutex<Option<Instant>>=Mutex::new(None);
fn build(p:&Value)->Result<(Config,u64,Value)>{
    let rate=p["speed"].as_u64().unwrap_or(0);
    ensure!(matches!(rate,0|2|5|10|20|50),"请选择下载速度");
    let proxy=p["proxy"].as_str().unwrap_or("").trim();
    let mut builder=reqwest::blocking::Client::builder().user_agent("Blocklink/0.1.0 (Minecraft launcher)").connect_timeout(Duration::from_secs(12)).https_only(true).timeout(Duration::from_secs(1800));
    if !proxy.is_empty(){
        let url=reqwest::Url::parse(proxy)?;
        ensure!(url.scheme()=="http"&&matches!(url.host_str(),Some("127.0.0.1"|"localhost"|"[::1]"))&&url.port_or_known_default().is_some_and(|n|n>0)&&url.username().is_empty()&&url.password().is_none()&&url.path()=="/"&&url.query().is_none()&&url.fragment().is_none(),"请填写本机代理地址，不要包含密码");
        builder=builder.proxy(reqwest::Proxy::https(url.as_str())?);
    }
    let mirror=p["mirror"]==true;
    Ok((Config{mirror,http:builder.build()?},rate,json!({"speed":rate,"proxy":proxy,"mirror":mirror})))
}
pub(super) fn setup(e:&Engine,p:&Value,save:bool)->Result<Value>{
    let (config,rate,data)=build(p)?;
    if save{
        let _guard=e.gate.try_lock().map_err(|_|anyhow::anyhow!("请等待下载结束"))?;
        e.settings.lock().unwrap()["downloadOptions"]=data.clone();e.save_settings()?;
    }
    RATE.store(rate*1048576,Ordering::Relaxed);
    *CURRENT.get_or_init(||RwLock::new(None)).write().unwrap()=Some(config);
    Ok(data)
}
pub(super) fn current()->Option<Config>{CURRENT.get()?.read().ok()?.clone()}
pub(super) fn alternate(url:&str,checksum:Option<(&str,&str)>)->Option<String>{
    let ("sha1",hash)=checksum? else{return None};
    if hash.len()!=40||!hash.bytes().all(|b|b.is_ascii_hexdigit()){return None}
    let path=format!("{}/{hash}",&hash[..2]);
    if url!=format!("https://resources.download.minecraft.net/{path}"){return None}
    Some(format!("https://bmclapi2.bangbang93.com/assets/{path}"))
}
pub(super) fn throttle(bytes:usize)->Result<()>{
    let rate=RATE.load(Ordering::Relaxed);
    if rate==0{return Ok(())}
    let timer={
        let mut next=NEXT.lock().unwrap();
        let now=Instant::now();
        let start=next.unwrap_or(now).max(now);
        *next=Some(start+Duration::from_secs_f64(bytes as f64/rate as f64));
        start
    };
    while let Some(delay)=timer.checked_duration_since(Instant::now()){
        transfers::check()?;
        std::thread::sleep(delay.min(Duration::from_millis(100)));
    }
    Ok(())
}
#[test]
fn only_verified_assets_are_mirrored(){
    let hash="a".repeat(40);
    let url=format!("https://resources.download.minecraft.net/aa/{hash}");
    let c=Some(("sha1",hash.as_str()));
    assert!(alternate(&url,c).is_some());
    assert!(alternate(&url,None).is_none());
    assert!(alternate("https://login.microsoftonline.com/",c).is_none());
    assert!(alternate(&format!("{url}?key=secret"),c).is_none());
    assert!(build(&json!({"proxy":"http://user:pwd@localhost:7890"})).is_err());
    assert!(build(&json!({"proxy":"http://127.0.0.1:7890","speed":2})).is_ok());
}
