import { detectAll } from 'tinyld/light'
import type { Language, Pair } from '../shared/protocol'

const TAIL = 1100 // Room decay plus transcription delay after the loudspeaker stops.
const PLAYED_BEFORE = 4000 // Captions can precede the matching sound by a few seconds.
const TURN_GAP = 1200
const CATCH_UP = 1500 // Speech this close to the last translation may still be untranslated.
const KEEP = 20_000

const scripts: Partial<Record<Language, RegExp>> = {
  zh: /\p{sc=Han}/gu, ja: /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/gu,
  ko: /\p{sc=Hangul}/gu, hi: /\p{sc=Devanagari}/gu, ar: /\p{sc=Arabic}/gu,
}
const kana = /[\p{sc=Hiragana}\p{sc=Katakana}]/u
const dense = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u
const letter = /[\p{L}\p{N}\p{M}]/u
const fold = (text: string) => text.normalize('NFKC').toLowerCase()
const letters = (text: string) => [...text].filter(c => letter.test(c))

const script = (code: Language) => code === 'ja' ? 'zh' : scripts[code] ? code : 'latin'

// How many letters may belong to the other person. Different scripts are counted
// letter by letter: transcripts can join two voices without even a space.
export function lettersFromOther(text: string, [mine, theirs]: Pair) {
  if (script(mine) !== script(theirs)) return text.match(scripts[theirs] ?? /\p{sc=Latin}/gu)?.length ?? 0
  // Judge short pieces, so one speaker's sentence cannot mask the other's.
  const pieces = text.match(/(?:[^\s.!?。！？,，、]+[\s.!?。！？,，、]*){1,7}/gu) ?? []
  return pieces.filter(piece => {
    if (script(mine) === 'zh') return mine === 'ja' ? !kana.test(piece) : kana.test(piece) || letters(piece).length < 4
    const scores = detectAll(piece, { only: [mine, theirs] })
    const score = (code: Language) => scores.find(s => s.lang === code)?.accuracy ?? 0
    return score(mine) <= score(theirs)
  }).reduce((sum, piece) => sum + letters(piece).length, 0)
}

type Fragment = { text: string, at: number }

// The host's loudspeaker is audible to its own microphone. The session that
// translates the other person would then translate our translation back again.
// Hold that output only when everything new it heard was the loudspeaker or the
// listener. Any doubt lets it through: an echo is better than a lost sentence.
export class EchoGuard {
  private said: Fragment[] = []
  private heard: (Fragment & { near: boolean })[] = []
  private playing = -Infinity
  private spoke = -Infinity
  private from = -Infinity
  private held = false

  constructor(private pair: Pair) {}

  caption(text: string, at: number) {
    this.said = [...this.said.filter(f => f.at > at - KEEP), { text, at }]
  }
  played(at: number) { this.playing = at }
  hear(text: string, at: number) {
    this.heard = [...this.heard.filter(f => f.at > at - KEEP), { text, at, near: at < this.playing + TAIL }]
  }

  get holding() { return this.held }

  // Called for each audible frame or caption translated for the listener.
  hold(at: number) {
    if (at - this.spoke > TURN_GAP) this.from = this.spoke - CATCH_UP
    this.spoke = at
    return this.held = this.onlyEcho()
  }

  private onlyEcho() {
    const heard = this.heard.filter(f => f.at >= this.from)
    const first = heard.find(f => f.near)
    if (!first) return false
    const said = letters(fold(this.said.filter(f => f.at > first.at - PLAYED_BEFORE).map(f => f.text).join(''))).join('')
    const chars = heard.flatMap(f => [...fold(f.text)].map(c => ({ c, near: f.near, echo: false })))
    const words = chars.filter(({ c }) => letter.test(c))
    for (let i = 0; i < words.length; i++) {
      const needed = dense.test(words[i]!.c) ? 4 : 7
      const run = words.slice(i, i + needed)
      if (run.length === needed && run.every(x => x.near) && said.includes(run.map(x => x.c).join(''))) for (const x of run) x.echo = true
    }
    const matched = words.filter(x => x.echo).length
    if (!matched) return false
    const rest = chars.map(x => x.echo ? '\n' : x.c).join('').split('\n')
    const other = rest.reduce((sum, part) => sum + lettersFromOther(part, this.pair), 0)
    return other <= matched * 0.6
  }
}
