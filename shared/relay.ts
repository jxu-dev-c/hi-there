import type { DeviceRole, Mode, Pair } from './protocol.js'

export interface Grant {
  room: string
  role: DeviceRole
  proof: string
}
export type Access = { grant: Grant, mode: Mode, pair: Pair, ticket?: string, authorizeMic?: boolean }
export type PendingInvite = { ticket: string, pickup: string, mode: 'pocket', pair: Pair }
