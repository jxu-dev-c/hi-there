import assert from 'node:assert/strict'
import test from 'node:test'
import { copies, languageNames, preferred, talkTime } from '../src/i18n'
import { codes } from '../shared/protocol'

// Keys, line breaks and links that a translation has to keep.
const shape = (value: unknown): unknown => typeof value === 'string'
  ? [value.trim().length > 0, value.split('\n').length, value.split(/[[\]]/).length]
  : typeof value === 'function' ? value('$4.00').includes('$4.00')
  : Array.isArray(value) ? value.map(shape)
  : Object.fromEntries(Object.entries(value as object).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => [k, shape(v)]))

test('every language translates the whole interface', () => {
  for (const code of codes) {
    assert.deepEqual(shape(copies[code]), shape(copies.zh), code)
    // Kanji are expected in Japanese. Anywhere else Chinese characters are leftovers.
    if (!['zh', 'ja'].includes(code)) assert.doesNotMatch(JSON.stringify(copies[code]), /\p{Script=Han}/u, code)
    if (code !== 'en') {
      const same = Object.entries(copies.en).filter(([key, text]) => typeof text === 'string' && text.length > 12 && key !== 'adminKey' && text === copies[code][key as 'live'])
      assert.deepEqual(same, [], code)
    }
  }
})

test('language names, detection and durations follow the app language', () => {
  assert.equal(preferred(['nl-NL', 'pt-PT', 'en']), 'pt')
  assert.equal(preferred(['zh-TW']), 'zh')
  assert.equal(preferred(['nl']), 'en')
  const english = languageNames('en').map(({ label }) => label)
  assert.ok(english.includes('English') && english.includes('日本語 · Japanese'))
  assert.ok(languageNames('fr').some(({ label }) => label === 'Français'))
  assert.equal(talkTime(61.5, 'en'), '1 hour 1 minute')
  assert.equal(talkTime(40, 'en'), '40 minutes')
})
