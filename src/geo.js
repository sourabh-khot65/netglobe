import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'
import maxmind from 'maxmind'

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
const DOWNLOAD_LIMIT_MS = 15 * 60 * 1000

function defaultCacheDir() {
  const { env, platform } = process
  if (env.NETGLOBE_CACHE_DIR) return env.NETGLOBE_CACHE_DIR
  if (platform === 'darwin') return join(homedir(), 'Library', 'Caches', 'netglobe')
  if (platform === 'win32') return join(env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'netglobe', 'Cache')
  return join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'netglobe')
}

// This month's file, then last month's: DB-IP publishes a few days into the month.
function months() {
  const today = new Date()
  const name = date => date.toISOString().slice(0, 7)
  return [name(today), name(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1)))]
}

export function createGeo({ cacheDir = defaultCacheDir(), fetch = globalThis.fetch } = {}) {
  // One installed database: opened from the cache, downloaded when missing, refreshed when old.
  function database(name) {
    const file = join(cacheDir, `${name}.mmdb`)
    // One fixed name: a download that was killed leaves a file the next run overwrites.
    const temp = `${file}.download`
    const db = { reader: null, state: 'downloading', progress: null, message: null, ensure }
    let retryMs = 60 * 1000

    async function download() {
      await mkdir(cacheDir, { recursive: true })
      const signal = AbortSignal.timeout(DOWNLOAD_LIMIT_MS)
      let res
      for (const month of months()) {
        res = await fetch(`https://download.db-ip.com/free/${name}-${month}.mmdb.gz`, { signal })
        if (res.ok) break
        await res.body?.cancel()
      }
      if (!res.ok) throw new Error(`the download server answered ${res.status}`)
      const total = Number(res.headers.get('content-length'))
      let received = 0
      const counted = async function* (chunks) {
        for await (const chunk of chunks) {
          received += chunk.length
          if (total) db.progress = Math.min(received / total, 1)
          yield chunk
        }
      }
      try {
        await pipeline(Readable.fromWeb(res.body), counted, createGunzip(), createWriteStream(temp))
        const fresh = await maxmind.open(temp) // throws unless it is a complete database
        await rename(temp, file) // the good copy is only ever replaced by a checked one, in one step
        db.reader = fresh
      } finally {
        await rm(temp, { force: true })
      }
    }

    // Never rejects. After a failure it tries again by itself: 1 minute, doubling to 30.
    async function ensure() {
      try {
        if (!db.reader) {
          db.state = 'downloading'
          db.progress = null
          try {
            db.reader = await maxmind.open(file)
          } catch {
            // missing or damaged: download it
          }
        }
        if (db.reader) {
          db.state = 'ready'
          db.message = null
          if (Date.now() - (await stat(file)).mtimeMs < MAX_AGE_MS) return
        }
        await download()
        db.state = 'ready'
        db.message = null
      } catch (err) {
        // An old copy keeps working when its refresh fails.
        if (!db.reader) {
          db.state = 'unavailable'
          db.message = `Could not download the location database: ${err.cause?.message ?? err.message}`
        }
        setTimeout(ensure, retryMs).unref()
        retryMs = Math.min(retryMs * 2, 30 * 60 * 1000)
      }
    }

    return db
  }

  const city = database('dbip-city-lite')
  const owner = database('dbip-asn-lite')

  function get(db, addr) {
    try {
      return db.reader?.get(addr)
    } catch {
      // a damaged database must cost a location, not the whole app
    }
  }

  function lookup(addr) {
    const found = get(city, addr)
    if (!found?.location) return null
    return {
      lat: found.location.latitude,
      lon: found.location.longitude,
      city: found.city?.names?.en ?? null,
      country: found.country?.names?.en ?? null,
      countryCode: found.country?.iso_code ?? null,
    }
  }

  // Who runs the network the address is in.
  function org(addr) {
    const found = get(owner, addr)
    if (!found?.autonomous_system_organization) return null
    return { org: found.autonomous_system_organization, asn: found.autonomous_system_number ?? null }
  }

  // The owner database is an extra: without it connections only lose their owner name.
  const status = () => ({ geo: city.state, geoProgress: city.state === 'downloading' ? city.progress : null, geoMessage: city.message })
  const ensure = () => Promise.all([city.ensure(), owner.ensure()])

  return { lookup, org, status, ensure }
}
