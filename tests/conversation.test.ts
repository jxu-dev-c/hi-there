import assert from 'node:assert/strict'
import test from 'node:test'
import { appendText, duration } from '../src/conversation'
import { codes, validConfig } from '../shared/protocol'
import { settings, problem } from '../server/interpreter'

test('validated language codes and fixed model protect the provider session', () => {
  for (const code of codes) {
    const pair: [typeof code, typeof code] = [code, code === 'en' ? 'zh' : 'en']
    assert.equal(validConfig({ mode:'pocket', pair }), true)
    const s = settings(pair, 0)
    assert.equal(s.model, 'gpt-live-1.2')
    assert.equal(s.store, false)
    assert.equal(s.audio.format.rate, 24_000)
  }
  for (const invalid of [['en','en'],['zh','__proto__'],['hi','toString'],['xy','zh'],['zh','en','es'],null]) {
    assert.equal(validConfig({ mode:'pocket', pair:invalid }), false)
  }
  assert.equal(validConfig({ mode:'invalid', pair:['de','ko'] }), false)
  assert.equal(problem(401), 'key')
  assert.equal(problem(429), 'limit')
  assert.equal(problem(429, 'insufficient_quota'), 'quota')
})

test('interleaved transcript chunks, pauses and separate sessions', () => {
  const msg = { type:'caption', side:0, delta:' Hello', start:1300, end:1500 } as const
  let lines = appendText([], msg, 0, 0)
  lines = appendText(lines,{...msg,side:1,delta:' 七点'},0,0)
  lines = appendText(lines,{...msg,delta:' again!',start:1600},0,1)
  lines = appendText(lines,{...msg,side:1,delta:'半。',start:1600},0,1)
  assert.deepEqual(lines.map(l => l.text),['Hello again!','七点半。'])
  lines = appendText(lines,{...msg,start:4500,delta:' A new sentence'},0,4)
  lines = appendText(lines,msg,1,6)
  assert.equal(lines.length,4)
  assert.equal(duration(63), '01:03')
  assert.equal(duration(3670), '01:01:10')
})
