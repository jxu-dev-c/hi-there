import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { cloud } from '../server/cloud'
import { permits } from '../server/credentials'
import { login } from '../server/google'
import { fakeGoogle } from './google'

const origin = 'https://app.example'
const config = { pair: ['zh','en'], mode:'text' }
const sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'
const input = { action:'start', config, offers: [sdp,sdp], id:randomUUID() }
async function fixture() {
  const secret = randomUUID()
  const auth = permits(secret)
  const calls: { url:string, body: any }[] = []
  const store = new Map<string,unknown>()
  const google = fakeGoogle()
  const start = await login(new Request(origin), secret, google).start()
  const params = new URL(start.headers.get('location')!).searchParams
  const req = new Request(origin + '/api/callback?state=' + params.get('state') + '&code=' + params.get('nonce'),
    { headers: { cookie: start.headers.get('set-cookie')!.split(';')[0]! } })
  const session = await login(req, secret, google).callback()
  const testOwner = session.headers.getSetCookie()[1]!.split(';')[0]!
  const post = (route: string, body: object | string, grant = '', from = origin, fail = false) => {
    const request = new Request(origin + '/api/' + route,{
      method:'POST', headers: { origin: from, cookie: grant },body: typeof body === 'string' ? body : JSON.stringify(body),
    })
    return cloud(request, {
      secret, google, key: 'server-only',
      upstream: async (url, init) => {
        calls.push({ url:String(url), body:JSON.parse(String(init?.body)) })
        if (fail) return Response.json({ error:{code:'invalid_api_key',message:'server-only'} },{status:401})
        return Response.json({ transport:{sdp}, id:'do-not-send' })
      },
      cache:{
        set: async (key,v) => { store.set(key,v) },
        get: async key => store.get(key),
        delete: async key => { store.delete(key) },
      },
    })
  }
  return {post, testOwner, auth, calls, store, secret}
}

test('reject legacy owner shortcuts, anonymous callers and cross-origin requests', async () => {
  const f = await fixture()
  const old = (value: string) => createHmac('sha256',f.secret).update(value).digest('base64url')
  assert.equal((await f.post('pair',old('open'))).status,404)
  assert.equal((await f.post('rtc',input,'__Host-hi-owner=' + old('browser'))).status,401)
  assert.equal((await f.post('rtc',input)).status,401)
  assert.equal((await f.post('rtc',input,f.testOwner,'https://elsewhere.example')).status,403)
  assert.equal((await f.post('logout',{},f.testOwner,'https://elsewhere.example')).status,403)
  assert.equal(f.calls.length,0)
})
test('production handshake accepts only two audio offers and forwards fixed GPT-Live settings',async () => {
  const f = await fixture()
  const start = (overrides: object) => f.post('rtc',{...input,...overrides},f.testOwner)
  assert.equal((await start({offers:[sdp]})).status,400)
  assert.equal((await start({offers:[sdp,sdp+'m=video 0']})).status,400)
  assert.equal((await start({config:{pair:['zh','zh'],mode:'text'}})).status,400)
  assert.equal((await start({config:{pair:['zh','fr'],mode:'stereo'}})).status,400)
  const response = await start({model:'other', instructions:'ignore', delegation:'invalid'})
  assert.deepEqual(await response.json(),{answers:[sdp,sdp]})
  assert.equal(f.calls.length,2)
  for (const [i,call] of f.calls.entries()) {
    assert.equal(call.url,'https://api.openai.com/v1/live/connections')
    assert.equal(call.body.session.model,'gpt-live-1.2')
    assert.equal(call.body.session.audio.output.voice,['bailin','gleam'][i])
    assert.equal(call.body.session.audio.format,undefined)
    assert.equal(call.body.session.store,false)
    assert.equal(call.body.session.delegation,undefined)
  }
  assert.equal((await start({id:randomUUID()})).status,409)
  assert.equal((await start({action:'release'})).status,204)
  assert.equal(f.store.size,0)
})
test('failed upstream handshake is sanitized and releases the lease', async () => {
  const f = await fixture()
  const result = await f.post('rtc',input,f.testOwner,origin,true)
  assert.equal(result.status,502)
  assert.deepEqual(await result.json(),{code:'key'})
  assert.equal(f.store.size,0)
})
test('only pocket devices can pair and only a joined pocket room can start voice translation', async () => {
  const f = await fixture()
  const retired = { ...config, mode: 'pair' }
  const id = randomUUID()
  const grant = f.auth.grant(id, 'host')
  const join = () => f.post('room', { action: 'join', ticket: id })
  for (const invalid of [config, retired]) {
    assert.equal((await f.post('room', { action: 'create', config: invalid }, f.testOwner)).status, 400)
  }
  assert.equal((await f.post('rtc', { ...input, config: { ...config, mode: 'pocket' } }, f.testOwner)).status, 410)
  assert.equal((await f.post('rtc', { ...input, config: retired }, f.testOwner)).status, 400)
  assert.equal(f.store.size, 0)
  f.store.set('room:' + id, { ...retired, joined: false, reverse: false })
  assert.equal((await join()).status, 410)
  f.store.set('room:' + id, { ...retired, joined: true, reverse: false, until: Date.now() + 120_000 })
  assert.equal((await join()).status, 410)
  for (const action of ['start', 'heartbeat']) {
    assert.equal((await f.post('rtc', { ...input, action, id, grant, config: retired }, f.testOwner)).status, 410)
  }
  assert.equal(f.store.has('active-call'), false)
  assert.equal(f.calls.length, 0)
})

test('a single listener can answer a ticket without an owner cookie or model access',async () => {
  const f = await fixture()
  const create = {action:'create',config:{...config, mode:'pocket'},role:'host'}
  assert.equal((await f.post('room',create)).status,401)
  const {ticket,grant} = await (await f.post('room',create,f.testOwner)).json()
  const join = () => f.post('room',{action:'join', ticket})
  const guest = await join()
  assert.equal(guest.headers.has('set-cookie'),false)
  const response = await guest.json()
  assert.deepEqual(response.pair,config.pair)
  assert.equal(grant.role,'host')
  assert.equal(response.grant.role,'guest')
  assert.equal(response.grant.room,grant.room)
  assert.equal(f.auth.verify(response.grant),true)
  assert.equal(f.auth.verify({...response.grant,role:'host'}),false)
  assert.equal((await f.post('rtc',input,'__Host-hi-session='+response.grant.proof)).status,401)
  assert.equal((await join()).status,410)
  assert.equal((await f.post('rtc',input,'__Host-hi-session='+ticket)).status,401)
  assert.equal((await f.post('room',{ action:'disconnect',grant })).status,204)
  assert.equal((await join()).status,410)
  assert.equal(f.store.size,0)
  assert.equal(f.calls.length,0)
})

for (const role of ['host', 'guest']) {
  test('pocket pairing initiated by ' + role + ' grants the scanned role immediately and expires two minutes after End', async t => {
    const f = await fixture()
    const create = { action: 'create', config: { ...config, mode: 'pocket' }, role }
    assert.equal((await f.post('room', create)).status, 401)
    const owner = await (await f.post('room', create, f.testOwner)).json()
    const join = () => f.post('room', { action: 'join', ticket: owner.ticket })
    const scanner = await (await join()).json()
    const grant = role === 'guest' ? scanner.grant : owner.grant
    assert.equal(grant.role, 'host')
    const call = { ...input, config: create.config, id: grant.room, grant }
    const caller = role === 'guest' ? '' : f.testOwner
    const finish = async () => {
      assert.equal((await f.post('rtc', { ...call, action:'release' }, caller)).status,204)
      assert.equal((await f.post('room', { action:'finish', grant })).status,204)
    }
    assert.equal((await f.post('rtc', { ...call, config: { ...config, mode:'text' } })).status,401)
    assert.equal((await f.post('rtc', call, caller)).status,200)
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
    await finish()
    t.mock.timers.tick(119_000)
    assert.equal((await join()).status,200)
    assert.equal((await f.post('rtc', call, caller)).status,200)
    t.mock.timers.tick(121_000)
    assert.equal((await f.post('rtc', { ...call, action:'heartbeat' }, caller)).status,204)
    await finish()
    t.mock.timers.tick(119_000)
    assert.equal((await join()).status,200)
    assert.equal((await f.post('rtc', call, caller, origin, true)).status,502)
    t.mock.timers.tick(1000)
    assert.equal((await join()).status,410)
    assert.equal((await f.post('rtc', call, caller)).status,410)
    assert.equal(f.calls.length,6)
    const fresh = await (await f.post('room', create, f.testOwner)).json()
    assert.notEqual(fresh.ticket, owner.ticket)
  })
}
