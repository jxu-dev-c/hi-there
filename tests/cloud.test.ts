import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cloud } from '../server/cloud'
import { permits, cookie } from '../server/credentials'

const origin = 'https://app.example'
const config = { pair: ['zh','en'], mode:'stereo' }
const sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'
const input = { action:'start', config, offers: [sdp,sdp], id:randomUUID() }
function fixture() {
  const secret = randomUUID()
  const auth = permits(secret)
  const calls: { url:string, body: any }[] = []
  const store = new Map<string,unknown>()
  const testOwner = cookie + '=' + auth.issue('owner', 60)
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

test('owner invitation is scoped, expiring, same-origin, and never returned to JS', async () => {
  const f = fixture()
  assert.equal((await f.post('pair', f.auth.issue('room',60))).status,401)
  assert.equal((await f.post('pair', f.auth.issue('activate',-1))).status,401)
  const token = f.auth.issue('activate',60)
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
  const {ticket} = await (await f.post('room',create,f.testOwner)).json()
  const join = () => f.post('room',{action:'join', ticket})
  assert.deepEqual(await (await join()).json(),{offer:sdp,pair:config.pair})
  const poll = () => f.post('room',{action:'answer', ticket}, f.testOwner)
  assert.equal((await poll()).status,202)
  assert.equal((await f.post('room',{action:'respond',ticket,answer:sdp})).status,200)
  assert.equal((await join()).status,410)
  assert.deepEqual(await (await poll()).json(),{answer:sdp})
  assert.equal((await join()).status,410)
  assert.equal((await f.post('rtc',input,cookie+'='+ticket)).status,401)
  assert.equal(f.store.size,0)
  assert.equal(f.calls.length,0)
})
