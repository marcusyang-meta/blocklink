import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Miniflare } from 'miniflare'

test('Microsoft account gateway isolates player directories and reuses verified hosts after logout', async (t) => {
  const origin = 'https://blocklink.test'
  const alice = '1'.repeat(32),
    bob = '2'.repeat(32)
  let player = alice,
    licensed = true,
    pending = false
  const mf = new Miniflare({
    modules: true,
    script: await readFile(
      new URL('../src/worker.js', import.meta.url),
      'utf8',
    ),
    compatibilityDate: '2026-07-01',
    durableObjects: {
      HOSTS: { className: 'ManagedHost', useSQLite: true },
      ROOMS: { className: 'Room', useSQLite: true },
    },
    bindings: { PLAYER_HOSTS: 'true', LOBBY_HOST_KEY: 'provision' },
    outboundService: async (req) => {
      const url = new URL(req.url)
      switch (url.pathname) {
        case '/consumers/oauth2/v2.0/devicecode':
          return Response.json({
            device_code: 'private-device',
            user_code: 'ABCD1234',
            expires_in: 900,
            interval: 1,
          })
        case '/consumers/oauth2/v2.0/token':
          assert.equal(
            (await req.formData()).get('device_code'),
            'private-device',
          )
          return pending
            ? Response.json({ error: 'authorization_pending' }, { status: 400 })
            : Response.json({ access_token: 'ms' })
        case '/user/authenticate':
          return Response.json({ Token: 'xbox' })
        case '/xsts/authorize':
          return Response.json({
            Token: 'xsts',
            DisplayClaims: { xui: [{ uhs: 'uid' }] },
          })
        case '/authentication/login_with_xbox':
          return Response.json({ access_token: 'mc' })
        case '/entitlements/mcstore':
          return Response.json({
            items: licensed ? [{ name: 'game_minecraft' }] : [],
          })
        case '/minecraft/profile':
          assert.equal(req.headers.get('Authorization'), 'Bearer mc')
          return Response.json({ id: player })
        case '/session/minecraft/hasJoined':
          assert.match(url.searchParams.get('serverId'), /^b10d[0-9a-f]{36}$/)
          return Response.json({ id: player, name: 'Player' })
        default:
          throw Error('Unexpected provider')
      }
    },
  })
  t.after(() => mf.dispose())
  const call = (path, cookie = '', data, headers = {}) =>
    mf.dispatchFetch(origin + path, {
      redirect: 'manual',
      method: data === undefined ? 'GET' : 'POST',
      headers: {
        cookie,
        origin,
        'Content-Type': 'application/json',
        'X-Blocklink-Mobile': '1',
        ...headers,
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    })
  const sid = (r) => r.headers.get('Set-Cookie').split(';')[0]
  const status = (c) => call('/api/mobile-host/status', c)
  const start = async () => {
    const r = await call('/login/start', '', {})
    assert.equal(r.headers.get('referrer-policy'), 'same-origin')
    assert.doesNotMatch(await r.text(), /private-device/)
    assert.match(
      r.headers.get('Set-Cookie'),
      /Secure; HttpOnly; Path=\/; SameSite=Strict/,
    )
    return sid(r)
  }
  const login = async () => {
    const before = await start()
    const r = await call('/login/check', before, {})
    assert.equal(r.status, 303)
    const cookie = sid(r)
    assert.notEqual(before, cookie)
    assert.equal((await status(before)).status, 401)
    return cookie
  }
  const host = {
    id: 'a'.repeat(32),
    name: 'PC',
    ownerToken: 'b'.repeat(64),
    agentToken: 'c'.repeat(64),
  }
  const proof = async () => ({
    id: player,
    name: 'Player',
    challenge: (await (await call('/api/account/challenge', '', {})).json())
      .challenge,
    nonce: 'd'.repeat(16),
  })
  const register = (input) => call('/api/account/register', '', input)
  assert.equal((await call('/host/native')).headers.get('location'), '/login')
  // no-referrer turns a browser form POST Origin into null, which must remain forbidden.
  assert.equal((await call('/login')).headers.get('referrer-policy'), 'same-origin')
  assert.equal((await call('/login/start', '', {}, {origin:'null'})).status, 403)
  assert.equal(
    (await call('/login/start', '', {}, { origin: 'https://other.test' }))
      .status,
    403,
  )
  licensed = false
  assert.match(
    await (await call('/login/check', await start(), {})).text(),
    /没有 Minecraft/,
  )
  licensed = true
  pending = true
  const before = await start()
  assert.match(
    await (await call('/login/check', before, {})).text(),
    /ABCD1234/,
  )
  assert.equal((await status(before)).status, 401)
  pending = false
  const a = await login()
  assert.equal((await (await status(a)).json()).unbound, true)
  assert.equal(
    (await register({ ...host, proof: { ...(await proof()), id: bob } }))
      .status,
    401,
  )
  const first = { ...host, proof: await proof() }
  assert.equal((await register(first)).status, 201)
  assert.equal((await register(first)).status, 401)
  assert.equal((await register({ ...host, proof: await proof() })).status, 200)
  const agent = '/api/hosts/' + host.id
  await call(
    agent + '/poll',
    '',
    { snapshot: { hosting: { servers: [] } } },
    { Authorization: 'Bearer ' + host.agentToken },
  )
  const result = await (await status(a)).json()
  assert.equal(result.hostName, 'PC')
  assert.match(result.scope, /^[a-f0-9]{64}$/)
  assert.equal(result.online, true)
  assert.doesNotMatch(
    JSON.stringify(result),
    /ownerToken|agentToken|ownerHash|private-device/,
  )
  const cmd = {
    id: crypto.randomUUID(),
    payload: {
      op: 'create',
      name: 'Demo',
      edition: 'java',
      version: '1.21.1',
      port: 25565,
      eula: true,
    },
  }
  assert.equal(
    (
      await call('/api/mobile-host/commands', a, cmd, {
        origin: 'https://other.test',
      })
    ).status,
    403,
  )
  assert.equal(
    (await call('/api/mobile-host/commands', a, { ...cmd, hostId: host.id }))
      .status,
    400,
  )
  assert.equal((await call('/api/mobile-host/commands', a, cmd)).status, 202)
  player = bob
  assert.equal((await register({ ...host, proof: await proof() })).status, 403)
  const b = await login()
  assert.equal((await (await status(b)).json()).unbound, true)
  assert.equal((await call('/api/mobile-host/commands', b, cmd)).status, 403)
  assert.equal((await call('/logout', a, {})).status, 204)
  assert.equal((await status(a)).status, 401)
  player = alice
  const again = await login()
  assert.equal((await (await status(again)).json()).hostName, 'PC')
  const old = { ...host, id: 'f'.repeat(32), name: 'Old' }
  assert.equal(
    (await call('/api/hosts', '', old, { Authorization: 'Bearer provision' }))
      .status,
    201,
  )
  assert.equal(
    (
      await register({
        ...old,
        ownerToken: '1'.repeat(64),
        proof: await proof(),
      })
    ).status,
    403,
  )
  assert.equal((await register({ ...old, proof: await proof() })).status, 201)
  const multi = await login()
  assert.equal(
    (await call('/host/native', multi)).headers.get('location'),
    '/login/select',
  )
  assert.match(await (await call('/login/select', multi)).text(), /Old/)
  const select = (id) =>
    mf.dispatchFetch(origin + '/login/select', {
      method: 'POST',
      redirect: 'manual',
      headers: {
        origin,
        cookie: multi,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'id=' + id,
    })
  assert.equal((await select('0'.repeat(32))).status, 403)
  assert.equal((await select(old.id)).status, 303)
  assert.equal((await select(host.id)).status, 403)
  const second = await (await status(multi)).json()
  assert.equal(second.hostName, 'Old')
  assert.notEqual(second.scope, result.scope)
  assert.equal(
    (
      await call(
        agent + '/revoke',
        '',
        {},
        { Authorization: 'Bearer ' + host.ownerToken },
      )
    ).status,
    200,
  )
  assert.equal((await status(again)).status, 410)
})
