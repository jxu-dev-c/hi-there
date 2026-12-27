import { standalone } from './standalone'

// The hosted app talks to its own server. The web edition has none and calls
// OpenAI from this device with the visitor's own key.
export const api: (path: string, init?: RequestInit) => Promise<Response> =
  import.meta.env.MODE === 'static' ? standalone : (path, init) => fetch('/api/' + path, init)
