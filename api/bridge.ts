import { getCache } from '@vercel/functions'
import { cloud } from '../server/cloud.js'
import { googleConfig } from '../server/google.js'

export default {
  async fetch(request: Request) {
    try {
      return await cloud(request, {
        google: googleConfig(),
        secret: process.env.HI_THERE_SECRET || '',
        password: process.env.HI_THERE_PASSWORD?.trim(),
        key: process.env.OPENAI_API_KEY || '',
        admin: process.env.OPENAI_ADMIN_KEY?.trim(),
        cache: getCache({ namespace: 'hi-there-v1' }),
      })
    } catch {
      return Response.json({ code: 'unavailable' }, { status: 503, headers: { 'cache-control': 'no-store' } })
    }
  },
}
