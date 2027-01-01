const encoder = new TextEncoder();
const json = (value, status = 200) => Response.json(value, {status, headers: {'Cache-Control': 'no-store'}});
const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))), b => b.toString(16).padStart(2, '0')).join('');
const bearer = request => request.headers.get('Authorization')?.replace(/^Bearer /, '') || '';
const limit = (value, fallback, max) => Math.max(1, Math.min(Number(value) || fallback, max));
async function body(request) {
  const reader = request.body?.getReader(); if (!reader) throw new Error('请求为空');
  const chunks = []; let size = 0;
  for (;;) {const {done, value} = await reader.read(); if (done) break; size += value.length; if (size > 65536) {await reader.cancel(); throw new Error('请求过大');} chunks.push(value);}
  const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.length;}
  return JSON.parse(new TextDecoder().decode(bytes));
}
function label(value, max = 80) { return typeof value === 'string' ? value.trim().slice(0, max) : ''; }
function metadata(value) {
  return {name: label(value.name) || 'Blocklink 房间', minecraft: label(value.minecraft, 40), loader: label(value.loader, 60),
    running: value.running === true, modCount: Math.min(10000, Math.max(0, Number(value.modCount) || 0))};
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if(env.PLAYER_HOSTS==='true' && (url.pathname==='/host/native'||url.pathname.startsWith('/api/mobile-host/')||
        url.pathname.startsWith('/api/account/')||['/login','/login/start','/login/check','/login/select','/logout'].includes(url.pathname))){
        const response=await accountRoute(request,env,url);
        if(response)return response;
      }
      if (['GET','HEAD'].includes(request.method) && ['/','/en','/en/'].includes(url.pathname)) return islandPage(request);
      if (url.pathname==='/updates/latest.json' && request.method==='GET') return latestUpdate(request,env);
      // Empty same-origin document for the native client's account session.
      // The mobile API verifies the owner independently on every request.
      if (request.method === 'GET' && url.pathname === '/host/native') {
        return new Response('<!doctype html><meta charset="utf-8"><title>Blocklink</title>', {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
            'Content-Security-Policy': "default-src 'none'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
          }
        });
      }
      if (url.pathname === '/health') return json({service: 'blocklink-lobby', version: 1, turnConfigured: !!(env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN)});
      if ((request.method === 'GET' || request.method === 'HEAD') && (['/', '/privacy', '/en', '/en/', '/en/privacy', '/updates/latest.json'].includes(url.pathname) || url.pathname.startsWith('/assets/') || url.pathname.startsWith('/downloads/'))) {
        if (!env.ASSETS) return json({error: '页面暂不可用'}, 503);
        const assetUrl=new URL(request.url);
        const asset=await env.ASSETS.fetch(new Request(assetUrl,request));
        const response=new Response(asset.body,asset);
        response.headers.set('Referrer-Policy','no-referrer');
        response.headers.set('X-Content-Type-Options','nosniff');
        response.headers.set('Content-Security-Policy',"default-src 'none'; img-src 'self'; style-src 'self'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
        if(url.pathname.endsWith('.exe')) response.headers.set('Content-Disposition','attachment; filename="Blocklink.exe"');
        if(url.pathname==='/updates/latest.json') response.headers.set('Cache-Control','public, max-age=300');
        return response;
      }
      if (request.method === 'GET' && /^\/invite\/[a-f0-9]{32}$/.test(url.pathname)) return islandPage(request,true);
      if (url.pathname === '/api/rooms/challenge' && request.method === 'POST' && env.PLAYER_ROOMS === 'true') {
        const bucket = await digest(request.headers.get('CF-Connecting-IP') || 'local');
        return env.ROOMS.get(env.ROOMS.idFromName('registry')).fetch(new Request('https://room/challenge', {method:'POST', body:JSON.stringify({bucket})}));
      }
      if (url.pathname === '/api/rooms' && request.method === 'POST') {
        if (env.PLAYER_ROOMS === 'true' && !bearer(request)) {
          const {proof, ...input} = await body(request);
          if (!proof || !/^[a-f0-9]{20}$/.test(proof.challenge) || !/^[a-f0-9]{16}$/.test(proof.nonce) ||
              !/^[a-f0-9]{32}$/.test(proof.id) || typeof proof.name !== 'string' || !/^[a-zA-Z0-9_]{1,16}$/.test(proof.name))
            return json({error:'请登录 Minecraft 后开房'},401);
          const registry = env.ROOMS.get(env.ROOMS.idFromName('registry'));
          const check = await registry.fetch(new Request('https://room/consume', {method:'POST',body:JSON.stringify({challenge:proof.challenge})}));
          if (!check.ok) return check;
          const verify = new URL('https://sessionserver.mojang.com/session/minecraft/hasJoined');
          verify.searchParams.set('username',proof.name);
          verify.searchParams.set('serverId','b10c'+proof.challenge+proof.nonce);
          const result = await fetch(verify,{redirect:'manual',signal:AbortSignal.timeout(8000)});
          const profile = result.status===200 ? await result.json() : null;
          if (profile?.id !== proof.id || profile?.name !== proof.name) return json({error:'未能验证玩家，请重新登录后再试'},401);
          const ownerId = await digest(profile.id);
          return registry.fetch(new Request('https://room/registry',{method:'POST',body:JSON.stringify({...metadata(input),ownerId})}));
        }
        if (!env.LOBBY_HOST_KEY || await digest(bearer(request)) !== await digest(env.LOBBY_HOST_KEY)) return json({error: '开房凭据无效'}, 401);
        const input = metadata(await body(request));
        return env.ROOMS.get(env.ROOMS.idFromName('registry')).fetch(new Request('https://room/registry', {method: 'POST', body: JSON.stringify(input)}));
      }
      if (url.pathname === '/api/hosts' && request.method === 'POST') {
        if (!env.HOSTS) return json({error: 'Managed hosts are not enabled'}, 503);
        if (!env.LOBBY_HOST_KEY || await digest(bearer(request)) !== await digest(env.LOBBY_HOST_KEY)) return json({error: 'Invalid registration credential'}, 401);
        const input = await body(request);
        if (!/^[a-f0-9]{32}$/.test(input.id) || !/^[a-f0-9]{64}$/.test(input.ownerToken) || !/^[a-f0-9]{64}$/.test(input.agentToken) || input.ownerToken === input.agentToken) return json({error: 'Invalid enrollment'}, 400);
        return env.HOSTS.get(env.HOSTS.idFromName(input.id)).fetch(new Request('https://host/init', {method:'POST', body:JSON.stringify(input)}));
      }
      const hostMatch = url.pathname.match(/^\/api\/hosts\/([a-f0-9]{32})(\/commands|\/poll|\/revoke)?$/);
      if (hostMatch) {
        if (!env.HOSTS) return json({error: 'Managed hosts are not enabled'}, 503);
        return env.HOSTS.get(env.HOSTS.idFromName(hostMatch[1])).fetch(request);
      }
      const match = url.pathname.match(/^\/api\/rooms\/([a-f0-9]{32})(\/join|\/socket|\/turn|\/close)?$/);
      if (!match) return json({error: '地址不存在'}, 404);
      // Only these explicit routes reach a room; the registry cannot be called publicly.
      return env.ROOMS.get(env.ROOMS.idFromName(match[1])).fetch(request);
    } catch { return json({error: '请求无效'}, 400); }
  }
};

export async function latestUpdate(request,env,remote=fetch) {
  let reason='no-complete-release';
  const cache=typeof caches==='undefined'?null:caches.default;
  const key=new Request('https://blocklink.jyang.dev/updates/latest.json');
  const hit=await cache?.match(key);if(hit)return hit;
  try {
    if(env.LOCAL_TEST!=='true') {
      const listing=await remote('https://github.com/marcusyang-meta/blocklink/releases.atom',{headers:{'User-Agent':'Blocklink-updates','Accept':'application/atom+xml'},signal:AbortSignal.timeout(10000)});
      reason=`github-${listing.status}`;
      const atom=listing.ok?await listing.text():'';
      const tags=[...new Set([...atom.matchAll(/<link\b[^>]*href="https:\/\/github\.com\/marcusyang-meta\/blocklink\/releases\/tag\/(v[0-9A-Za-z._-]+)"/g)].map(m=>m[1]))].slice(0,10);
      for(const tag of tags) {
        const result=await remote(`https://github.com/marcusyang-meta/blocklink/releases/download/${tag}/latest.json`,{signal:AbortSignal.timeout(10000)});reason=`asset-${result.status}`;if(!result.ok)continue;
        const feed=await result.json();
        if(typeof feed.version!=='string'||!['windows-x86_64','darwin-aarch64','darwin-x86_64','linux-x86_64'].every(p=>typeof feed.platforms?.[p]?.signature==='string'&&feed.platforms[p].url?.startsWith('https://github.com/marcusyang-meta/blocklink/releases/download/')))continue;
        const response=Response.json(feed,{headers:{'Cache-Control':'public, max-age=300','X-Update-Source':'release'}});await cache?.put(key,response.clone());return response;
      }
    }
  }catch{reason='upstream-error';/* Keep the last deployed feed available during GitHub outages or rate limiting. */}
  const asset=await env.ASSETS.fetch(request);const response=new Response(asset.body,asset);response.headers.set('Cache-Control','public, max-age=300');response.headers.set('X-Update-Source',`fallback-${reason}`);return response;
}

export class Room {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
  sockets() { return this.ctx.getWebSockets().filter(ws => ws.readyState === 1); }
  host() { return this.sockets().find(ws => ws.deserializeAttachment()?.role === 'host'); }
  async info() {
    const room = await this.ctx.storage.get('room');
    if (!room || room.expiresAt <= Date.now()) return null;
    return room;
  }
  async view() {
    const room = await this.info();
    if (!room) return {closed: true};
    const host = this.host()?.deserializeAttachment();
    return {...room.metadata, expiresAt: room.expiresAt, online: !!host && Date.now() - host.lastSeen < 75000,
      members: this.sockets().filter(ws => ws.deserializeAttachment().role === 'guest').map(ws => ({id: ws.deserializeAttachment().id, name: ws.deserializeAttachment().name}))};
  }
  async broadcast() { const data = JSON.stringify({type: 'room', room: await this.view()}); for (const ws of this.sockets()) { try { ws.send(data); } catch {} } }
  async identify(request, room) {
    const hash = await digest(bearer(request));
    if (hash === room.ownerHash) return {id: 'host', role: 'host', name: '房主'};
    const session = await this.ctx.storage.get('session:' + hash);
    return session && session.expiresAt > Date.now() ? {...session, hash} : null;
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/challenge' || url.pathname === '/consume') {
      const input = await body(request);
      return this.ctx.blockConcurrencyWhile(async () => {
        const now = Date.now();
        const pending = (await this.ctx.storage.get('pending') || []).filter(p=>p.until>now);
        if (url.pathname === '/consume') {
          const found = pending.find(p=>p.challenge===input.challenge && !p.used);
          if (!found) return json({error:'验证已过期，请重新开房'},401);
          found.used=true;
          await this.ctx.storage.put('pending',pending);
          return json({ok:true});
        }
        if (pending.length>=128 || pending.filter(p=>p.bucket===input.bucket).length>=8)
          return json({error:'请求频繁，请稍后再试'},429);
        const challenge=secret().slice(0,20);
        pending.push({challenge,bucket:input.bucket,until:now+60000});
        await this.ctx.storage.put('pending',pending);
        if ((await this.ctx.storage.getAlarm() ?? Infinity) > now+60000) await this.ctx.storage.setAlarm(now+60000);
        return json({challenge});
      });
    }
    if (url.pathname === '/registry') {
      // A single registry bounds concurrent rooms even under parallel create requests.
      return this.ctx.blockConcurrencyWhile(async () => {
        const now = Date.now();
        const rooms = (await this.ctx.storage.get('rooms') || []).filter(r => r.expiresAt > now);
        if (request.method === 'DELETE') {const {id} = await body(request); await this.ctx.storage.put('rooms', rooms.filter(r => r.id !== id)); return json({ok: true});}
        if (rooms.length >= limit(this.env.MAX_ROOMS, 20, 1000)) return json({error: '大厅房间数已达上限，请等待旧房间结束'}, 429);
        const input = await body(request);
        const ownerId = input.ownerId;
        if (ownerId && rooms.filter(r=>r.ownerId===ownerId).length>=2) return json({error:'请先关闭一个已有房间'},429);
        const id = secret().slice(0, 32), owner = secret(), invitation = secret();
        const expiresAt = now + limit(this.env.ROOM_TTL_SECONDS, 43200, 86400) * 1000;
        const room = {id, metadata: metadata(input), ownerHash: await digest(owner), inviteHash: await digest(invitation), expiresAt};
        const result = await this.env.ROOMS.get(this.env.ROOMS.idFromName(id)).fetch(new Request('https://room/init', {method: 'POST', body: JSON.stringify(room)}));
        if (!result.ok) return json({error: '创建房间失败'}, 500);
        rooms.push({id, expiresAt, ownerId}); await this.ctx.storage.put('rooms', rooms);
        await this.ctx.storage.setAlarm(Math.min(await this.ctx.storage.getAlarm() ?? Infinity,...rooms.map(r => r.expiresAt)));
        return json({id, owner, invitation, expiresAt}, 201);
      });
    }
    if (url.pathname === '/init') {
      if (await this.ctx.storage.get('room')) return json({error: '房间已存在'}, 409);
      const room = await body(request);
      await this.ctx.storage.put('room', room); await this.ctx.storage.setAlarm(room.expiresAt);
      return json({ok: true});
    }
    const room = await this.info();
    if (!room) return json({error: '房间已关闭或邀请已过期'}, 410);
    if (url.pathname.endsWith('/join') && request.method === 'POST') {
      const input = await body(request);
      if (typeof input.invitation !== 'string' || await digest(input.invitation) !== room.inviteHash) return json({error: '邀请无效'}, 403);
      if (!this.host()) return json({error: '房主已离线'}, 409);
      const sessions = await this.ctx.storage.list({prefix: 'session:'});
      for (const [key, value] of sessions) if (value.expiresAt < Date.now()) { await this.ctx.storage.delete(key); sessions.delete(key); }
      if (sessions.size >= limit(this.env.MAX_MEMBERS, 8, 32) * 2) return json({error: '房间已满，请稍后重试'}, 429);
      const token = secret(), id = secret().slice(0, 16);
      await this.ctx.storage.put('session:' + await digest(token), {id, role: 'guest', name: label(input.name, 32) || '朋友', expiresAt: Math.min(room.expiresAt, Date.now() + 15 * 60000)});
      return json({token, id, room: await this.view()});
    }
    const identity = await this.identify(request, room);
    if (!identity) return json({error: '房间凭据无效或已过期'}, 401);
    if (url.pathname.endsWith('/close') && request.method === 'POST') {
      if (identity.role !== 'host') return json({error: '只有房主可以关闭房间'}, 403);
      for (const ws of this.sockets()) { ws.send(JSON.stringify({type: 'closed'})); ws.close(1000, 'room closed'); }
      const credentials = await this.ctx.storage.list({prefix: 'turn:'});
      if (this.env.TURN_KEY_ID && this.env.TURN_KEY_API_TOKEN) {
        const usernames = new Set([...credentials.values()].flatMap(c => c.value.iceServers).map(s => s.username).filter(Boolean));
        this.ctx.waitUntil(Promise.allSettled([...usernames].map(username => fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(this.env.TURN_KEY_ID)}/credentials/${encodeURIComponent(username)}/revoke`, {
          method: 'POST', headers: {Authorization: 'Bearer ' + this.env.TURN_KEY_API_TOKEN}, signal: AbortSignal.timeout(10000)
        }))));
      }
      await this.ctx.storage.deleteAll();
      await this.env.ROOMS.get(this.env.ROOMS.idFromName('registry')).fetch(new Request('https://room/registry', {method: 'DELETE', body: JSON.stringify({id: room.id})}));
      return json({ok: true});
    }
    if (url.pathname.endsWith('/turn') && request.method === 'POST') {
      if (!this.sockets().some(ws => ws.deserializeAttachment().id === identity.id) || !this.host()) return json({error: '请先连接房间'}, 409);
      if (!this.env.TURN_KEY_ID || !this.env.TURN_KEY_API_TOKEN) {
        if (this.env.LOCAL_TEST === 'true') return json({iceServers: [], localTest: true});
        return json({error: '大厅尚未配置 Cloudflare TURN'}, 503);
      }
      const cacheKey = 'turn:' + identity.id, cached = await this.ctx.storage.get(cacheKey);
      if (cached && cached.refreshAt > Date.now()) return json(cached.value);
      const reserved = await this.ctx.storage.transaction(async txn => {
        const count = await txn.get('issuedCredentials') || 0;
        if (count >= 64) return false;
        await txn.put('issuedCredentials', count + 1); return true;
      });
      if (!reserved) return json({error: '此房间的连接凭据已达上限，请由房主重新开房'}, 429);
      const ttl = Math.max(60, Math.ceil((room.expiresAt - Date.now()) / 1000));
      const response = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(this.env.TURN_KEY_ID)}/credentials/generate-ice-servers`, {
        method: 'POST', headers: {'Authorization': 'Bearer ' + this.env.TURN_KEY_API_TOKEN, 'Content-Type': 'application/json'}, body: JSON.stringify({ttl}), signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) return json({error: 'Cloudflare TURN 凭据签发失败'}, 502);
      const {iceServers} = await response.json(); const value = {iceServers};
      if (!Array.isArray(value.iceServers)) return json({error: 'TURN 返回格式无效'}, 502);
      await this.ctx.storage.put(cacheKey, {value, refreshAt: Date.now() + 5 * 60000});
      return json(value);
    }
    if (url.pathname.endsWith('/socket') && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      if (identity.role === 'guest' && !this.host()) return json({error: '房主已离线'}, 409);
      const old = this.sockets().find(ws => ws.deserializeAttachment().id === identity.id);
      if (!old && identity.role === 'guest' && this.sockets().length > limit(this.env.MAX_MEMBERS, 8, 32)) return json({error: '房间已满'}, 429);
      if (old) old.close(1000, 'reconnected');
      const pair = new WebSocketPair(), client = pair[0], server = pair[1];
      server.serializeAttachment({...identity, lastSeen: Date.now(), window: Date.now(), count: 0});
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify({type: 'welcome', id: identity.id, room: await this.view()}));
      await this.broadcast(); await this.ctx.storage.setAlarm(Math.min(Date.now() + 60000, room.expiresAt));
      return new Response(null, {status: 101, webSocket: client});
    }
    if (request.method === 'GET') return json(await this.view());
    return json({error: '不支持的操作'}, 405);
  }
  async webSocketMessage(ws, message) {
    if (typeof message !== 'string' || encoder.encode(message).length > 65536) { ws.close(1009, 'message too large'); return; }
    const member = ws.deserializeAttachment();
    if (Date.now() - member.window > 10000) { member.window = Date.now(); member.count = 0; }
    if (++member.count > 150) { ws.close(1008, 'rate limit'); return; }
    member.lastSeen = Date.now(); ws.serializeAttachment(member);
    const room = await this.info();
    if (!room) { ws.close(1000, 'room expired'); return; }
    let data; try { data = JSON.parse(message); } catch { ws.close(1008, 'invalid JSON'); return; }
    if (data.type === 'ping') { ws.send(JSON.stringify({type: 'pong'})); return; }
    if (member.role === 'host' && data.type === 'update') {
      room.metadata = metadata(data); await this.ctx.storage.put('room', room); await this.broadcast(); return;
    }
    if (member.role === 'host' && data.type === 'kick') {
      const target = this.sockets().find(s => s.deserializeAttachment().id === data.to && s !== ws);
      if (target) { await this.ctx.storage.delete('session:' + target.deserializeAttachment().hash); target.close(1008, 'removed by host'); }
      return;
    }
    if (data.type !== 'signal' || !['offer', 'answer', 'ice'].includes(data.kind) || typeof data.payload !== 'object') return;
    const to = member.role === 'host' ? data.to : 'host';
    const target = this.sockets().find(s => s.deserializeAttachment().id === to && s !== ws);
    if (target) target.send(JSON.stringify({type: 'signal', from: member.id, kind: data.kind, payload: data.payload}));
  }
  async webSocketClose(ws, code, reason) {
    const identity = ws.deserializeAttachment();
    if (identity?.hash && !this.sockets().some(other => other !== ws && other.deserializeAttachment().id === identity.id)) await this.ctx.storage.delete('session:' + identity.hash);
    try { ws.close(code === 1006 ? 1001 : code, reason); } catch {}
    if (identity?.role === 'host' && !this.host()) for (const peer of this.sockets()) { peer.send(JSON.stringify({type: 'host-offline'})); peer.close(1001, 'host offline'); }
    await this.broadcast();
  }
  async webSocketError(ws) { await this.webSocketClose(ws, 1011, 'connection error'); }
  async alarm() {
    const room = await this.ctx.storage.get('room');
    if (!room) {
      const rooms = (await this.ctx.storage.get('rooms') || []).filter(r => r.expiresAt > Date.now());
      await this.ctx.storage.put('rooms', rooms);
      const pending = (await this.ctx.storage.get('pending') || []).filter(p=>p.until>Date.now());
      await this.ctx.storage.put('pending',pending);
      if (rooms.length || pending.length) await this.ctx.storage.setAlarm(Math.min(...rooms.map(r => r.expiresAt),...pending.map(p=>p.until)));
      return;
    }
    if (room.expiresAt <= Date.now()) { for (const ws of this.sockets()) ws.close(1000, 'room expired'); await this.ctx.storage.deleteAll(); return; }
    for (const ws of this.sockets()) if (Date.now() - ws.deserializeAttachment().lastSeen > 75000) ws.close(1001, 'heartbeat expired');
    await this.ctx.storage.setAlarm(this.sockets().length ? Math.min(Date.now() + 60000, room.expiresAt) : room.expiresAt);
  }
}

function islandPage(request,invite=false){
 const url=new URL(request.url);
 const preferred=(request.headers.get('Accept-Language')||'').split(',').map(item=>{
  const [locale,weight]=item.trim().toLowerCase().split(';');
  return {lang:locale.split('-')[0], q:weight===undefined?1:Number(weight.trim().replace(/^q=/,''))};
 }).filter(item=>['en','zh'].includes(item.lang)&&item.q>0&&item.q<=1).sort((a,b)=>b.q-a.q)[0];
 const en=!invite&&(url.pathname.startsWith('/en')||(url.searchParams.get('lang')!=='zh'&&preferred?.lang==='en'));
 const t=(a,b)=>en?b:a;
 const preview=t('/assets/launcher-zh-CN.webp','/assets/launcher-en.webp');
 const git='https://github.com/marcusyang-meta/blocklink',release=git+'/releases/download/v0.1.3-preview.1/Blocklink-';
 const logo='<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="#15554c" d="M1 9 15 16V31L1 24Z"/><path fill="#112f38" d="m17 16 14-7v15l-14 7z"/><path fill="#17806a" d="m2 7 14-7 14 7-14 7z"/><path fill="#ffcf60" d="m11 7 5-2.5 5 2.5-5 2.5z"/></svg>';
 const arrow='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M12 2v13M6 10l6 6 6-6M3 16v5h18v-5"/></svg>';
 const html=`<!doctype html><html lang="${t('zh-CN','en')}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${invite?'加入朋友的世界':t('Blocklink · Minecraft Java 版启动器','Blocklink · Minecraft Java Edition launcher')}</title><style>*{box-sizing:border-box}body{margin:0;background:#102d33;color:#f6f8eb;font:16px/1.65 system-ui,"Microsoft YaHei",sans-serif}a,button{color:inherit;text-decoration:none;font:inherit;cursor:pointer}button{background:none;border:none;padding:0}a:hover,button:hover{text-decoration:underline;text-underline-offset:5px}a:focus-visible,button:focus-visible{outline:3px solid #ff9747;outline-offset:6px}h1,h2,h3,p{margin:0}header{color:#112f38;position:relative;isolation:isolate;min-height:clamp(620px,52vw,900px);display:flex;flex-direction:column}canvas,.veil{position:absolute;inset:0;width:100%;height:100%;z-index:-2;image-rendering:pixelated}.veil{z-index:-1;background:linear-gradient(90deg,#deeffaaf,transparent 67%),radial-gradient(ellipse 56% 63% at 20% 46%,#e1f5fc 5%,#d7effad9 43%,transparent 80%),linear-gradient(transparent 86%,#102d33)}.wrap,nav,footer{width:min(86%,1260px);margin:auto}nav,footer,.row,.brand{display:flex;align-items:center;gap:26px}nav{padding:27px 0;font-weight:650;margin:0 auto;font-size:15px}.brand{margin-right:auto;gap:9px;font:900 26px/1 Arial,sans-serif;letter-spacing:-1.3px}.brand svg{width:34px;height:34px}.hero{padding:52px 0 115px}.eyebrow{font-size:12px;letter-spacing:2px;text-transform:uppercase;font-weight:800;display:flex;align-items:center;gap:10px}.eyebrow:before{content:'';width:10px;height:10px;background:#f98436;box-shadow:3px 3px #fbb967}h1{font-size:clamp(52px,5.75vw,92px);line-height:1.11;letter-spacing:-.065em;font-weight:900;margin:21px 0}h1 span{color:#10645d}.hero p{font-size:clamp(16px,1.28vw,21px);max-width:27em;font-weight:500}.row{flex-wrap:wrap;gap:18px;margin:28px 0 14px;font-weight:700}.cta{display:inline-flex;align-items:center;gap:14px;justify-content:center;border-radius:9px;padding:15px 24px;background:#123a3c;color:white;font-weight:750;box-shadow:0 5px 0 #081f29;transition:transform .18s}.cta:hover{transform:translateY(-3px);text-decoration:none;background:#17524f}.cta svg{width:20px;height:20px}.light{background:#ffce62;color:#122e33;box-shadow:0 5px #bd7929}.light:hover{background:#ffdb8c}.hero small{font-weight:600}.active{background:#ffffff63;padding:6px 15px;border-radius:30px}section{padding:78px 0}h2{font-size:clamp(29px,3.8vw,56px);letter-spacing:-.045em;line-height:1.2;margin-bottom:24px}.columns{display:grid;grid-template-columns:38% 56%;gap:6%;align-items:center}article{border-top:1px solid #ffffff30;padding:20px 0}h3{font-size:20px;margin-bottom:6px}article p,section p,footer{color:#bed3ce}img{display:block;width:100%;border-radius:13px;border:6px solid #46706a;box-shadow:0 22px 42px #001a2344}#download{border-top:1px solid #ffffff32}#download a:not(.cta),footer a{color:#ffda88}footer{padding:30px 0;border-top:1px solid #ffffff32;font-size:14px;flex-wrap:wrap}footer span{margin-right:auto}.invite{min-height:100svh}.invite h1{font-size:clamp(42px,5vw,78px)}#status{font-size:15px;min-height:52px;max-width:28em;margin-top:13px;font-weight:650}#save{font-size:14px;text-decoration:underline}.invite .hero{padding-bottom:60px}
@media(max-width:980px){.wrap,nav,footer{width:90%}.hero p{max-width:48%}.columns{grid-template-columns:1fr;gap:22px}section{padding:50px 0}.veil{background:radial-gradient(ellipse 68% 68% at 14% 46%,#e1f5fc 5%,#d7effae8 49%,transparent 85%),linear-gradient(transparent 80%,#102d33)}nav{gap:15px}}
@media(max-width:760px){header,.invite{min-height:0;background:#bfe4f5}canvas{inset:auto 0 0;height:clamp(370px,95vw,560px)}.veil{inset:auto 0 0;height:clamp(370px,95vw,560px);background:linear-gradient(#bfe4f5,transparent 31%,transparent 90%,#102d33)}nav{padding:20px 0;font-size:14px}.brand{font-size:22px}.brand svg{width:28px}.hide{display:none}.hero,.invite .hero{padding:28px 0 clamp(280px,73vw,420px)}h1,.invite h1{font-size:clamp(42px,11vw,60px);margin:16px 0}.hero p,#status{max-width:100%}.hero .row{gap:16px;margin-top:22px;font-size:15px}.cta{padding:13px 16px}.eyebrow{font-size:10px}footer{gap:16px}footer span{width:100%}.active{padding:5px 10px}.hero small{font-size:12px}#status{min-height:0}.row{gap:15px}}</style><body><header class="${invite?'invite':''}"><canvas aria-hidden="true"></canvas><div class="veil"></div><nav><a class="brand" href="${t('/?lang=zh','/en/')}">${logo}Blocklink</a>${invite?'<a href="/#download">下载启动器 ↓</a>':`<a class="hide" href="#preview">${t('启动器','Launcher')}</a><a class="hide" href="#friends">${t('一起玩','Multiplayer')}</a><a href="#download">${t('下载','Download')}</a><a id="lang" class="active" href="${t('/en/','/?lang=zh')}">${t('EN','中文')}</a>`}</nav>
 <div class="hero wrap"><div class="eyebrow">${invite?'Blocklink · 多人联机':t('Minecraft Java 版启动器','Minecraft Java Edition launcher')}</div>
 ${invite?`<h1>朋友邀请你<br><span>一起玩。</span></h1><p>打开启动器查看房间和模组，确认后再加入。</p><div class="row"><button id="launch" class="cta">打开 Blocklink ↗</button><button id="copy">复制邀请链接</button></div><button id="save">下载邀请文件</button><p id="status" role="status">请只打开来自可信朋友的邀请。</p>`:`
 <h1>${t('你的世界，<br><span>一起开玩。</span>','Your world.<br><span>Better together.</span>')}</h1><p>${t('装整合包、导入旧存档，或邀请朋友一起建造。<br>Blocklink 会自动准备游戏和 Java。','Install a modpack, bring a favorite save or invite friends. Blocklink sets up the game and Java for you.')}</p>
 <div class="row"><a id="primary" class="cta" href="/downloads/Blocklink.exe">${arrow}<span id="label">${t('下载 Windows 版','Get for Windows')}</span></a><a href="#preview">${t('看看界面','See the launcher')} ↓</a></div><small>${t('开发预览版','Preview build')} · <a href="#download">Windows / macOS / Linux</a></small>`}
 </div></header>${invite?'':`<main class="wrap"><section id="preview" class="columns"><div id="play"><h2>${t('打开就能找到<br>上次玩的世界。','Pick up where<br>you left off.')}</h2>
 ${[[t('换个玩法','Try a modpack'),t('浏览 Modrinth 整合包，或导入朋友发来的 .mrpack 文件。','Explore Modrinth packs or import a friend’s .mrpack file.')],[t('带上旧存档','Bring your saves'),t('在「世界与存档」里选择原来的世界文件夹，导入一份独立副本。','Import a copy of an existing world from Worlds & saves.')],[t('邀请朋友','Invite friends'),t('在自己的电脑上开服，把房间链接发给朋友。游玩时房主需要保持在线。','Host a server on your computer and send the room link to friends. Stay online while they play.')]].map(([a,b],i)=>`<article ${i===2?'id="friends"':''}><h3>${a}</h3><p>${b}</p></article>`).join('')}</div><a href="${preview}"><img loading="lazy" style="height:auto" width="1280" height="800" src="${preview}" alt="${t('Blocklink 中文游戏库（示例存档）','Blocklink game library in English with sample worlds')}"></a></section>
 <section id="download"><h2>${t('下载 Blocklink','Get Blocklink')}</h2><p>${t('Windows 10 / 11 需要 WebView2。预览版未签名，macOS 尚未公证。微软登录仍在审核中。','Windows 10 / 11 requires WebView2. Previews are unsigned and not notarized. Microsoft sign-in is pending review.')}</p>
 <div class="row"><a class="cta light" href="/downloads/Blocklink.exe">${arrow} Windows x64</a><a href="${release}macOS-Apple-Silicon.zip">macOS · Apple Silicon ↓</a><a href="${release}macOS-Intel.zip">macOS · Intel ↓</a><a href="${release}Linux-x64.zip">Linux · x64 ↓</a></div>
 <div class="row"><a href="/downloads/Blocklink-Windows.zip">${t('Windows 完整压缩包','Windows ZIP')}</a><a href="/downloads/SHA256SUMS.txt">${t('文件校验值','Checksums')}</a><a href="${git}/releases">${t('所有版本','All releases')} ↗</a></div></section></main><footer id="help"><span>${t('独立启动器，与 Mojang 和微软无隶属关系。','Independent launcher. Not affiliated with Mojang or Microsoft.')}</span><a href="${git}/blob/main/docs/GETTING-STARTED${t('.zh-CN','')}.md">${t('使用指南','Guide')}</a><a href="${t('/privacy','/en/privacy')}">${t('隐私','Privacy')}</a><a href="${git}/issues/new/choose">${t('反馈','Feedback')}</a><a href="${git}">GitHub ↗</a></footer>`}
 <script>(function actions(){
 const id=k=>document.getElementById(k),loc=location;
 if(!id('launch')){
 const language=id('lang');language.onclick=()=>{language.hash=loc.hash};
 const primary=id('primary'),os=navigator.platform||'';
 if(/Mac|Linux/.test(os)||/Android|iPhone|iPad/.test(navigator.userAgent)){primary.href='#download';id('label').textContent=document.documentElement.lang==='en'?'Choose download':'选择下载版本'}
 return
 }
 const note=t=>id('status').textContent=t;
 function valid(){if(loc.protocol==='https:'&&/^#[a-f0-9]{64}$/i.test(loc.hash))return true;note('链接不完整，请让房主重新发送完整邀请。');return false}
 const link=()=>loc.origin+loc.pathname+loc.hash;
 id('launch').onclick=()=>{if(!valid())return;note('没有打开？复制邀请链接，在启动器的「加入朋友」中粘贴。');loc.assign('blocklink://'+loc.host+loc.pathname+loc.hash)};
 id('copy').onclick=async()=>{if(!valid())return;try{await navigator.clipboard.writeText(link());note('已复制。打开 Blocklink，在「加入朋友」中粘贴。')}catch{note('请复制地址栏里的完整邀请链接。')}};
 id('save').onclick=()=>{if(!valid())return;const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([link()],{type:'application/x-blocklink-invitation'}));a.download='Minecraft.blocklink';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);note('在启动器的「加入朋友」里选择「打开邀请文件」。')};
})();(function landscape(){
 const c=document.querySelector('canvas'),g=c.getContext('2d');
 function draw(){
 const w=c.width=Math.max(320,Math.round(300*c.clientWidth/c.clientHeight)),h=c.height=300;
 let seed=617,R=()=>((seed=seed*16807%2147483647)/2147483647);
 const box=(x,y,a,b,color)=>{g.fillStyle=color;g.fillRect(Math.floor(x),Math.floor(y),Math.ceil(a),Math.ceil(b))};
 const grad=(a,b,colors)=>{let f=g.createLinearGradient(0,a,0,b);colors.forEach((v,i)=>f.addColorStop(i/(colors.length-1),v));return f};
 const mobile=w<390, X=Math.floor(w*(mobile?.68:.76)),Y=mobile?222:189;
 box(0,0,w,h,grad(0,220,['#82c6ed','#bddff3','#ffedc3']));
 function cloud(x,y,s){
 for(let [a,b,u,v] of [[-31,0,69,3],[-22,-3,49,5],[-14,-7,26,7],[-9,-10,13,5],[10,-5,9,5],[42,1,7,2]])box(x+a*s,y+b*s,u*s,v*s,'#fffbe8');
 }
 let sun=X-52;
 for(let j=-26;j<=26;j++){let a=Math.sqrt(690-j*j);box(sun-a,Y-86+j,2*a,1,'#fff9cd')}
 cloud(X+12,Y-95,1.1);cloud(X-106,Y-69,1.2);cloud(w-18,53,.85);cloud(28,62,.95);
 for(let k=0;k<5;k++){let x=X-95+R()*56,y=Y-129+R()*31;for(let i=-3;i<=3;i++)box(x+i,y-Math.abs(i)*.58,1,1,'#426779')}
 function pine(x,y,s,a,b,t){
 box(x-s,y-s*39,2*s,s*40,t);
 for(let j=0;j<5;j++){
  let top=y-(46-j*6)*s;
  for(let i=0;i<8;i++){
   let r=(1+i*(.55+j*.21))*s;
   box(x-r,top+2*i*s,r*2,s*2,i>5?b:a);
   box(x,top+2*i*s,r,2*s,b);
   if(i%2===0)box(x-r-s,top+2*i*s,s*2,s,a);
  }
 }
 }
 for(let k=0;k<3;k++){
 let col=['#99bdd0','#6b9cb5','#417e91'][k],z=0;
 for(let x=0;x<w;x++){
 z=z*.93+R()*2-1;
 let t=x+k*128-X,peak=Math.abs(Math.sin(t*.016))**.75;
 let y=Y+12+k*14-peak*(66-k*12)+13*Math.sin(t*.039)+z;
 box(x,y,1,295-y,col);
 if(k===0&&y<Y-48+Math.sin(x*.27)*4)box(x,y,1,(Y-47-y)*.68+R()*4,'#e7f1eb');
 if(k>0&&x%3===0)pine(x,y+4,.08+R()*.26,col,col,col)
 }}
 let lake=Y+17;box(0,lake,w,h-lake,grad(lake,h,['#89c6ca','#4188a4','#224e69']));
 for(let i=0;i<w*2;i++){let y=lake+R()*92;box(R()*w,y,2+R()*12,1,R()>.45?'#fff6cf54':'#11446439');box(sun+(R()-.5)*(y-lake+14),y,1+R()*8,1,'#ffebb983')}
 for(let x=w;x>0;x-=3){let y=Y+38+Math.sin(x*.045)*11;if(x>X-34||x<X-159){box(x,y,4,88,'#215665');pine(x,y+3,.35+R()*.93,'#286268','#194b58','#344559')}}
 for(let x=X-70;x<w;x+=5){
 let off=x-X,top=Y+Math.max(0,Math.ceil((-off-39)/7))*4+(off>60?Math.floor((off-60)/13)*2:0);
 box(x,top,5,130,'#193548');
 for(let j=0;j<17;j++)box(x,top+j*7,5,7,['#284758','#345361','#1d394e','#253d54'][Math.floor(R()*4)]);
 box(x,top,5,7+R()*4,'#548346');box(x,top-2,5,4,'#96b94c');box(x,top-3,5,2,'#e3db73');
 if(off<-31||off>30)box(x+R()*4,top-4-R()*3,1,4,'#c6dc66');
 }
 for(let i=0;i<18;i++){let x=X-58+i;box(x,Y+9,1,105,['#7fdaed','#388eb5','#50bad5','#cdf9ee'][i%4]);for(let j=0;j<4;j++)box(x,Y+10+R()*90,1,3+R()*8,'#defdfc80')}
 for(let j=0;j<3;j++)box(X-58+j*4,Y+7-j*3,10,4,'#c9f5f1');
 for(let i=0;i<8;i++)pine(X+40+i*11,Y-3,.9+R()*1.27,'#266355','#16474a','#553e34');
 pine(X-36,Y-4,1.2,'#3d8060','#1e5650','#513932');
 pine(X+33,Y-4,1.7,'#307660','#174953','#563935');
 const b=(x,y,a,h,col)=>box(X+x,Y+y,a,h,col);
 b(-26,-31,56,27,'#623b34');b(-24,-31,30,26,'#b66239');
 for(let i=0;i<7;i++){b(-24,-7-i*4,30,1,'#87442e');b(7,-7-i*4,21,1,'#472c30')}
 for(let x of [-26,4,28])b(x,-32,3,29,'#4c3030');
 b(15,-54,7,22,'#7d4840');b(14,-54,9,3,'#53343a');
 for(let i=0;i<4;i++)b(17+i*3,-60-i*6,5+i,4+i,'#fff9e69c');
 for(let i=0;i<=13;i++){
 let dx=i*2;b(-10-dx,-58+i*2,dx*2+1,3,'#98503a');b(-10+dx,-58+i*2,24,3,i%2?'#903d32':'#b14e32');b(-11-dx,-59+i*2,5,3,'#ffbb61');b(-10+dx,-59+i*2,5,3,'#f48441');b(-10-dx,-56+i*2,3,2,'#533039')
 }
 b(13,-31,29,3,'#502a32');b(-39,-31,8,3,'#502a32');b(-15,-21,9,17,'#4a2b29');b(-13,-19,5,15,'#894634');b(-10,-12,1,2,'#ffda79');
 for(let [x,y] of [[-14,-41],[-24,-20],[-4,-20],[14,-21]]){b(x-1,y-1,9,11,'#4a2b2f');b(x,y,7,8,'#ffba44');b(x,y,7,3,'#fff393');b(x+3,y,1,9,'#954533');b(x,y+4,7,1,'#994a32')}
 for(let i=0;i<3;i++)b(-17-i,-5+i*2,13+2*i,2,'#d68947');
 for(let i=0;i<45;i++){let x=R()*100-39;if(Math.abs(x+10)>10)b(x,-5-R()*4,2,2,R()>.5?'#fff19c':'#ff8859')}
 for(let i=0;i<24;i++){let x=R()*w;pine(x,329,Math.max(.2,Math.min(1.7,(Math.abs(x-w*.52)/w)*3.6))*R()+.25,'#133d42','#103139','#102936')}
 pine(w-7,307,3.25,'#133e40','#0f3439','#102c34');pine(4,313,2.4,'#17414b','#12333f','#132439');
 }
 draw();let timer;window.addEventListener('resize',()=>{clearTimeout(timer);timer=setTimeout(draw,90)})
})();</script></body></html>`;
 return new Response(request.method==='HEAD'?null:html,{headers:{'Vary':'Accept-Language','Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"}})
}

const managedUuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
export const mobileTools=new Set(['world-list','world-backups','world-backup','server-mods','verify']);
export function mobileRows(c){
 const r=c.result;
 if(!r||c.status!=='done')return;
 const text=v=>typeof v==='string'?v.slice(0,96):'';
 if(c.action==='world-list'&&Array.isArray(r.worlds))return r.worlds.slice(0,50).map(w=>({title:text(w.name),detail:[text(w.minecraft),w.active?'当前世界':''].filter(Boolean).join(' · ')}));
 if(c.action==='world-backups'&&Array.isArray(r.items))return r.items.slice(0,50).map(b=>({title:text(b.name),time:Number(b.createdAt)*1000}));
 if(c.action==='server-mods'&&Array.isArray(r))return r.slice(0,50).map(m=>({title:text(m.modId),detail:text(m.version)}));
}
export function mobilePayload(input){
 if(!input||Array.isArray(input)||typeof input!=='object')return null;
 const keys=Object.keys(input);
 if(mobileTools.has(input.op)&&managedUuid(input.id)&&keys.length===2)return {op:input.op,id:input.id};
 if(input.op==='create'){
  const options=keys.includes('loader')||keys.includes('memory');
  if(options&&(input.edition!=='java'||!['vanilla','fabric','forge','neoforge','quilt'].includes(input.loader)||
    !Number.isInteger(input.memory)||input.memory<512||input.memory>131072))return null;
  if(keys.some(k=>!['op','edition','name','port','version','eula','loader','memory'].includes(k))||
   !['java','bedrock'].includes(input.edition)||typeof input.name!=='string'||!input.name.trim()||
   input.name.length>40||!Number.isInteger(input.port)||input.port<1024||input.port>65534||input.eula!==true||
   (input.edition==='java'&&(typeof input.version!=='string'||!/^\d{1,5}(\.\d{1,5}){1,3}$/.test(input.version))))return null;
  return {op:'create',edition:input.edition,name:input.name.trim(),port:input.port,eula:true,...(input.edition==='java'?{version:input.version}:{}),...(options?{loader:input.loader,memory:input.memory}:{})};
 }
 if(!['start','stop'].includes(input.op)||keys.some(k=>!['op','id','eula'].includes(k))||
  typeof input.id!=='string'||!(/^bds-[a-f0-9]{32}$/.test(input.id)||managedUuid(input.id)))return null;
 return {op:input.op,id:input.id,eula:input.eula===true};
}
// Call only after authenticating the owner. The preview harness uses an isolated
// in-memory host and its own session. Production always validates Access above.
export async function serveOwnerHosting(request,host,config){
 const url=new URL(request.url), path='/api/hosts/'+config.hostId;
 const forward=(suffix,method,payload)=>host.fetch(new Request('https://host'+path+suffix,{
  method,headers:{Authorization:'Bearer '+config.token,'Content-Type':'application/json'},
  ...(payload?{body:JSON.stringify(payload)}:{})
 }));
 if(url.pathname==='/api/mobile-host/status'&&request.method==='GET'){
  const response=await forward('','GET');
  if(!response.ok)return json({error:'Host not available'},response.status===410?410:502);
  const state=await response.json(), snap=state.snapshot||{};
  const hosting=snap.hosting&&Array.isArray(snap.hosting.servers)?{
   bedrock:snap.hosting.bedrock===true,...(snap.hosting.javaOptions===1?{javaOptions:true}:{}),
   servers:snap.hosting.servers.slice(0,42).map(v=>{
    const i=v.edition==='java'&&snap.instances?.find(x=>x.instance?.instanceId===v.id)?.instance;
    return {id:v.id,name:v.name,edition:v.edition,port:v.port,running:v.running===true,readiness:v.readiness||'unverified',
     ...(i?{minecraft:i.minecraft,loader:i.loader?.kind,memory:i.runtime?.memoryMiB,tools:true}:{})};
   })
  }:null;
  return json({online:state.online===true,hostName:state.name,hosting,...(config.scope?{scope:config.scope}:{}),
   commands:(state.commands||[]).filter(c=>c.action==='hosting-control'||(c.mobile===true&&mobileTools.has(c.action))).slice(-30).map(c=>({
    id:c.id,op:c.mobileOp||c.action,createdAt:c.createdAt,instanceId:c.instanceId,rows:mobileRows(c),status:c.status,error:c.error||null,jobId:c.result?.jobId||null,
    job:(snap.jobs||[]).filter(j=>j.id===c.result?.jobId).map(({id,status,message})=>({id,status,message}))[0]||null
   }))});
 }
 if(url.pathname==='/api/mobile-host/commands'&&request.method==='POST'){
  if(request.headers.get('Origin')!==url.origin||request.headers.get('X-Blocklink-Mobile')!=='1'||
   !request.headers.get('Content-Type')?.startsWith('application/json'))return json({error:'Origin denied'},403);
  let input;try{input=await body(request);}catch{return json({error:'Invalid request'},400)}
  const payload=mobilePayload(input?.payload);
  if(!payload||!managedUuid(input?.id)||
   Object.keys(input).some(k=>!['id','payload'].includes(k)))return json({error:'Unsupported command'},400);
  const response=await forward('','GET');if(!response.ok)return json({error:'Host not available'},502);
  const state=await response.json();
  if(state.online!==true||!state.snapshot?.hosting)return json({error:'Host offline or update required'},409);
  if(payload.loader&&state.snapshot.hosting.javaOptions!==1)return json({error:'Host update required'},409);
  const tool=mobileTools.has(payload.op);
  if(tool){
   const row=state.snapshot.hosting.servers.find(s=>s.id===payload.id&&s.edition==='java');
   if(!row)return json({error:'Unknown Java server'},400);
  }
  const result=await forward('/commands','POST',{id:input.id,action:tool?payload.op:'hosting-control',payload:tool?{id:payload.id}:payload,mobile:true});
  if(!result.ok)return json({error:'Command not accepted'},result.status);
  const cmd=await result.json();return json({id:cmd.id,status:cmd.status},result.status);
 }
 return json({error:'Unsupported route'},405);
}

// Management identities are separate from multiplayer invitations.
const managedActions = new Set(['hosting-control','create','install','launch','stop','console','logs','configure','publish',
  'mod-add','mod-remove','mod-toggle','world-list','world-backups','world-backup','world-backup-restore',
  'world-activate','verify','server-files','server-file-read','server-file-write','server-mods']);
export class ManagedHost {
  constructor(ctx,env) {this.ctx=ctx;this.env=env;}
  async fetch(request) {
    return this.ctx.blockConcurrencyWhile(async()=>{
      try{return await this.handle(request);}catch{return json({error:'Invalid managed-host request'},400);}
    });
  }
  async alarm(){
    const session=await this.ctx.storage.get('session');
    if(session && session.until<=Date.now())await this.ctx.storage.delete('session');
    else if(session)await this.ctx.storage.setAlarm(session.until);
  }
  async handle(request) {
    let path=new URL(request.url).pathname;
    if(path==='/_list')return json(await this.ctx.storage.get('hosts')||[]);
    if(path==='/_register'){
      const input=await body(request);
      const hosts=await this.ctx.storage.get('hosts')||[];
      const known=hosts.some(h=>h.id===input.id);
      if(!known && hosts.length>=16)return json({},429);
      const result=await internal(accountObject(this.env,input.id),'bind',input);
      if(!result.ok)return result;
      if(!known)await this.ctx.storage.put('hosts',[...hosts,{id:input.id,name:input.name}]);
      return json({id:input.id},known?200:201);
    }
    if(path==='/_bind'){
      const input=await body(request);
      const host=await this.ctx.storage.get('host');
      const ownerHash=await digest(input.ownerToken),agentHash=await digest(input.agentToken);
      if(host && (host.revoked || host.ownerHash!==ownerHash || host.agentHash!==agentHash ||
          (host.player && host.player!==input.player)))return json({},403);
      await this.ctx.storage.put('host',{...(host||{id:input.id,name:input.name,ownerHash,agentHash,lastSeen:0,revoked:false}),player:input.player});
      return json({ok:true});
    }
    if(path.startsWith('/_')&&!path.startsWith('/_account/'))return sessionAction(this.ctx.storage,path,await body(request));
    const delegated=path.match(/^\/_account\/([a-f0-9]{64})(\/api\/hosts\/[a-f0-9]{32}(?:\/commands)?)$/);
    if(delegated)path=delegated[2];
    let host=await this.ctx.storage.get('host');
    if(path==='/init'&&request.method==='POST') {
      const input=await body(request),ownerHash=await digest(input.ownerToken),agentHash=await digest(input.agentToken);
      if(host)return host.ownerHash===ownerHash&&host.agentHash===agentHash&&!host.revoked?json({id:host.id}):json({error:'Host identity already exists'},409);
      host={id:input.id,name:label(input.name)||'Linux server',ownerHash,agentHash,lastSeen:0,revoked:false};
      await this.ctx.storage.put('host',host);return json({id:host.id},201);
    }
    if(!host)return json({error:'Host not found'},404);
    const hash=await digest(bearer(request)),owner=delegated?delegated[1]===host.player:hash===host.ownerHash,agent=!delegated&&hash===host.agentHash;
    if(!owner&&!agent)return json({error:'Unauthorized'},401);
    if(host.revoked)return json({error:'Host access revoked'},410);
    const suffix=path.slice(path.lastIndexOf('/'));
    if(suffix==='/poll') {
      if(!agent)return json({error:'Agent credential required'},403);
      if(request.method!=='POST')return json({error:'Method not allowed'},405);
      const input=await body(request),commands=await this.ctx.storage.get('commands')||[];
      if(input.completion) {
        const c=commands.find(c=>c.id===input.completion.id);
        if(!c||c.status!=='dispatched') {
          if(!c||!['done','error'].includes(c.status))return json({error:'Unknown dispatched command'},409);
        }else{
          c.status=input.completion.ok===true?'done':'error';c.result=input.completion.value??null;
          c.error=typeof input.completion.error==='string'?input.completion.error.slice(0,4096):null;c.finishedAt=Date.now();
        }
      }
      host.lastSeen=Date.now();host.snapshot=input.snapshot??host.snapshot??null;
      for(const c of commands)if(c.status==='queued'&&c.createdAt<Date.now()-86400000){c.status='error';c.error='Command expired before delivery';c.finishedAt=Date.now();}
      const next=commands.find(c=>c.status==='dispatched')||commands.find(c=>c.status==='queued');
      if(next){next.status='dispatched';next.dispatchedAt??=Date.now();}
      await this.ctx.storage.put({host,commands});
      return json({command:next?{id:next.id,action:next.action,payload:next.payload}:null});
    }
    if(!owner)return json({error:'Owner credential required'},403);
    if(suffix==='/revoke'&&request.method==='POST'){
      host.revoked=true;host.snapshot=null;await this.ctx.storage.put({host,commands:[]});return json({revoked:true});
    }
    if(suffix==='/commands'&&request.method==='POST'){
      const input=await body(request);
      if(!/^[a-f0-9-]{36}$/.test(input.id)||!managedActions.has(input.action)||!input.payload||Array.isArray(input.payload)||typeof input.payload!=='object')return json({error:'Unsupported command'},400);
      const commands=await this.ctx.storage.get('commands')||[];
      const fingerprint=await digest(JSON.stringify({action:input.action,payload:input.payload}));
      const existing=commands.find(c=>c.id===input.id);
      if(existing)return existing.fingerprint===fingerprint?json(existing):json({error:'Command ID reused with different content'},409);
      if(commands.filter(c=>['queued','dispatched'].includes(c.status)).length>=20)return json({error:'Command queue is full'},429);
      const retained=commands.filter(c=>['queued','dispatched'].includes(c.status)||c.createdAt>Date.now()-7*86400000);
      if(retained.length>=500)return json({error:'Command history limit reached'},429);
      const command={id:input.id,action:input.action,...(input.mobile===true?{mobile:true,mobileOp:input.action==='hosting-control'?input.payload.op:input.action}:{}),instanceId:input.payload.id??null,payload:input.payload,fingerprint,status:'queued',createdAt:Date.now()};
      retained.push(command);await this.ctx.storage.put('commands',retained);return json(command,202);
    }
    if(suffix==='/'+host.id&&request.method==='GET'){
      const commands=await this.ctx.storage.get('commands')||[];
      return json({id:host.id,name:host.name,online:host.lastSeen>Date.now()-30000,lastSeen:host.lastSeen,snapshot:host.snapshot??null,
        commands:commands.slice(-100).map(({fingerprint,payload,...rest})=>rest)});
    }
    return json({error:'Method or route not allowed'},405);
  }
}


// Account sessions and per-player directories have disjoint DO names from
// provisioned hosts. Only this worker can call their internal methods.
const accountObject = (env, key) => env.HOSTS.get(env.HOSTS.idFromName(key));
const internal = (stub, method, data = {}) => stub.fetch(new Request('https://internal/_'+method, {
  method: 'POST', body: JSON.stringify(data)
}));
const mobileCookie = '__Host-blocklink';
const clientId = 'a8080fd5-fcd6-4dbf-811f-91d0f10759c9';
const oauth = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/';
const minecraft = 'https://api.minecraftservices.com/';
async function provider(url, data, token) {
  const response = await fetch(url, {
    redirect:'manual', signal: AbortSignal.timeout(9000),
    ...(token ? {headers:{Authorization:'Bearer '+token}} : {
      method:'POST', ...(data instanceof URLSearchParams ? {body:data} :
        {headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
    })
  });
  const value = await response.json();
  if (!response.ok && !(url===oauth+'token' && response.status===400 && value.error))
    throw Error('Identity provider unavailable');
  return value;
}
function credential(value) {
  if (typeof value!=='string'|| !value || value==='0') throw Error('Invalid provider response');
  return value;
}
async function accountProfile(ms) {
  const xbox = await provider('https://user.auth.xboxlive.com/user/authenticate',{
    Properties:{AuthMethod:'RPS',SiteName:'user.auth.xboxlive.com',RpsTicket:'d='+credential(ms.access_token)},
    RelyingParty:'http://auth.xboxlive.com',TokenType:'JWT'
  });
  const xsts = await provider('https://xsts.auth.xboxlive.com/xsts/authorize',{
    Properties:{SandboxId:'RETAIL',UserTokens:[credential(xbox.Token)]},
    RelyingParty:'rp://api.minecraftservices.com/',TokenType:'JWT'
  });
  const mc = await provider(minecraft+'authentication/login_with_xbox',{
    identityToken:'XBL3.0 x='+credential(xsts.DisplayClaims.xui[0].uhs)+';'+credential(xsts.Token)
  });
  const token = credential(mc.access_token);
  const licenses = await provider(minecraft+'entitlements/mcstore',null,token);
  if(!licenses.items.some(i=>['product_minecraft','game_minecraft'].includes(i.name))) return null;
  const player = await provider(minecraft+'minecraft/profile',null,token);
  if(!/^[0-9a-f]{32}$/.test(credential(player.id))) throw Error('Invalid player identity');
  return digest(player.id);
}
function accountPage(content,headers={}) {
  return new Response(`<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Blocklink</title><style>body{background:#10141c;color:#f5f8fc;font:16px/1.6 system-ui;margin:auto;padding:20px;max-width:460px}
  h1{font-size:24px}p{color:#bdc8d8}code,button,a{box-sizing:border-box;display:block;font:inherit;text-align:center;width:100%;border:none;border-radius:7px;margin:16px 0;padding:12px;color:#112310;background:#a3ed71;font-weight:700}
  code,a{background:#1b222e;color:#a3ed71}code{font-size:24px;letter-spacing:2px}</style><h1>Blocklink</h1>${content}</html>`,{headers:{
    'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",...headers
  }});
}
const restartLogin = message => accountPage('<p>'+message+'</p><a href="/login">重新登录</a>');
const accountRedirect = (path, cookie) => new Response(null,{status:path?303:204,headers:{
  'Cache-Control':'no-store',...(path?{Location:path}:{}),
  ...(cookie!==undefined?{'Set-Cookie':mobileCookie+'='+cookie+'; Secure; HttpOnly; Path=/; SameSite=Strict; Max-Age='+(cookie?3600:0)}:{})
}});
const devicePrompt = code => accountPage('<p>复制下方代码，在微软官网确认登录，然后返回这里。请勿分享此代码。</p><code>'+code+'</code><a href="https://www.microsoft.com/link">打开微软官网</a><form method="post" action="/login/check"><button>已授权，继续</button></form><a href="/login">重新开始</a>');

// Atomically lease a single poll, but never hold a DO lock across provider I/O.
async function sessionAction(storage, path, input) {
  const now=Date.now();
  if(path==='/_create'){
    await storage.setAlarm(input.until);
    await storage.put('session',input);
    return json({ok:true});
  }
  const s=await storage.get('session');
  if(path==='/_end'){await storage.delete('session');return json({ok:true});}
  if(!s||s.until<=now)return json({},401);
  if(path==='/_read')return s.player?json({player:s.player,host:s.host}):json({},401);
  if(path==='/_select' && s.player && s.player===input.player && (!s.host || s.host===input.host)){
    await storage.put('session',{...s,host:input.host});return json({ok:true});
  }
  if(s.player)return json({},409);
  if(path==='/_lease'){
    if(s.next>now)return json({code:s.code},429);
    s.lease=secret();s.next=now+s.interval;
    await storage.put('session',s);
    return json(s);
  }
  if(!input.lease||s.lease!==input.lease)return json({},409);
  if(path==='/_pending'){
    if(input.slow){s.interval+=5000;s.next=now+s.interval;}
    delete s.lease;
    await storage.put('session',s);return json({ok:true});
  }
  if(path==='/_consume'){await storage.delete('session');return json({ok:true});}
  return json({},400);
}
async function accountRoute(request,env,url) {
  if(!env.HOSTS)return json({error:'Missing host storage'},503);
  const path=url.pathname, post=request.method==='POST';
  const bucket=await digest(request.headers.get('CF-Connecting-IP')||'local');
  const challenges=env.ROOMS.get(env.ROOMS.idFromName('account-registration'));
  const challenge=(action,params)=>challenges.fetch(new Request('https://room/'+action,{method:'POST',body:JSON.stringify(params)}));
  if(path==='/api/account/challenge'&&post)return challenge('challenge',{bucket});
  if(path==='/api/account/register'&&post){
    const {proof,id,name,ownerToken,agentToken}=await body(request);
    const hex=(v,n)=>typeof v==='string' && v.length===n && /^[a-f0-9]+$/.test(v);
    if(!hex(id,32)||!hex(ownerToken,64)||!hex(agentToken,64)||ownerToken===agentToken||
       !hex(proof?.challenge,20)||!hex(proof.nonce,16)||!hex(proof.id,32)||
       typeof proof.name!=='string'||!/^[a-zA-Z0-9_]{1,16}$/.test(proof.name))return json({},400);
    if(!(await challenge('consume',{challenge:proof.challenge})).ok)return json({},401);
    const verify=new URL('https://sessionserver.mojang.com/session/minecraft/hasJoined');
    verify.searchParams.set('username',proof.name);
    verify.searchParams.set('serverId','b10d'+proof.challenge+proof.nonce);
    const result=await fetch(verify,{redirect:'manual',signal:AbortSignal.timeout(8000)});
    const profile=result.status===200?await result.json():null;
    if(profile?.id!==proof.id||profile.name!==proof.name)return json({},401);
    const player=await digest(profile.id);
    return internal(accountObject(env,'player:'+player),'register',{player,id,name:label(name,40)||'Blocklink Desktop',ownerToken,agentToken});
  }
  if(post && request.headers.get('Origin')!==url.origin)return json({},403);
  const sid=request.headers.get('Cookie')?.match(/(?:^|; *)__Host-blocklink=([a-f0-9]{64})(?:;|$)/)?.[1];
  const session=sid?accountObject(env,'session:'+await digest(sid)):null;
  if(path==='/logout'&&post){
    if(session)await internal(session,'end');
    return accountRedirect(null,'');
  }
  if(path==='/login'&&request.method==='GET')return accountPage('<p>使用与电脑端相同的微软账号，自动查找你绑定的主机。需要 Minecraft Java 版授权。</p><form method="post" action="/login/start"><button>微软正版登录</button></form>');
  if(path==='/login/start'&&post){
    const limiter=env.ROOMS.get(env.ROOMS.idFromName('account-login'));
    const permit=await limiter.fetch(new Request('https://room/challenge',{method:'POST',body:JSON.stringify({bucket})}));
    if(!permit.ok)return restartLogin('登录请求过多，请稍后再试。');
    try {
      const d=await provider(oauth+'devicecode',new URLSearchParams({client_id:clientId,scope:'XboxLive.signin'}));
      if(!/^[A-Z0-9-]{4,20}$/.test(credential(d.user_code)))throw Error();
      const key=secret(),until=Date.now()+1000*limit(d.expires_in,900,900);
      const result=await internal(accountObject(env,'session:'+await digest(key)),'create',{
        device:credential(d.device_code),code:d.user_code,until,interval:1000*limit(d.interval,5,60),next:0
      });
      if(!result.ok)throw Error();
      if(session)await internal(session,'end');
      const response=devicePrompt(d.user_code);
      response.headers.set('Set-Cookie',accountRedirect(null,key).headers.get('Set-Cookie'));
      return response;
    }catch{return restartLogin('暂时无法连接微软登录服务。');}
  }
  if(path==='/login/check'&&post&&session){
    const lease=await internal(session,'lease'),s=await lease.json();
    if(lease.status===429)return devicePrompt(s.code);
    if(!lease.ok)return restartLogin('授权已过期。');
    try{
      const token=await provider(oauth+'token',new URLSearchParams({client_id:clientId,
        grant_type:'urn:ietf:params:oauth:grant-type:device_code',device_code:s.device}));
      if(['authorization_pending','slow_down'].includes(token.error)){
        await internal(session,'pending',{lease:s.lease,slow:token.error==='slow_down'});
        return devicePrompt(s.code);
      }
      if(!(await internal(session,'consume',{lease:s.lease})).ok||token.error)return restartLogin('授权已过期或已取消。');
      const player=await accountProfile(token);
      if(!player)return restartLogin('此账号没有 Minecraft Java 版授权。');
      const key=secret();
      if(!(await internal(accountObject(env,'session:'+await digest(key)),'create',{player,until:Date.now()+3600000})).ok)throw Error();
      return accountRedirect('/host/native',key);
    }catch{return restartLogin('无法验证 Xbox 或 Minecraft 档案，请检查账号并重试。');}
  }
  if(path.startsWith('/api/account/')||path==='/logout'||path==='/login/start')return json({},405);
  const read=session&&await internal(session,'read');
  if(!read?.ok)return path.startsWith('/api/')?json({},401):accountRedirect('/login','');
  const {player,host}=await read.json();
  const directory=accountObject(env,'player:'+player);
  const hosts=await (await internal(directory,'list')).json();
  let selected=hosts.find(h=>h.id===host);
  if(!selected && path==='/host/native' && hosts.length>1)return accountRedirect('/login/select');
  if(!selected && (path==='/host/native'||(path==='/login/select'&&!post))){
    if(hosts.length>1)return accountPage('<p>选择要管理的主机</p>'+hosts.map(h=>'<form method="post" action="/login/select"><button name="id" value="'+h.id+'">'+h.name.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))+' · '+h.id.slice(-6)+'</button></form>').join(''));
    selected=hosts[0];
  }
  if(path==='/login/select'&&post){
    if(host || !request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded'))return json({},403);
    const id=new URLSearchParams(await request.text()).get('id');
    selected=hosts.find(h=>h.id===id);
    if(!selected)return json({},403);
  }
  if(selected && !host){
    if(!(await internal(session,'select',{player,host:selected.id})).ok)return json({},401);
  }
  if(path==='/login/select')return accountRedirect('/host/native');
  if(path==='/host/native')return null;
  if(!selected){
    if(!host&&hosts.length===1&&request.method==='GET'&&path==='/api/mobile-host/status'){
      if(!(await internal(session,'select',{player,host:hosts[0].id})).ok)return json({},401);
      selected=hosts[0];
    }else return path==='/api/mobile-host/status'?json({online:false,hostName:'尚未绑定主机',hosting:null,commands:[],unbound:true}):json({},403);
  }
  const target=accountObject(env,selected.id);
  return serveOwnerHosting(request,{fetch:r=>{
    const u=new URL(r.url);u.pathname='/_account/'+player+u.pathname;
    return target.fetch(new Request(u,r));
  }},{hostId:selected.id,token:'',scope:await digest(player+':'+selected.id)});
}
