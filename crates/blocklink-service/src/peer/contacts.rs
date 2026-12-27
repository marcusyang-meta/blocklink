use super::*;
use anyhow::ensure;
const PREFIX:&str="blocklink-friend:";
static EDIT:Mutex<()>=Mutex::new(());
fn contacts(e:&Engine)->Result<Value>{
    let path=e.ws.root().join("friends.json");
    if !path.try_exists()?{return Ok(json!({}))}
    let v=read_json(&path)?;
    ensure!(v.is_object(),"无法读取好友列表");
    Ok(v)
}
fn decode(code:&str)->Result<EndpointAddr>{
    ensure!(code.len()<8192,"好友码太长");
    let raw=URL_SAFE_NO_PAD.decode(code.trim().strip_prefix(PREFIX).context("请粘贴好友码")?)?;
    let addr:EndpointAddr=serde_json::from_slice(&raw)?;
    ensure!(!addr.addrs.is_empty()&&addr.addrs.len()<=16,"好友码缺少连接地址");
    for t in &addr.addrs{
        match t{
            iroh::TransportAddr::Ip(_)=>{},
            iroh::TransportAddr::Relay(url) if url.as_str().starts_with("https://")=>{},
            _=>bail!("不支持的好友地址")
        }
    }
    Ok(addr)
}
pub(super) fn encode(addr:&EndpointAddr)->Result<String>{
    Ok(format!("{PREFIX}{}",URL_SAFE_NO_PAD.encode(serde_json::to_vec(addr)?)))
}
fn update(e:&Engine,action:&str,p:&Value,peer:&Peer)->Result<Value>{
    let _guard=EDIT.lock().unwrap();
    let mut book=contacts(e)?;
    if action=="friend-add"{
        let address=decode(field(p,"code")?)?;
        let key=address.id.to_string();
        ensure!(address.id!=peer.endpoint.id(),"这是自己的好友码");
        let name=field(p,"name")?.trim();
        ensure!(!name.is_empty()&&name.chars().count()<=40&&!name.chars().any(char::is_control),"请填写好友昵称");
        ensure!(!book[&key].is_null()||book.as_object().unwrap().len()<64,"好友列表已满");
        book[&key]=json!({"name":name,"address":address});
    }else{
        let id=field(p,"friend")?;
        book.as_object_mut().unwrap().remove(id);
        peer.inbox.lock().unwrap().remove(id);
    }
    write_json(&e.ws.root().join("friends.json"),&book)?;
    Ok(json!({"ok":true}))
}
fn incoming(e:&Engine,remote:&str,p:&Value)->Result<()>{
    let book=contacts(e)?;
    ensure!(book[remote].is_object(),"未添加该好友");
    if let Some(code)=p["hash"].as_str(){
        let room=parse(code)?;
        let addr:EndpointAddr=serde_json::from_value(room["address"].clone())?;
        ensure!(addr.id.to_string()==remote,"请让房主直接邀请");
        let peer=e.peer.try_lock().map_err(|_|anyhow::anyhow!("正在连接"))?.clone().context("联机未开启")?;
        let mut inbox=peer.inbox.lock().unwrap();
        if let Some((time,_))=inbox.get(remote){ensure!(time.elapsed().as_secs()>=10,"邀请发送太频繁")}
        inbox.insert(remote.to_owned(),(std::time::Instant::now(),code.to_owned()));
    }
    Ok(())
}
pub(super) async fn handle(e:&Engine,conn:&Connection,p:&Value,send:&mut SendStream)->Result<()>{
    let ok=incoming(e,&conn.remote_id().to_string(),p).is_ok();
    write_frame(send,&json!({"ok":ok,"error":if ok{""}else{"请确认双方已互加好友，稍后再试"}})).await?;
    send.finish().map_err(err)?;
    Ok(())
}
pub(crate) fn action(e:&Arc<Engine>,action:&str,p:&Value)->Result<Value>{
    if action=="friend-list"&&!active(e){return Ok(json!([]))}
    let peer=ensure(e)?;
    if action=="friend-code"{
        runtime().block_on(tokio_online(&peer))?;
        return Ok(json!({"code":encode(&peer.endpoint.addr())?}))
    }
    if matches!(action,"friend-add"|"friend-remove"){return update(e,action,p,&peer)}
    let book=contacts(e)?;
    if action=="friend-list"{
        let mut messages=peer.inbox.lock().unwrap();
        messages.retain(|id,(when,_)|when.elapsed().as_secs()<900&&book[id.as_str()].is_object());
        return Ok(json!(book.as_object().unwrap().iter().map(|(id,c)|json!({"id":id,"name":c["name"],"invite":messages.get(id).map(|(_,v)|v)})).collect::<Vec<_>>()))
    }
    let fid=field(p,"friend")?;
    let friend=&book[fid];
    ensure!(friend.is_object(),"找不到好友");
    if action=="friend-dismiss"{peer.inbox.lock().unwrap().remove(fid);return Ok(json!({}))}
    let invite=if action=="friend-invite"{
        let _guard=e.gate.try_lock().map_err(|_|anyhow::anyhow!("请等待当前任务完成"))?;
        let id=field(p,"id")?;
        ensure!(e.is_running(id),"请先启动服务器");
        Some(field(&peer.invite(e,id)?,"invitation")?.to_owned())
    }else{None};
    runtime().block_on(async{
        let (_conn,mut send,_recv)=tokio::time::timeout(Duration::from_secs(15),peer.request(friend,"friend",invite.as_deref())).await.context("好友暂时不在线")??;
        send.finish().map_err(err)?;
        Ok::<_,anyhow::Error>(json!({"online":true}))
    })
}
async fn tokio_online(peer:&Peer)->Result<()>{
    tokio::time::timeout(Duration::from_secs(15),peer.endpoint.online()).await.context("暂时无法连接，请稍后重试")?;
    Ok(())
}
pub(crate) fn active(e:&Engine)->bool{contacts(e).is_ok_and(|b|b.as_object().is_some_and(|m|!m.is_empty()))}
#[test]
fn friend_permission_is_separate_from_rooms()->Result<()>{
    let temp=tempfile::tempdir()?;
    let e=Engine::new(temp.path())?;
    assert!(decode("blocklink-peer:example").is_err());
    assert!(incoming(&e,"other",&json!({})).is_err());
    write_json(&temp.path().join("friends.json"),&json!({"known":{"name":"test"}}))?;
    assert!(incoming(&e,"known",&json!({})).is_ok());
    assert!(incoming(&e,"known",&json!({"hash":"bad"})).is_err());
    assert!(!authorized(&e,&json!({"serverId":"known"})));
    Ok(())
}
