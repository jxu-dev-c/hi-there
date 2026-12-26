import type { Pair } from './protocol.js'

export interface Grant {
  room: string
  role: 'host' | 'guest'
  expires: number
  proof: string
}
export type Access = { grant: Grant, pair: Pair, ticket?: string }
