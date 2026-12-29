//! Only the local desktop can change the selected, signed-in player's appearance.
use super::*;
use anyhow::ensure;
use base64::{engine::general_purpose::STANDARD,Engine as _};
const PROFILE:&str="https://api.minecraftservices.com/minecraft/profile";
fn skin_form(p:&Value)->Result<(String,Vec<u8>)>{
    let variant=field(p,"variant")?;
    ensure!(matches!(variant,"slim"|"classic"),"请选择手臂宽度");
    let image=field(p,"image")?;
    ensure!(image.len()<200000,"图片太大");
    let data=STANDARD.decode(image)?;
    ensure!(data.len()>32&&data.starts_with(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")&&data[16..20]==64u32.to_be_bytes()&&(data[20..24]==64u32.to_be_bytes()||data[20..24]==32u32.to_be_bytes()),"请选择 64×64 或 64×32 的 PNG 皮肤");
    let boundary=format!("Blocklink{}",uuid::Uuid::new_v4().simple());
    let mut out=format!("--{boundary}\r\nContent-Disposition: form-data; name=\"variant\"\r\n\r\n{variant}\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"skin.png\"\r\nContent-Type: image/png\r\n\r\n").into_bytes();
    out.extend(data);
    out.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    Ok((format!("multipart/form-data; boundary={boundary}"),out))
}
pub(super) fn request(e:&Engine,p:&Value)->Result<Value>{
    if field(p,"action")? == "preview" {
        let current = e.active_account(false)?;
        ensure!(current["offline"] != true && field(&current,"id")? == field(p,"player")?, "请确认当前微软账户");
        let (_, profile) = auth::account_with_profile(e.ws.root())?;
        ensure!(profile["id"] == current["id"], "玩家已切换，请重新打开");
        return preview(&profile);
    }
    let a=e.active_account(true)?;
    ensure!(a["offline"]!=true&&field(&a,"id")?==field(p,"player")?,"请确认当前微软账户");
    let c=reqwest::blocking::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(25)).build()?;
    let action=field(p,"action")?;
    let req=match action{
        "view"=>c.get(PROFILE),
        "skin"=>{
            let (content,body)=skin_form(p)?;
            c.post(format!("{PROFILE}/skins")).header("Content-Type",content).body(body)
        },
        "reset"=>c.delete(format!("{PROFILE}/skins/active")),
        "cape"=>{
            let cape=uuid::Uuid::parse_str(field(p,"cape")?)?;
            c.put(format!("{PROFILE}/capes/active")).json(&json!({"capeId":cape.to_string()}))
        },
        "hide"=>c.delete(format!("{PROFILE}/capes/active")),
        _=>bail!("请选择外观")
    };
    let res=req.bearer_auth(field(&a,"token")?).send().context("暂时无法连接 Minecraft")?;
    ensure!(res.status().is_success(),"Minecraft 暂未接受请求，请确认登录后再试（{}）",res.status().as_u16());
    if action!="view"{return Ok(json!({"saved":true}))}
    let v:Value=res.json()?;
    ensure!(v["id"]==a["id"],"玩家已切换，请重新打开");
    let capes=v["capes"].as_array().into_iter().flatten().map(|item|json!({"id":item["id"],"name":item["alias"],"active":item["state"]=="ACTIVE"})).collect::<Vec<_>>();
    Ok(json!({"capes":capes}))
}
#[test]
fn skin_form_only_accepts_skin_dimensions(){
    let mut data=b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR".to_vec();
    data.resize(60,0);
    data[19]=64;data[23]=64;
    let input=|v:&[u8]|json!({"image":STANDARD.encode(v),"variant":"slim"});
    let (_,body)=skin_form(&input(&data)).unwrap();
    assert!(body.windows(data.len()).any(|part|part==data.as_slice()));
    data[19]=63;assert!(skin_form(&input(&data)).is_err());
    assert!(skin_form(&input(&[])).is_err());
}

fn texture_url(url: &str) -> Result<String> {
    let hash = url.strip_prefix("https://textures.minecraft.net/texture/")
        .or_else(|| url.strip_prefix("http://textures.minecraft.net/texture/"))
        .unwrap_or("");
    ensure!((32..=64).contains(&hash.len()) && hash.bytes().all(|b| b.is_ascii_hexdigit()), "Invalid texture");
    Ok(format!("https://textures.minecraft.net/texture/{hash}"))
}

fn active_skin(profile: &Value) -> Option<&Value> {
    profile["skins"].as_array()?.iter().find(|skin| skin["state"] == "ACTIVE")
}

fn preview(profile: &Value) -> Result<Value> {
    use std::io::Read;
    let Some(skin) = active_skin(profile) else { return Ok(Value::Null) };
    let url = texture_url(field(skin, "url")?)?;
    // Texture downloads never receive the profile's bearer token.
    let response = reqwest::blocking::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10)).build()?.get(url).send()?;
    ensure!(response.status().is_success(), "Texture unavailable");
    let mut bytes = Vec::new();
    response.take(200001).read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= 200000 && bytes.len() > 32 &&
        bytes.starts_with(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR") &&
        bytes[16..20] == 64u32.to_be_bytes() &&
        (bytes[20..24] == 64u32.to_be_bytes() || bytes[20..24] == 32u32.to_be_bytes()), "Invalid skin");
    Ok(json!({"image": STANDARD.encode(bytes), "slim": skin["variant"] == "SLIM"}))
}

#[test]
fn preview_only_uses_active_official_textures() {
    let profile = json!({"skins":[{"state":"INACTIVE"},{"state":"ACTIVE","variant":"SLIM"}]});
    assert_eq!(active_skin(&profile).unwrap()["variant"], "SLIM");
    assert!(preview(&json!({"skins":[]})).unwrap().is_null());
    let hash = "a".repeat(64);
    let url = format!("http://textures.minecraft.net/texture/{hash}");
    assert_eq!(texture_url(&url).unwrap(), url.replacen("http:", "https:", 1));
    assert!(texture_url(&format!("{url}/../other")).is_err());
    assert!(texture_url(&url.replace(".net/", ".net.example.org/")).is_err());
}
