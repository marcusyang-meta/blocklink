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
