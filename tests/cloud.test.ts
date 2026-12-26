import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cloud } from '../server/cloud'
import { permits, cookie } from '../server/credentials'

const origin = 'https://app.example'
const config = { pair: ['zh','en'], mode:'pair' }
const sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'
const input = { action:'start', config, offers: [sdp,sdp], id:randomUUID() }
function fixture() {
  const secret = randomUUID()
  const auth = permits(secret)
  const calls: { url:string, body: any }[] = []
  const store = new Map<string,unknown>()
  const testOwner = cookie + '=' + auth.owner
  const post = (route: string, body: object | string, grant = '', from = origin, fail = false) => {
    const request = new Request(origin + '/api/' + route,{
      method:'POST', headers: { origin: from, cookie: grant },body: typeof body === 'string' ? body : JSON.stringify(body),
    })
    return cloud(request, {
      secret, key: 'server-only',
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
  return {post, testOwner, auth, calls, store}
}

test('only the private shortcut authorizes a browser on the same origin', async () => {
  const f = fixture()
  assert.equal((await f.post('pair', randomUUID())).status,401)
  assert.equal((await f.post('pair', 'invalid')).status,401)
  const token = f.auth.access
  assert.equal((await f.post('pair',token,'','https://elsewhere.example')).status,403)
  const paired = await f.post('pair', token)
  assert.equal(paired.status,204)
  assert.match(paired.headers.get('set-cookie') || '', /Secure; HttpOnly; SameSite=Strict/)
  assert.equal(await paired.text(),'')
  assert.equal((await f.post('rtc',input,cookie+'='+token)).status,401)
  assert.equal((await f.post('rtc',input)).status,401)
  assert.equal((await f.post('rtc',input,f.testOwner,'https://elsewhere.example')).status,403)
  assert.equal(f.calls.length,0)
})
test('production handshake accepts only two audio offers and forwards fixed GPT-Live settings',async () => {
  const f = fixture()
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
  const f = fixture()
  const result = await f.post('rtc',input,f.testOwner,origin,true)
  assert.equal(result.status,502)
  assert.deepEqual(await result.json(),{code:'key'})
  assert.equal(f.store.size,0)
})
test('a single listener can answer a ticket without an owner cookie or model access',async () => {
  const f = fixture()
  const create = {action:'create',config:{...config, mode:'pair'},offer:sdp}
  assert.equal((await f.post('room',create)).status,403)
  const {ticket,grant} = await (await f.post('room',create,f.testOwner)).json()
  const join = () => f.post('room',{action:'join', ticket})
  const response = await (await join()).json()
  assert.deepEqual(response.pair,config.pair)
  assert.equal(grant.role,'host')
  assert.equal(response.grant.role,'guest')
  assert.equal(response.grant.room,grant.room)
  assert.equal(f.auth.verify(response.grant),true)
  assert.equal(f.auth.verify({...response.grant,role:'host'}),false)
  assert.equal((await join()).status,410)
  assert.equal((await f.post('rtc',input,cookie+'='+ticket)).status,401)
  assert.equal(f.store.size,0)
  assert.equal(f.calls.length,0)
})

test('a pocket ticket preserves the mode without granting microphone or paid session access', async () => {
  const f = fixture()
  const create = { action: 'create', config: { ...config, mode: 'pocket' } }
  assert.equal((await f.post('room', create)).status, 403)
  const { ticket, mode } = await (await f.post('room', create, f.testOwner)).json()
  assert.equal(mode, 'pocket')
  const join = () => f.post('room', { action: 'join', ticket })
  const guest = await (await join()).json()
  assert.equal(guest.mode, 'pocket')
  assert.equal(guest.grant.role, 'guest')
  assert.equal((await join()).status, 410)
  assert.equal((await f.post('rtc', { ...input, config: create.config })).status, 401)
  assert.equal(f.calls.length, 0)
})

test('the pocket owner authorizes only the paired microphone until revocation', async () => {
  const f = fixture()
  const pocket = { mode: 'pocket', pair: ['zh','fr'] }
  const create = { action: 'create', config: pocket, role: 'guest' }
  const { ticket, grant } = await (await f.post('room', create, f.testOwner)).json()
  assert.equal(grant.role, 'guest')
  const join = await f.post('room', { action: 'join', ticket })
  assert.equal(join.headers.has('set-cookie'), false)
  const mic = (await join.json()).grant
  assert.equal(mic.role, 'host')
  const call = { ...input, id: mic.room, grant: mic, config: pocket }
  const allow = { action: 'allow', grant }
  assert.equal((await f.post('rtc', call)).status, 401)
  assert.equal((await f.post('room', allow)).status, 403)
  assert.equal((await f.post('room', allow, f.testOwner)).status, 204)
  assert.equal((await f.post('rtc', { ...call, grant })).status, 401)
  assert.equal((await f.post('rtc', { ...call, config })).status, 401)
  assert.equal((await f.post('rtc', { ...call, id: randomUUID() })).status, 401)
  assert.equal((await f.post('rtc', call)).status, 200)
  assert.equal((await f.post('rtc', { ...call, action:'heartbeat' })).status, 204)
  assert.equal((await f.post('room', { action:'revoke', grant }, f.testOwner)).status, 204)
  assert.equal((await f.post('rtc', { ...call, action:'release' })).status, 204)
  assert.equal((await f.post('rtc', call)).status, 401)
  assert.equal(f.calls.length, 2)
  assert.equal(f.store.size, 0)
})

test('a fresh phone can show a pocket QR for either role but only the owner can complete it', async () => {
  for (const role of ['guest', 'host']) {
    const f = fixture()
    const pocket = { mode: 'pocket', pair: ['zh', 'en'] }
    const invite = await (await f.post('room', { action: 'create', config: pocket, role })).json()
    const { ticket, pickup } = invite
    assert.ok(ticket && pickup && ticket !== pickup)
    assert.equal(invite.grant, undefined)
    const claim = () => f.post('room', { action: 'claim', pickup })
    const join = (owner = '') => f.post('room', { action: 'join', ticket }, owner)
    assert.equal((await claim()).status, 204)
    assert.deepEqual(await (await join()).json(), { code: 'pocketAuth' })
    assert.equal((await claim()).status, 204)
    const scanner = await (await join(f.testOwner)).json()
    assert.equal(scanner.authorizeMic, role === 'host')
    assert.equal(scanner.pickup, undefined)
    assert.equal((await join(f.testOwner)).status, 410)
    assert.equal((await f.post('room', { action: 'claim', pickup: ticket })).status, 204)
    const { grant } = await (await claim()).json()
    assert.equal(grant.room, scanner.grant.room)
    assert.equal(grant.role, role)
    assert.notEqual(grant.role, scanner.grant.role)
    assert.equal((await claim()).status, 204)
    const call = { ...input, config: pocket, id: grant.room, grant }
    assert.equal((await f.post('rtc', call)).status, 401)
    assert.equal(f.calls.length, 0)
    if (role === 'host') {
      assert.equal((await f.post('room', { action: 'allow', grant: scanner.grant }, f.testOwner)).status, 204)
      assert.equal((await f.post('rtc', call)).status, 200)
    }
  }
})
