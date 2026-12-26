import type { Mode, Pair } from './protocol.js'

export interface Grant {
  room: string
  role: 'host' | 'guest'
  proof: string
}
export type Access = { grant: Grant, mode: Mode, pair: Pair, ticket?: string }
