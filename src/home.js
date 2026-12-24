import { isIP } from 'node:net'

// One request, once: this machine's public address. The offline database then places it.
export function createHome({ geo, fetch = globalThis.fetch }) {
  let ip = null
  let home = null
  const ready = (async () => {
    const res = await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(5000) })
    const text = res.ok ? (await res.text()).trim() : ''
    if (isIP(text)) ip = text
  })().catch(() => {}) // no position: the dashboard asks the user to click the globe

  return {
    ready,
    // The database may still be downloading when the address arrives, so look it up when asked.
    get() {
      const found = !home && ip && geo.lookup(ip)
      if (found) home = { lat: found.lat, lon: found.lon, city: found.city, country: found.country }
      return home
    },
  }
}
