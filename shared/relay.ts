import type { DeviceRole, Pair } from './protocol.js'

export interface Grant {
  room: string
  role: DeviceRole
  proof: string
}
export type Access = { grant: Grant, mode: 'pocket', pair: Pair, ticket?: string }
