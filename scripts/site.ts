import { existsSync, readFileSync } from 'node:fs'

// `npm run deploy` saves the address of this copy here. Add one origin per line
// when the same deployment has several domains.
export function sites(given = process.argv.slice(2).filter(arg => arg.startsWith('https://'))) {
  const saved = existsSync('.local/site') ? readFileSync('.local/site', 'utf8').split(/\s+/).filter(Boolean) : []
  const list = given.length ? given : saved
  if (!list.length) throw Error('Run npm run deploy first, or pass the HTTPS origin of your deployment.')
  return list.map(value => {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.pathname !== '/' || url.username || url.password || url.search || url.hash) {
      throw Error('Pass the HTTPS origin of your own production deployment')
    }
    return url.origin
  })
}
