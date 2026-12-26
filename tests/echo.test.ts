import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { EchoGuard, lettersFromOther } from '../src/echo'
import { codes } from '../shared/protocol'
import type { Language, Pair } from '../shared/protocol'

const phrases: Record<Language, [said: string, replied: string]> = {
  zh: ['请问去机场的第一班火车是几点？', '我们昨天下午刚到这里，还没有买票。'],
  en: ['What time is the first train to the airport?', 'We only got here yesterday afternoon, sorry.'],
  ja: ['空港行きの始発電車は何時ですか？', '昨日の午後に着いたばかりなので分かりません。'],
  ko: ['공항 가는 첫 기차는 몇 시예요?', '우리는 어제 오후에 막 도착해서 잘 모르겠어요.'],
  fr: ['À quelle heure part le premier train pour l’aéroport ?', 'Nous sommes arrivés hier après-midi, désolé.'],
  es: ['¿A qué hora sale el primer tren al aeropuerto?', 'Llegamos ayer por la tarde y no lo sabemos.'],
  de: ['Wann fährt der erste Zug zum Flughafen?', 'Wir sind erst gestern Nachmittag angekommen.'],
  it: ['A che ora parte il primo treno per l’aeroporto?', 'Siamo arrivati ieri pomeriggio, mi dispiace.'],
  pt: ['A que horas sai o primeiro trem para o aeroporto?', 'Nós chegamos ontem à tarde e não sabemos.'],
  hi: ['हवाई अड्डे के लिए पहली ट्रेन कितने बजे है?', 'हम कल दोपहर ही यहाँ पहुँचे हैं, माफ़ कीजिए।'],
  ar: ['متى يغادر أول قطار إلى المطار؟', 'وصلنا أمس بعد الظهر ولا نعرف الموعد.'],
  tr: ['Havaalanına ilk tren saat kaçta?', 'Dün öğleden sonra geldik, bilmiyoruz.'],
}
const pairs = codes.flatMap(a => codes.filter(b => b !== a).map((b): Pair => [a, b]))

// The listener speaks, then the loudspeaker plays the translation from 2 to 4 s.
function conversation(pair: Pair) {
  const guard = new EchoGuard(pair)
  guard.hear(phrases[pair[0]][0], 1000)
  guard.caption(phrases[pair[1]][0], 2000)
  for (let at = 2000; at <= 4000; at += 40) guard.played(at)
  return guard
}

test('the loudspeaker is never translated back, in any pair of languages', () => {
  for (const pair of pairs) {
    const guard = conversation(pair)
    guard.hear(' ' + phrases[pair[1]][0], 4300)
    assert.equal(guard.hold(5000), true, pair.join())
  }
})

test('a real reply is always translated: after, over and without an echo', () => {
  for (const pair of pairs) {
    const reply = ' ' + phrases[pair[1]][1]
    const after = conversation(pair)
    after.hear(reply, 6000)
    assert.equal(after.hold(7000), false, pair.join())

    const over = conversation(pair)
    over.hear(' ' + phrases[pair[1]][0], 4300)
    assert.equal(over.hold(4600), true, pair.join())
    over.hear(reply, 4700)
    assert.equal(over.hold(5000), false, pair.join())
    assert.equal(over.holding, false)

    const alone = new EchoGuard(pair)
    alone.hear(reply, 1000)
    assert.equal(alone.hold(2000), false, pair.join())
  }
})

test('repeating the translation after it finishes is speech, not an echo', () => {
  for (const pair of pairs) {
    const guard = conversation(pair)
    guard.hear(' ' + phrases[pair[1]][0], 5600)
    assert.equal(guard.hold(6500), false, pair.join())
  }
})

test('a muted loudspeaker cannot cause an echo', () => {
  const guard = new EchoGuard(['zh', 'en'])
  guard.caption(phrases.en[0], 2000)
  guard.hear(phrases.en[0], 2500)
  assert.equal(guard.hold(3500), false)
})

test('mixed or uncertain words count as the other person', () => {
  assert.equal(lettersFromOther('Ich bin allergisch gegen Erdnüsse, 来週の水曜日に', ['de', 'ja']), 7)
  assert.equal(lettersFromOther('OK', ['zh', 'en']), 2)
  assert.equal(lettersFromOther('明天', ['zh', 'ja']), 2)
  assert.equal(lettersFromOther('我们昨天下午刚到这里。', ['zh', 'ja']), 0)
  assert.equal(lettersFromOther('Nous sommes arrivés hier après-midi.', ['fr', 'en']), 0)
})

// Transcripts recorded from paired GPT-Live sessions with synthetic voices.
type Recording = { pair: Pair, echoAt: number | null, events: [number, string, string?][] }
test('recorded sessions lose no translations and drop loudspeaker echoes', () => {
  const recordings: Recording[] = JSON.parse(readFileSync(new URL('./fixtures/echo.json', import.meta.url), 'utf8'))
  // Captions alone and captions with audio must agree: either may arrive first.
  for (const audio of [true, false]) for (const { pair, echoAt, events } of recordings) {
    const guard = new EchoGuard(pair)
    let echoes = 0, translations = 0
    for (const [at, kind, text = ''] of events) {
      if (kind === 'sound' && !audio) continue
      if (kind === 'heard') guard.hear(text, at)
      else if (kind === 'caption') guard.caption(text, at)
      else if (kind === 'played') guard.played(at)
      else {
        const echo = echoAt !== null && at >= echoAt
        if (echo) echoes++
        else translations++
        assert.equal(guard.hold(at), echo, `${pair.join()} at ${at}: ${text}`)
      }
    }
    assert.ok(translations > 3)
    assert.equal(echoes > 0, echoAt !== null, pair.join())
  }
})
