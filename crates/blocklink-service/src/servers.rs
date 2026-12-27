use super::*;
use anyhow::ensure;
use std::net::{TcpStream,ToSocketAddrs};
use std::time::Instant;

fn address(raw:&str)->Result<(String,u16)>{
    let raw=raw.trim();
    ensure!(!raw.is_empty()&&raw.len()<256&&!raw.starts_with('-'),"请检查服务器地址");
    if let Ok(ip)=raw.parse::<std::net::Ipv6Addr>(){return Ok((ip.to_string(),25565))}
    if let Ok(sa)=raw.parse::<std::net::SocketAddr>(){ensure!(sa.port()>0,"端口无效");return Ok((sa.ip().to_string(),sa.port()))}
    let (host,port)=match raw.split_once(':'){
        Some((h,p))=>(h,p.parse::<u16>().context("请检查端口")?),None=>(raw,25565)
    };
    ensure!(port>0&&host.split('.').all(|s|!s.is_empty()&&s.len()<=63&&s.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-')),"请填写服务器地址，可附加端口");
    Ok((host.to_owned(),port))
}
fn put(mut n:usize,buf:&mut Vec<u8>){
    while n>=128{buf.push((n as u8&127)|128);n>>=7;}
    buf.push(n as u8)
}
fn get(reader:&mut impl Read)->Result<usize>{
    let mut n=0usize;
    for shift in (0..35).step_by(7){
        let mut byte=[0u8];reader.read_exact(&mut byte)?;
        n|=((byte[0]&127) as usize)<<shift;
        if byte[0]&128==0{return Ok(n)}
    }
    bail!("服务器响应格式错误")
}
fn plain(v:&Value,depth:usize,s:&mut String){
    if depth>12||s.len()>500{return}
    if let Some(t)=v.as_str().or_else(||v["text"].as_str()){
        s.push_str(&t.chars().take(300).collect::<String>());
    }
    if let Some(items)=v.as_array().or_else(||v["extra"].as_array()){
        for entry in items{plain(entry,depth+1,s)}
    }
}
pub(super) fn status(raw:&str)->Result<Value>{
    let (host,port)=address(raw)?;
    let timeout=Duration::from_secs(4);
    let mut sock=(host.as_str(),port).to_socket_addrs()?.take(4)
        .find_map(|a|TcpStream::connect_timeout(&a,timeout).ok()).context("暂时无法连接")?;
    sock.set_read_timeout(Some(timeout))?;sock.set_write_timeout(Some(timeout))?;
    let mut packet=vec![0];put(767,&mut packet);put(host.len(),&mut packet);
    packet.extend(host.bytes());packet.extend(port.to_be_bytes());packet.push(1);
    let mut frame=vec![];put(packet.len(),&mut frame);frame.extend(packet);frame.extend([1,0]);
    let started=Instant::now();sock.write_all(&frame)?;
    let len=get(&mut sock)?;
    ensure!((2..=1048576).contains(&len),"服务器数据异常");
    let mut msg=vec![0u8;len];sock.read_exact(&mut msg)?;
    let mut body=msg.as_slice();
    ensure!(get(&mut body)?==0&&get(&mut body)?==body.len(),"服务器状态无效");
    let r:Value=serde_json::from_slice(body)?;
    let mut motd=String::new();plain(&r["description"],0,&mut motd);
    let motd=regex::Regex::new("§.")?.replace_all(&motd,"");
    let icon=r["favicon"].as_str().filter(|s|s.starts_with("data:image/png;base64,")&&s.len()<65536);
    Ok(json!({"ms":started.elapsed().as_millis(),"name":r["version"]["name"].as_str(),
              "online":r["players"]["online"].as_u64(),"max":r["players"]["max"].as_u64(),
              "motd":motd,"icon":icon}))
}
pub(super) fn quick(e:&Engine,i:&Instance,p:&Value)->Result<Vec<String>>{
    let mc=&i.minecraft;
    let legacy=mc.starts_with("1.")&&mc.split('.').nth(1).and_then(|x|x.parse::<u32>().ok()).is_some_and(|n|n<20);
    if let Some(folder)=p["quickWorld"].as_str(){
        ensure!(!legacy,"此版本请从游戏内进入存档");
        worlds::checked_world(e,i,folder)?;
        return Ok(vec!["--quickPlaySingleplayer".into(),folder.into()])
    }
    let raw=field(p,"quickServer")?;
    let (host,port)=address(raw)?;
    if legacy { Ok(vec!["--server".into(),host,"--port".into(),port.to_string()]) }
    else {Ok(vec!["--quickPlayMultiplayer".into(),raw.trim().to_owned()])}
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn address_and_status_roundtrip()->Result<()>{
        assert_eq!(address("example.org")?.1,25565);
        assert!(address("https://example.org").is_err());
        assert!(address("localhost:0").is_err());
        let listener=std::net::TcpListener::bind("127.0.0.1:0")?;
        let addr=listener.local_addr()?.to_string();
        let worker=std::thread::spawn(move||->Result<()>{
            let (mut s,_)=listener.accept()?;
            let n=get(&mut s)?;
            let mut req=vec![0;n+2];s.read_exact(&mut req)?;
            assert_eq!(&req[n..],&[1,0]);
            let data=json!({"description":{"text":"§aHello","extra":[{"text":" world"}]},"players":{"online":3,"max":20}}).to_string();
            let mut payload=vec![0];put(data.len(),&mut payload);payload.extend(data.bytes());
            let mut buf=vec![];put(payload.len(),&mut buf);buf.extend(payload);s.write_all(&buf)?;Ok(())
        });
        let v=status(&addr)?;worker.join().unwrap()?;
        assert_eq!(v["online"],3);assert_eq!(v["motd"],"Hello world");Ok(())
    }
}
