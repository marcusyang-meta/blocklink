use crate::net::*;
use anyhow::{bail, Result};
use serde_json::{json, Value};
use std::{
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
/// Public identifier of Blocklink's own desktop application (not a secret).
pub fn product_client_id() -> &'static str {
    "a8080fd5-fcd6-4dbf-811f-91d0f10759c9"
}
#[test]
fn verified_client_id_is_valid() {
    assert!(!uuid::Uuid::parse_str(product_client_id()).unwrap().is_nil());
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
#[cfg(windows)]
mod windows_credential;
#[cfg(windows)]
use windows_credential::AccountEntry;
#[cfg(not(windows))]
use keyring::Entry as AccountEntry;

fn entry(root: &Path) -> Result<AccountEntry> {
    Ok(AccountEntry::new(
        "app.blocklink.launcher",
        &format!("minecraft-{}", root.display()),
    )?)
}
static CHANGES:std::sync::Mutex<()>=std::sync::Mutex::new(());
fn valid_id(id:&str)->Result<()>{
    if id.len()!=32||!id.bytes().all(|b|b.is_ascii_hexdigit()){bail!("无效的玩家编号")}
    Ok(())
}
fn index(root:&Path)->Result<Value>{
    let file=root.join("players.json");
    if file.try_exists()?{return read_json(&file)}
    let mut book=json!({"profiles":{},"selected":null});
    match entry(root)?.get_password(){
        Ok(raw)=>{
            let a:Value=serde_json::from_str(&raw)?;
            let id=field(&a,"id")?;
            valid_id(id)?;
            book["profiles"][id]=json!({"name":a["name"],"legacy":true});
            book["selected"]=json!(id);
        }
        Err(keyring::Error::NoEntry)=>{},
        Err(e)=>return Err(e.into())
    }
    Ok(book)
}
fn profile_entry(root:&Path,book:&Value,id:&str)->Result<AccountEntry>{
    valid_id(id)?;
    if book["profiles"][id]["legacy"]==true{return entry(root)}
    Ok(AccountEntry::new("app.blocklink.launcher",&format!("player-{id}-{}",root.display()))?)
}
fn active_entry(root:&Path)->Result<AccountEntry>{
    if !root.join("players.json").try_exists()?{return entry(root)}
    let book=index(root)?;
    profile_entry(root,&book,book["selected"].as_str().ok_or_else(||anyhow::anyhow!("请先登录"))?)
}
fn update_index(book:&mut Value,a:&Value)->Result<()>{
    let id=field(a,"id")?;
    valid_id(id)?;
    if !book["profiles"].is_object(){bail!("玩家列表损坏")}
    let legacy=book["profiles"][id]["legacy"]==true;
    book["profiles"][id]=json!({"name":field(a,"name")?,"legacy":legacy});
    book["selected"]=json!(id);
    Ok(())
}
fn remember(root:&Path,a:&Value)->Result<()>{
    let _guard=CHANGES.lock().unwrap();
    let mut book=index(root)?;
    update_index(&mut book,a)?;
    profile_entry(root,&book,field(a,"id")?)?.set_password(&serde_json::to_string(a)?)?;
    write_json(&root.join("players.json"),&book)
}
pub fn profiles(root:&Path)->Value{
    let book=read_json(&root.join("players.json")).unwrap_or_default();
    json!(book["profiles"].as_object().into_iter().flatten().filter(|(id,_)|valid_id(id).is_ok()).map(|(id,row)|json!({"id":id,"name":row["name"].as_str()})).collect::<Vec<_>>())
}
pub fn select(root:&Path,id:&str)->Result<()>{
    let _guard=CHANGES.lock().unwrap();
    let mut book=index(root)?;
    if !book["profiles"][id].is_object(){bail!("请重新登录这位玩家")}
    let raw=profile_entry(root,&book,id)?.get_password().map_err(|_|anyhow::anyhow!("请重新登录这位玩家"))?;
    let a:Value=serde_json::from_str(&raw)?;
    if field(&a,"id")?!=id{bail!("请重新登录这位玩家")}
    update_index(&mut book,&a)?;
    write_json(&root.join("players.json"),&book)
}
#[test]
fn account_switch_index_excludes_credentials(){
    let mut b=json!({"profiles":{}});
    for n in [1,2,1]{
        update_index(&mut b,&json!({"id":format!("{n:032x}"),"name":"Test","token":"secret","refresh":"secret"})).unwrap();
    }
    assert!(!b.to_string().contains("secret"));
    assert_eq!(b["profiles"].as_object().unwrap().len(),2);
    assert_eq!(b["selected"],format!("{:032x}",1));
    assert!(valid_id("../other").is_err());
}
pub fn start(client_id: &str) -> Result<Value> {
    if uuid::Uuid::parse_str(client_id).is_err(){bail!("微软登录配置有误，请更新 Blocklink 后重试")}
    let response=client()?
        .post("https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode")
        .form(&[
            ("client_id", client_id),
            ("scope", "XboxLive.signin offline_access"),
        ])
        .send()?;
    let status=response.status();let body:Value=response.json()?;
    if !status.is_success(){bail!("{}",oauth_error(&body))}
    Ok(body)
}
fn oauth_error(body:&Value)->&'static str{
    match body["error"].as_str().unwrap_or("") {
        "authorization_declined"|"access_denied"=>"已取消微软登录，可以重新尝试",
        "expired_token"=>"登录代码已过期，请重新获取",
        "invalid_client"|"unauthorized_client"=>"Blocklink 的微软登录配置暂不可用，请联系开发者",
        "invalid_grant"=>"登录已过期，请重新登录",
        _=>"微软登录暂时不可用，请稍后重试",
    }
}
fn auth_response(response:reqwest::blocking::Response,stage:&str)->Result<Value>{
    let status=response.status();let body:Value=response.json()?;
    if !status.is_success(){
        if stage=="游戏档案"&&status.as_u16()==404{bail!("此账户还没有 Minecraft Java 版游戏档案，请确认已购买并创建游戏角色")}
        if stage=="Minecraft"&&status.as_u16()==403{bail!("Minecraft 拒绝了登录请求，Blocklink 的应用访问资格需要开发者确认")}
        if stage=="Xbox"{match body["XErr"].as_u64(){Some(2148916233)=>bail!("请先在 Xbox 官网创建玩家档案，再回来登录"),Some(2148916238)=>bail!("此账户需要家长在微软家庭设置中允许游戏访问"),_=>{}}}
        bail!("{stage} 登录暂时不可用，请稍后重试（{}）",status.as_u16())
    }
    Ok(body)
}
pub fn poll(root: &Path, client_id: &str, code: &str) -> Result<Value> {
    let ms: Value = client()?
        .post("https://login.microsoftonline.com/consumers/oauth2/v2.0/token")
        .form(&[
            ("client_id", client_id),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
            ("device_code", code),
        ])
        .send()?
        .json()?;
    if let Some(e) = ms["error"].as_str() {
        if e == "authorization_pending" || e == "slow_down" {
            return Ok(json!({"pending":true,"slow":e=="slow_down"}));
        }
        bail!("{}",oauth_error(&ms))
    }
    let (account, _) = exchange(client_id, ms)?;
    remember(root,&account)?;
    Ok(public(&account))
}
fn exchange(client_id: &str, ms: Value) -> Result<(Value, Value)> {
    let c = client()?;
    let xbox:Value=auth_response(c.post("https://user.auth.xboxlive.com/user/authenticate").json(&json!({"Properties":{"AuthMethod":"RPS","SiteName":"user.auth.xboxlive.com","RpsTicket":format!("d={}",field(&ms,"access_token")?)},"RelyingParty":"http://auth.xboxlive.com","TokenType":"JWT"})).send()?,"Xbox")?;
    let xsts:Value=auth_response(c.post("https://xsts.auth.xboxlive.com/xsts/authorize").json(&json!({"Properties":{"SandboxId":"RETAIL","UserTokens":[xbox["Token"]]},"RelyingParty":"rp://api.minecraftservices.com/","TokenType":"JWT"})).send()?,"Xbox")?;
    let mc:Value=auth_response(c.post("https://api.minecraftservices.com/authentication/login_with_xbox").json(&json!({"identityToken":format!("XBL3.0 x={};{}",field(&xsts["DisplayClaims"]["xui"][0],"uhs")?,field(&xsts,"Token")?)})).send()?,"Minecraft")?;
    check_ownership(field(&mc, "access_token")?)?;
    let profile: Value = auth_response(c
        .get("https://api.minecraftservices.com/minecraft/profile")
        .bearer_auth(field(&mc, "access_token")?)
        .send()?
        ,"游戏档案")?;
    field(&profile,"id")?;field(&profile,"name")?;field(&mc,"access_token")?;
    Ok((
        json!({"id":profile["id"],"name":profile["name"],"token":mc["access_token"],"refresh":ms["refresh_token"],"clientId":client_id,"expires":now()+mc["expires_in"].as_u64().unwrap_or(3600)}),
        profile,
    ))
}
fn owns_java(data: &Value) -> bool {
    data["items"].as_array().is_some_and(|items| items.iter().any(|item|
        matches!(item["name"].as_str(), Some("game_minecraft" | "product_minecraft"))
    ))
}
fn check_ownership(token: &str) -> Result<()> {
    if token.is_empty() || token == "0" { bail!("请先登录微软账户"); }
    let entitlements = auth_response(client()?
        .get("https://api.minecraftservices.com/entitlements/mcstore")
        .bearer_auth(token).send()?, "Minecraft Java 版游戏授权")?;
    if !owns_java(&entitlements) {
        bail!("没有找到 Minecraft Java 版授权，请切换到拥有游戏的微软账户")
    }
    Ok(())
}

#[test]
fn require_java_ownership() {
    assert!(owns_java(&json!({"items":[{"name":"game_minecraft"}]})));
    assert!(owns_java(&json!({"items":[{"name":"product_minecraft"}]})));
    for data in [Value::Null,json!({}),json!({"items":[]}),json!({"items":[{"name":"other"}]})] {
        assert!(!owns_java(&data));
    }
    assert!(check_ownership("0").is_err());
}

pub fn account(root: &Path) -> Result<Value> {
    account_with_profile(root).map(|(account, _)| account)
}

pub(super) fn account_with_profile(root: &Path) -> Result<(Value, Value)> {
    let profile;
    let _guard=CHANGES.lock().unwrap();
    let e = active_entry(root)?;
    let mut a: Value = serde_json::from_str(
        &e.get_password()
            .map_err(|_| anyhow::anyhow!("请先登录拥有 Minecraft Java 版的微软账户"))?,
    )?;
    if a["offline"] == true || a["clientId"] != product_client_id() {
        bail!("请重新登录微软账户")
    }
    if a["expires"].as_u64().unwrap_or(0) < now() + 120 {
        let ms: Value = client()?
            .post("https://login.microsoftonline.com/consumers/oauth2/v2.0/token")
            .form(&[
                ("client_id", field(&a, "clientId")?),
                ("grant_type", "refresh_token"),
                ("refresh_token", field(&a, "refresh")?),
                ("scope", "XboxLive.signin offline_access"),
            ])
            .send()?
            .error_for_status()?
            .json()?;
        if !ms["error"].is_null() {
            bail!("登录已过期，请重新登录")
        }
        (a, profile) = exchange(field(&a, "clientId")?, ms)?;
        e.set_password(&serde_json::to_string(&a)?)?;
    } else {
        check_ownership(field(&a,"token")?)?;
        profile = auth_response(client()?.get("https://api.minecraftservices.com/minecraft/profile")
            .bearer_auth(field(&a,"token")?).send()?, "游戏档案")?;
        if field(&profile,"id")? != field(&a,"id")? { bail!("玩家档案已变更，请重新登录"); }
        a["name"] = json!(field(&profile,"name")?);
    }
    Ok((a, profile))
}
pub fn public(a: &Value) -> Value {
    json!({"name":a["name"],"id":a["id"],"expires":a["expires"],"offline":a["offline"] == true})
}
pub fn offline(name: &str) -> Result<Value> {
    if name.is_empty()
        || name.len() > 16
        || !name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
    {
        bail!("离线名称需要 1–16 位英文字母、数字或下划线")
    }
    // Match Java UUID.nameUUIDFromBytes("OfflinePlayer:" + name), including case.
    let mut bytes = md5::compute(format!("OfflinePlayer:{name}")).0;
    bytes[6] = (bytes[6] & 0x0f) | 0x30;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Ok(
        json!({"name":name,"id":uuid::Uuid::from_bytes(bytes).simple().to_string(),"token":"0","offline":true}),
    )
}

pub fn status(root: &Path) -> Value {
    active_entry(root)
        .and_then(|e| Ok(serde_json::from_str::<Value>(&e.get_password()?)?))
        .map(|v| public(&v))
        .unwrap_or(Value::Null)
}
pub fn logout(root: &Path) -> Result<()> {
    let _guard=CHANGES.lock().unwrap();
    let mut book=index(root)?;
    let Some(id)=book["selected"].as_str().map(String::from) else{return Ok(())};
    match profile_entry(root,&book,&id)?.delete_credential(){
        Ok(())|Err(keyring::Error::NoEntry)=>{},
        Err(e)=>return Err(e.into())
    }
    book["profiles"].as_object_mut().ok_or_else(||anyhow::anyhow!("玩家列表损坏"))?.remove(&id);
    book["selected"]=Value::Null;
    write_json(&root.join("players.json"),&book)
}

#[cfg(test)]
mod offline_tests {
    use super::*;
    #[test]
    fn matches_java_identity_and_rejects_invalid_names() {
        assert_eq!(
            offline("Notch").unwrap()["id"],
            "b50ad385829d3141a2167e7d7539ba7f"
        );
        assert_ne!(
            offline("Notch").unwrap()["id"],
            offline("notch").unwrap()["id"]
        );
        for name in ["", "a b", "../user", "玩家", "abcdefghijklmnopq"] {
            assert!(offline(name).is_err());
        }
    }
}

#[cfg(windows)]
#[test]
fn windows_long_session_switch_and_logout() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    let first = format!("{:032x}", 1);
    let second = format!("{:032x}", 2);
    let player = |id: &str, name: &str| json!({
        "name": name, "id": id, "clientId": product_client_id(),
        "token": "test-access".repeat(640), "refresh": "test-refresh".repeat(400),
        "expires": now() + 3600
    });
    remember(root, &player(&first, "Player1")).unwrap();
    remember(root, &player(&second, "Player2")).unwrap();
    select(root, &first).unwrap();
    assert_eq!(status(root)["id"], first);
    let index = std::fs::read_to_string(root.join("players.json")).unwrap();
    assert!(!index.contains("test-access") && !index.contains("test-refresh"));
    logout(root).unwrap();
    assert!(status(root).is_null());
    select(root, &second).unwrap();
    assert_eq!(status(root)["id"], second);
    logout(root).unwrap();
    assert_eq!(profiles(root), json!([]));
}
