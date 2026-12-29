#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use serde_json::Value;
use tauri_plugin_deep_link::DeepLinkExt;
use tauri::Emitter;
use std::path::PathBuf;
struct AppState(PathBuf);
struct ServiceReady(std::sync::Arc<std::sync::Mutex<bool>>);
mod updates;
fn read_invite(path:PathBuf)->Option<String>{
    use std::io::Read;
    if path.extension()?.to_str()? != "blocklink" {return None}
    let meta=std::fs::symlink_metadata(&path).ok()?;
    if !meta.is_file()||meta.len()>4096{return None}
    let mut link=String::new();
    std::fs::File::open(path).ok()?.take(4097).read_to_string(&mut link).ok()?;
    blocklink_service::invitation_url(&link)
}
#[tauri::command]
fn enable_invites(app:tauri::AppHandle)->Result<(),String>{
    #[cfg(any(target_os="linux",target_os="windows"))]
    {
        if !app.deep_link().is_registered("blocklink").unwrap_or(false) {
            app.deep_link().register("blocklink").map_err(|_|"请使用邀请文件，或在启动器中粘贴邀请链接".to_owned())?;
        }
        return Ok(())
    }
    #[cfg(not(any(target_os="linux",target_os="windows")))]
    {let _=app;Err("请使用安装版打开邀请链接".to_owned())}
}
#[tauri::command]
fn startup_invite(app:tauri::AppHandle)->Option<String>{
    if let Ok(Some(urls))=app.deep_link().get_current(){
        if let Some(valid)=urls.iter().find_map(|u|blocklink_service::room_link(u.as_str())){return Some(valid)}
    }
    let args:Vec<_>=std::env::args_os().collect();
    if args.len()!=2{return None}
    read_invite(PathBuf::from(&args[1]))
}
#[tauri::command]
async fn pick_invite(app:tauri::AppHandle)->Result<Option<String>,String>{
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move ||{
        let Some(file)=app.dialog().file().add_filter("Blocklink",&["blocklink"]).blocking_pick_file() else{return Ok(None)};
        read_invite(PathBuf::from(file.to_string())).map(Some).ok_or_else(||"邀请文件无效，请向房主索取新邀请".to_owned())
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn pick_world(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .blocking_pick_folder()
            .map(|f| f.to_string())
    })
    .await
    .map_err(|e| e.to_string())
}
#[tauri::command]
async fn pick_mod(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("Minecraft Mod", &["jar"])
            .blocking_pick_file()
            .map(|f| f.to_string())
    })
    .await
    .map_err(|e| e.to_string())
}
#[tauri::command]
async fn pick_pack(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("Minecraft Modpack", &["mrpack", "zip"])
            .blocking_pick_file()
            .map(|f| f.to_string())
    })
    .await
    .map_err(|e| e.to_string())
}
#[tauri::command]
async fn save_pack(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || app.dialog().file().add_filter("Minecraft Modpack", &["mrpack"]).set_file_name("My-modpack.mrpack").blocking_save_file().map(|f|f.to_string())).await.map_err(|e|e.to_string())
}
#[tauri::command]
async fn save_diagnostic(app:tauri::AppHandle,text:String)->Result<bool,String>{
    use tauri_plugin_dialog::DialogExt;
    if text.len()>524288{return Err("报告过长".into())}
    tauri::async_runtime::spawn_blocking(move||{
        let Some(f)=app.dialog().file().add_filter("Text",&["txt"]).set_file_name("Blocklink-report.txt").blocking_save_file() else{return Ok(false)};
        let path=f.into_path().map_err(|e|e.to_string())?;
        if path.extension().and_then(|v|v.to_str())!=Some("txt"){return Err("请选择 .txt 文件".to_string())}
        std::fs::write(path,text).map_err(|e|e.to_string())?;
        Ok(true)
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command]
fn open_link(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if cfg!(windows) && url == "minecraft://openServersTab" {
        return app.opener().open_url(url,None::<&str>).map_err(|_|"请先安装 Minecraft for Windows".into());
    }
    if ![
        "https://www.minecraft.net/eula",
        "https://microsoft.com/devicelogin",
        "https://www.microsoft.com/link",
    ]
    .contains(&url.as_str())
    {
        return Err("不允许打开此链接".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn open_folder(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    id: Option<String>,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let path = if let Some(id) = id {
        if id.len() != 36 || !id.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-') {
            return Err("无效实例".into());
        }
        state.0.join("instances").join(id).join("game")
    } else {
        state.0.clone()
    };
    if !path.is_dir() {
        return Err("目录尚未创建".into());
    }
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn open_content_backups(app:tauri::AppHandle,state:tauri::State<'_,AppState>,id:String)->Result<(),String>{
    use tauri_plugin_opener::OpenerExt;
    let id=uuid::Uuid::parse_str(&id).map_err(|e|e.to_string())?;
    let path=state.0.join("instances").join(id.to_string()).join("content-backups");
    if !path.is_dir(){return Err("还没有设置备份 / No settings backups yet".into())}
    app.opener().open_path(path.to_string_lossy(),None::<&str>).map_err(|e|e.to_string())
}
#[tauri::command]
async fn call(
    state: tauri::State<'_, AppState>,
    ready: tauri::State<'_, ServiceReady>,
    action: String,
    payload: Value,
) -> Result<Value, String> {
    let root = state.0.clone();
    let ready = ready.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        {
            let mut connected=ready.lock().map_err(|e|e.to_string())?;
            if !*connected {
                blocklink_service::ensure_service(&root).map_err(|e|format!("{e:#}"))?;
                *connected=true;
            }
        }
        let result=blocklink_service::rpc(&root, &action, payload).map_err(|e| format!("{e:#}"));
        if action=="status" && result.is_err() {
            if let Ok(mut connected)=ready.lock(){*connected=false;}
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}
fn main() {
    let args: Vec<_> = std::env::args_os().collect();
    #[cfg(windows)]
    if args.get(1).is_some_and(|a|a=="--apply-launcher-update"){
        if let (Some(target),Some(root))=(args.get(2),args.get(3)){if let Err(error)=updates::apply_windows(PathBuf::from(target),PathBuf::from(root)){let _=std::fs::write(PathBuf::from(root).join("update-error.txt"),error);}}
        return;
    }
    if args.get(1).is_some_and(|a| a == "--service") {
        let root = args
            .get(2)
            .map(PathBuf::from)
            .unwrap_or_else(blocklink_service::default_root);
        if let Err(e) = blocklink_service::serve(root) {
            eprintln!("{e:#}")
        }
        return;
    }
    let root = if args.get(1).is_some_and(|a| a == "--data-dir") {
        args.get(2)
            .map(PathBuf::from)
            .unwrap_or_else(blocklink_service::default_root)
    } else {
        blocklink_service::default_root()
    };
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Pending(std::sync::Mutex::new(None)))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            app.manage(ServiceReady(std::sync::Arc::new(std::sync::Mutex::new(false))));
            use tauri::Manager;
            app.manage(AppState(root.clone()));
            let handle=app.handle().clone();
            app.deep_link().on_open_url(move |event|{
                if let Some(link)=event.urls().iter().find_map(|u|blocklink_service::room_link(u.as_str())){
                    let _=handle.emit("blocklink-invitation",link);
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            call,
            pick_mod,
            pick_pack,
            save_pack,
            save_diagnostic,
            updates::confirm_update_startup,
            updates::check_update,
            updates::install_update,
            pick_world,
            pick_invite,
            startup_invite,
            enable_invites,
            open_link,
            open_folder,
            open_content_backups
        ])
        .run(tauri::generate_context!())
        .expect("Blocklink 启动失败");
}
