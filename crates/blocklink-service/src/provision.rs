//! SSH bootstrap only; routine administration uses the outbound agent.
use super::*;
use base64::{engine::general_purpose::STANDARD_NO_PAD,Engine as _};
use ssh2::Session;
use std::net::{TcpStream,ToSocketAddrs};
fn connect(p:&Value)->Result<Session>{
    let host=field(p,"host")?;anyhow::ensure!(!host.is_empty()&&host.len()<=253&&host.bytes().all(|b|b.is_ascii_alphanumeric()||b".-:".contains(&b)),"Invalid SSH host");
    let port:u16=p["port"].as_u64().unwrap_or(22).try_into()?;anyhow::ensure!(port>0,"Invalid SSH port");
    let address=(host,port).to_socket_addrs()?.next().context("SSH host did not resolve")?;
    let socket=TcpStream::connect_timeout(&address,Duration::from_secs(15))?;let mut session=Session::new()?;
    session.set_tcp_stream(socket);session.set_timeout(30_000);session.handshake()?;Ok(session)
}
fn fingerprint(s:&Session)->Result<String>{Ok(format!("SHA256:{}",STANDARD_NO_PAD.encode(s.host_key_hash(ssh2::HashType::Sha256).context("SSH host key unavailable")?)))}
pub(super) fn probe(p:&Value)->Result<Value>{let s=connect(p)?;Ok(json!({"fingerprint":fingerprint(&s)?}))}
fn run(s:&Session,command:&str)->Result<String>{
    let mut c=s.channel_session()?;c.exec(command)?;let mut output=String::new();c.read_to_string(&mut output)?;
    let mut errors=String::new();c.stderr().read_to_string(&mut errors)?;c.wait_close()?;
    anyhow::ensure!(c.exit_status()?==0,"Remote setup failed: {}",errors.chars().take(2000).collect::<String>());Ok(output)
}
fn upload(s:&Session,path:&str,bytes:&[u8],mode:i32)->Result<()>{let mut c=s.scp_send(Path::new(path),mode,bytes.len() as u64,None)?;c.write_all(bytes)?;c.send_eof()?;c.wait_eof()?;c.close()?;c.wait_close()?;Ok(())}
fn stage(e:&Engine,id:&str,message:&str,state:&str)->Result<()>{write_json(&e.ws.root().join(format!("deployment-{id}.json")),&json!({"hostId":id,"stage":message,"state":state,"updatedAt":auth::now()}))}
const DEFAULT_DOWNLOAD_BASE:&str="https://github.com/marcusyang-meta/blocklink/releases/download";
fn download_url(version:&str)->String{
    let base=std::env::var("BLOCKLINK_SERVICE_DOWNLOAD_BASE").ok().map(|v|v.trim().trim_end_matches('/').to_owned()).filter(|v|!v.is_empty()).unwrap_or_else(||DEFAULT_DOWNLOAD_BASE.to_owned());
    format!("{base}/{version}/blocklink-service-linux-x86_64")
}
fn release_client(url:&str)->Result<reqwest::blocking::Client>{
    // The shared net::client() is HTTPS-only; a download-base override may
    // only relax that for a loopback origin, mirroring the lobby rule.
    let parsed=reqwest::Url::parse(url)?;
    let loopback_http=parsed.scheme()=="http"&&matches!(parsed.host_str(),Some("127.0.0.1"|"localhost"|"[::1]"));
    anyhow::ensure!(parsed.scheme()=="https"||loopback_http,"Release download must use HTTPS (loopback HTTP is allowed for local testing)");
    Ok(reqwest::blocking::Client::builder().https_only(!loopback_http).connect_timeout(Duration::from_secs(20)).timeout(Duration::from_secs(240)).build()?)
}
fn deployment_mode(p:&Value)->Result<&str>{
    let mode=match p.get("deploymentMode") { None=>"systemd", Some(v)=>v.as_str().context("Deployment mode must be a string")? };
    anyhow::ensure!(["systemd","docker"].contains(&mode),"Unsupported deployment mode");
    Ok(mode)
}
pub(super) fn deploy(e:&Arc<Engine>,p:&Value,report:game::Reporter)->Result<Value>{
    let mode=deployment_mode(p)?;
    let id=field(p,"hostId")?;anyhow::ensure!(id.len()==32&&id.bytes().all(|b|b.is_ascii_hexdigit()),"Invalid host ID");
    let step=|m:&str|->Result<()>{stage(e,id,m,"running")?;report(m.into());Ok(())};
    let result=(||->Result<Value>{
        step("Verifying SSH host identity")?;let s=authenticate(e,p)?;
        step("Checking Linux, architecture and administrator access")?;
        let facts=run(&s,"set -eu; test \"$(uname -s)\" = Linux; uname -m; id -u; df -Pk /var/lib | tail -1 | awk '{print $4}'")?;
        let lines=facts.lines().collect::<Vec<_>>();anyhow::ensure!(lines.len()==3&&lines[0]=="x86_64","Initial managed-host preview requires Linux x86_64");
        anyhow::ensure!(lines[2].parse::<u64>()?>1_048_576,"At least 1 GiB of free space is required for the host service");
        let sudo=if lines[1]=="0"{""}else{run(&s,"sudo -n true")?;"sudo -n "};
        if mode=="docker" { run(&s,&format!("{sudo}docker info >/dev/null"))?; }
        else { run(&s,"command -v systemctl >/dev/null; test -d /run/systemd/system")?; }
        step("Registering the management identity")?;managed::enroll(e,id)?;let c=managed::credentials(e,id)?;
        let config=json!({"url":c["url"],"hostId":id,"agentToken":c["agentToken"]});
        step("Downloading and verifying the headless service")?;
        let version=p["releaseTag"].as_str().unwrap_or(concat!("v",env!("CARGO_PKG_VERSION")));
        anyhow::ensure!(version.starts_with('v')&&version.len()<=80&&version.bytes().all(|b|b.is_ascii_alphanumeric()||b".-".contains(&b)),"Invalid release tag");
        let url=download_url(version);
        let dl=release_client(&url)?;
        let checksum=dl.get(format!("{url}.sha256")).send()?.error_for_status().context("This release has no headless service artifact yet")?.text()?;
        let expected=checksum.split_whitespace().next().context("Missing checksum")?;anyhow::ensure!(expected.len()==64&&expected.bytes().all(|b|b.is_ascii_hexdigit()),"Invalid release checksum");
        let mut file=tempfile::NamedTempFile::new_in(e.ws.root())?;let mut response=dl.get(&url).send()?.error_for_status()?;
        let n=std::io::copy(&mut response.by_ref().take(268_435_457),&mut file)?;file.flush()?;
        anyhow::ensure!(n<=268_435_456&&hash_file(file.path(),"sha256")?.eq_ignore_ascii_case(expected),"Headless service checksum mismatch");
        let dir=format!("/tmp/blocklink-{}",uuid::Uuid::new_v4().simple());run(&s,&format!("umask 077; mkdir {dir}"))?;
        let installation=(||->Result<()>{
            step("Uploading the service and one-time agent configuration")?;
            upload(&s,&format!("{dir}/blocklink-service"),&fs::read(file.path())?,0o700)?;upload(&s,&format!("{dir}/agent.json"),&serde_json::to_vec(&config)?,0o600)?;
            let installer:&[u8]=if mode=="docker" {
                upload(&s,&format!("{dir}/managed.Dockerfile"),include_bytes!("managed.Dockerfile"),0o600)?;
                include_bytes!("managed-docker-install.sh")
            } else { include_bytes!("managed-install.sh") };
            upload(&s,&format!("{dir}/install.sh"),installer,0o700)?;
            step(if mode=="docker" {"Building and starting the Docker agent"} else {"Installing the persistent system service"})?;run(&s,&format!("{sudo}sh {dir}/install.sh {dir}"))?;Ok(())
        })();let _=run(&s,&format!("rm -rf -- {dir}"));installation?;
        step("Waiting for the agent to connect")?;
        for _ in 0..15{if let Ok(status)=managed::owner_request(e,"managed-status",&json!({"hostId":id})){if status["online"]==true{stage(e,id,"Agent connected","done")?;return Ok(json!({"hostId":id,"online":true}));}}std::thread::sleep(Duration::from_secs(2));}
        bail!("Service installed, but the agent has not connected. Check outbound HTTPS access and refresh host status before reinstalling.")
    })();if result.is_err(){let _=stage(e,id,"Deployment interrupted; retry from the app","error");}result
}
#[cfg(test)] mod tests{use super::*;#[test] fn rejects_host_shell_syntax_before_network_access(){assert!(connect(&json!({"host":"x;touch /tmp/pwn"})).is_err());assert!(connect(&json!({"host":"-oProxyCommand=sh"})).is_err());}}

#[cfg(test)] mod docker_tests { use super::*; #[test] fn deployment_mode_is_allowlisted_and_legacy_compatible(){assert_eq!(deployment_mode(&json!({})).unwrap(),"systemd");assert_eq!(deployment_mode(&json!({"deploymentMode":"docker"})).unwrap(),"docker");assert!(deployment_mode(&json!({"deploymentMode":"docker; sh"})).is_err());}
#[test] fn download_url_defaults_to_github_and_honors_override(){std::env::remove_var("BLOCKLINK_SERVICE_DOWNLOAD_BASE");assert_eq!(download_url("v1.2.3"),"https://github.com/marcusyang-meta/blocklink/releases/download/v1.2.3/blocklink-service-linux-x86_64");std::env::set_var("BLOCKLINK_SERVICE_DOWNLOAD_BASE","http://127.0.0.1:8799/");assert_eq!(download_url("v1.2.3"),"http://127.0.0.1:8799/v1.2.3/blocklink-service-linux-x86_64");std::env::remove_var("BLOCKLINK_SERVICE_DOWNLOAD_BASE");}
#[test] fn release_client_requires_https_except_on_loopback(){assert!(release_client("https://example.com/v1/blocklink-service-linux-x86_64").is_ok());assert!(release_client("http://127.0.0.1:8799/v1/blocklink-service-linux-x86_64").is_ok());assert!(release_client("http://example.com/v1/blocklink-service-linux-x86_64").is_err());assert!(release_client("http://127.0.0.1.evil.example/v1/blocklink-service-linux-x86_64").is_err());} }

fn authenticate(e:&Engine,p:&Value)->Result<Session>{
    let s=connect(p)?;
        anyhow::ensure!(fingerprint(&s)?==field(p,"fingerprint")?,"SSH host key changed. Verify the server identity before retrying.");
        let user=field(p,"username")?;anyhow::ensure!(!user.is_empty()&&user.len()<=64&&user.bytes().all(|b|b.is_ascii_alphanumeric()||b"_-".contains(&b)),"Invalid SSH username");

        if let Some(key)=p["privateKey"].as_str().filter(|s|!s.is_empty()){
            let mut f=tempfile::NamedTempFile::new_in(e.ws.root())?;f.write_all(key.as_bytes())?;f.flush()?;
            s.userauth_pubkey_file(user,None,f.path(),p["passphrase"].as_str().filter(|s|!s.is_empty()))?;
        }else{s.userauth_password(user,field(p,"password")?)?;}
        anyhow::ensure!(s.authenticated(),"SSH authentication failed");s.set_timeout(300_000);

    Ok(s)
}
fn migration_args(p:&Value,source:&str,apply:bool)->Result<Value>{
    use anyhow::ensure;
    ensure!(source.starts_with('/')&&source!="/"&&source.len()<2048&&!source.chars().any(char::is_control)&&!source.split('/').any(|s|s==".."),"请填写服务器上已解压的备份目录");
    let loader=field(p,"loader")?;
    ensure!(matches!(loader,"vanilla"|"fabric"|"forge"|"neoforge"|"quilt"),"请选择游戏类型");
    let mc=field(p,"minecraft")?;
    blocklink_model::validate_version(mc,true)?;
    let port=p["gamePort"].as_u64().filter(|n|(1024..=65535).contains(n)).context("请选择可用的新端口")?;
    let name=field(p,"name")?.trim();
    ensure!(!name.is_empty()&&name.chars().count()<=80&&!name.chars().any(char::is_control),"请填写新服务器名称");
    let mut args=vec![source.to_string(),format!("--name={name}"),format!("--port={port}"),format!("--minecraft={mc}"),format!("--loader={loader}")];
    if loader!="vanilla"{
        let version=field(p,"loaderVersion")?;
        blocklink_model::validate_version(version,true)?;
        args.push(format!("--loader-version={version}"));
    }
    if apply{
        let hash=field(p,"digest")?;
        ensure!(p["trusted"]==true&&hash.len()==64&&hash.bytes().all(|b|b.is_ascii_hexdigit()),"请先检查备份并确认来源");
        args.push(format!("--expect-digest={hash}"));args.push("--apply".into());
    }
    Ok(json!(args))
}
fn invoke_import(s:&Session,id:&str,args:&Value)->Result<Value>{
    // Keep paths and user input out of the remote shell command.
    let input=STANDARD_NO_PAD.encode(serde_json::to_vec(&json!({"host":id,"args":args}))?);
    let init=format!(r#"import json,base64,sys
request=json.loads(base64.b64decode('{input}==='))
with open('/var/lib/blocklink-docker/agent.json') as f:
    if json.load(f).get('hostId')!=request['host']:
        raise ValueError('Wrong Docker host')
if not request['args']:
    print(json.dumps(dict(ok=True)))
    sys.exit(0)
sys.argv=['crafty_import.py']+request['args']
"#);
    let root=run(s,"id -u")?.trim()=="0";
    let mut channel=s.channel_session()?;
    channel.exec(if root{"python3 -I -"}else{"sudo -n python3 -I -"})?;
    channel.write_all(init.as_bytes())?;
    channel.write_all(include_bytes!("../../../scripts/crafty_import.py"))?;
    channel.send_eof()?;
    let mut out=String::new();channel.read_to_string(&mut out)?;
    let mut errors=String::new();channel.stderr().read_to_string(&mut errors)?;channel.wait_close()?;
    if channel.exit_status()?!=0{
        if errors.contains("Snapshot changed"){bail!("备份内容发生变化，请重新检查")}
        if errors.contains("Wrong Docker host"){bail!("所选服务器与这台主机不匹配")}
        if errors.contains("Missing regular server.properties"){bail!("请选包含 server.properties 的备份文件夹")}
        if errors.contains("Port already assigned")||errors.contains("Address already in use"){bail!("新端口已被占用，请更换")}
        if errors.contains("New instance"){bail!("迁移未完成，请勿启动新服务器。原存档未更改")}
        bail!("无法导入，请检查备份、游戏版本和主机上的 Docker 服务")
    }
    let result:Value=serde_json::from_str(&out)?;
    Ok(json!({"world":result["world"],"files":result["files"],"mods":result["mods"],"bytes":result["bytes"],"skipped":result["skipped"].as_array().map(Vec::len),"digest":result["digest"],"id":result["id"]}))
}
pub(super) fn migrate(e:&Arc<Engine>,p:&Value,apply:bool,report:game::Reporter)->Result<Value>{
    let id=field(p,"hostId")?;
    anyhow::ensure!(id.len()==32&&id.bytes().all(|b|b.is_ascii_hexdigit()),"请选择已连接的主机");
    managed::credentials(e,id)?;
    if let Some(path)=p["localWorld"].as_str(){
        return upload_world(e,p,id,Path::new(path),apply,report)
    }
    let args=migration_args(p,field(p,"snapshot")?,apply)?;
    report("正在检查服务器身份".into());
    let s=authenticate(e,p)?;
    s.set_timeout(1_800_000);
    report(if apply{"正在创建独立服务器".into()}else{"正在检查备份".into()});
    invoke_import(&s,id,&args)
}
#[test]
fn offline_import_requires_review(){
    let p=json!({"loader":"vanilla","minecraft":"1.21.1","gamePort":25602,"name":"My World"});
    assert!(migration_args(&p,"/data/../private",false).is_err());
    let args=migration_args(&p,"/backups/My World",false).unwrap();
    assert_eq!(args[0],"/backups/My World");
    assert!(migration_args(&p,"/backups/My World",true).is_err());
}

fn send_tree(ftp:&ssh2::Sftp,local:&Path,remote:&str)->Result<()>{
    worlds::safe_tree(local)?;
    if local.is_dir(){
        ftp.mkdir(Path::new(remote),0o700)?;
        for f in fs::read_dir(local)?{
            let f=f?;
            let name=f.file_name().into_string().map_err(|_|anyhow::anyhow!("无法识别文件名"))?;
            packs::portable(&name)?;
            send_tree(ftp,&f.path(),&format!("{remote}/{name}"))?;
        }
    }else{
        let mut original=fs::File::open(local)?;
        let length=original.metadata()?.len();
        let mut target=ftp.open_mode(Path::new(remote),ssh2::OpenFlags::WRITE|ssh2::OpenFlags::CREATE|ssh2::OpenFlags::EXCLUSIVE,0o600,ssh2::OpenType::File)?;
        anyhow::ensure!(std::io::copy(&mut original,&mut target)?==length,"上传不完整");
        target.flush()?;
        target.close()?;
    }
    Ok(())
}
fn upload_world(e:&Engine,p:&Value,id:&str,src:&Path,apply:bool,report:game::Reporter)->Result<Value>{
    anyhow::ensure!(p["loader"]=="vanilla","单独上传世界时请选择原版，模组服请使用完整备份");
    let mc=field(p,"minecraft")?;
    migration_args(p,"/tmp/preview",apply)?;
    if !apply{return worlds::upload_source(src,mc,None)}
    report("正在核对存档".into());
    let temp=tempfile::tempdir_in(e.ws.root())?;
    anyhow::ensure!(!temp.path().canonicalize()?.starts_with(src.canonicalize()?),"请选择独立世界目录");
    let stage=temp.path().join("world");
    let check=worlds::upload_source(src,mc,Some(&stage))?;
    anyhow::ensure!(check["digest"]==p["digest"],"世界发生了变化，请重新检查");
    fs::write(temp.path().join("server.properties"),"level-name=world\nonline-mode=true\nserver-port=0\n")?;
    let s=authenticate(e,p)?;
    s.set_timeout(1_800_000);
    invoke_import(&s,id,&json!([]))?;
    let remote=run(&s,"mktemp -d /tmp/blocklink-world.XXXXXXXXXX")?.trim().to_owned();
    anyhow::ensure!(remote.strip_prefix("/tmp/blocklink-world.").is_some_and(|v|v.len()==10&&v.bytes().all(|c|c.is_ascii_alphanumeric())),"远程目录无效");
    let send=(||->Result<Value>{
        report("正在上传世界副本".into());
        let root=format!("{remote}/server");
        send_tree(&s.sftp()?,temp.path(),&root)?;
        let mut args=migration_args(p,&root,false)?;
        let preview=invoke_import(&s,id,&args)?;
        let digest=field(&preview,"digest")?;
        report("正在创建新服务器".into());
        let list=args.as_array_mut().context("存档参数无效")?;
        list.push(json!(format!("--expect-digest={digest}")));list.push(json!("--apply"));
        invoke_import(&s,id,&args)
    })();
    // Only the random, strictly checked directory created above belongs to this transfer.
    let _=run(&s,&format!("rm -rf -- {remote}"));
    send
}
