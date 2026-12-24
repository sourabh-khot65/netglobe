import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { createGeo } from '../src/geo.js'

// A complete, tiny MaxMind database: every address in 0.0.0.0/1 maps to `record`.
function mmdb(record) {
  const encode = value => {
    if (typeof value === 'string') return Buffer.concat([Buffer.from([0x40 | Buffer.byteLength(value)]), Buffer.from(value)])
    if (typeof value === 'number' && !Number.isInteger(value)) {
      const double = Buffer.alloc(9)
      double[0] = 0x68
      double.writeDoubleBE(value, 1)
      return double
    }
    if (typeof value === 'number') {
      const uint32 = Buffer.alloc(5)
      uint32[0] = 0xc4
      uint32.writeUInt32BE(value, 1)
      return uint32
    }
    if (Array.isArray(value)) return Buffer.concat([Buffer.from([value.length, 4]), ...value.map(encode)])
    const entries = Object.entries(value)
    return Buffer.concat([Buffer.from([0xe0 | entries.length]), ...entries.flatMap(([k, v]) => [encode(k), encode(v)])])
  }
  const metadata = {
    binary_format_major_version: 2, binary_format_minor_version: 0, build_epoch: 1, database_type: 'Test',
    description: { en: 'test' }, ip_version: 4, languages: ['en'], node_count: 1, record_size: 24,
  }
  return Buffer.concat([
    Buffer.from([0, 0, 17, 0, 0, 1]), // one node: first bit 0 -> the record, first bit 1 -> not found
    Buffer.alloc(16),
    encode(record),
    Buffer.from('abcdef4d61784d696e642e636f6d', 'hex'),
    encode(metadata),
  ])
}

const place = (city, latitude) => ({
  city: { names: { en: city } },
  country: { iso_code: 'GB', names: { en: 'United Kingdom' } },
  location: { latitude, longitude: -0.125 },
})
const london = { lat: 51.5, lon: -0.125, city: 'London', country: 'United Kingdom', countryCode: 'GB' }
const gz = (bytes, status = 200) => new Response(status === 200 ? gzipSync(bytes) : 'no', { status })
const cache = () => mkdtempSync(join(tmpdir(), 'netglobe-geo-'))
const DAY = 24 * 60 * 60 * 1000

// A cache that already holds a good database, `days` old.
function cacheWithDatabase(days) {
  const cacheDir = cache()
  const file = join(cacheDir, 'dbip-city-lite.mmdb')
  writeFileSync(file, mmdb(place('London', 51.5)))
  const then = new Date(Date.now() - days * DAY)
  utimesSync(file, then, then)
  return { cacheDir, file }
}

test('a first run downloads, checks and installs the database', async () => {
  const cacheDir = cache()
  const body = gzipSync(mmdb(place('London', 51.5)))
  const geo = createGeo({ cacheDir, fetch: async () => new Response(body, { headers: { 'content-length': String(body.length) } }) })
  assert.deepEqual(geo.status(), { geo: 'downloading', geoProgress: null, geoMessage: null })
  assert.equal(geo.lookup('8.8.8.8'), null)
  await geo.ensure()
  assert.deepEqual(geo.status(), { geo: 'ready', geoProgress: null, geoMessage: null })
  assert.deepEqual(geo.lookup('8.8.8.8'), london)
  assert.equal(geo.lookup('200.1.1.1'), null) // not in the database
  assert.deepEqual(readdirSync(cacheDir), ['dbip-city-lite.mmdb'])
})

test('a 404 for this month falls back to last month', async () => {
  const urls = []
  const geo = createGeo({
    cacheDir: cache(),
    fetch: async url => {
      urls.push(url)
      return urls.length === 1 ? gz('', 404) : gz(mmdb(place('London', 51.5)))
    },
  })
  await geo.ensure()
  assert.equal(geo.status().geo, 'ready')
  const months = urls.map(url => /^https:\/\/download\.db-ip\.com\/free\/dbip-city-lite-(\d{4})-(\d{2})\.mmdb\.gz$/.exec(url))
  assert.ok(months[0] && months[1], urls.join(' '))
  const index = m => Number(m[1]) * 12 + Number(m[2])
  assert.equal(index(months[0]) - index(months[1]), 1)
  const today = new Date()
  assert.equal(`${months[0][1]}-${months[0][2]}`, today.toISOString().slice(0, 7))
})

test('a fresh database is used without any request', async () => {
  const { cacheDir } = cacheWithDatabase(29)
  const geo = createGeo({ cacheDir, fetch: async () => assert.fail('no download expected') })
  await geo.ensure()
  assert.deepEqual(geo.lookup('8.8.8.8'), london)
})

test('a database over 30 days old is replaced by a good download', async () => {
  const { cacheDir } = cacheWithDatabase(31)
  const geo = createGeo({ cacheDir, fetch: async () => gz(mmdb(place('Leeds', 53.8))) })
  await geo.ensure()
  assert.equal(geo.lookup('8.8.8.8').city, 'Leeds')
})

const badDownloads = {
  'a truncated download': () => new Response(gzipSync(mmdb(place('Leeds', 53.8))).subarray(0, 40)),
  'a download that is not a database': () => gz(Buffer.from('<html>captive portal</html>'.repeat(50))),
  'a download that is not gzip': () => new Response('<html>captive portal</html>'),
  'a database cut short before it was packed': () => gz(mmdb(place('Leeds', 53.8)).subarray(0, 30)),
  'a server error': () => gz('', 500),
  'no network': () => Promise.reject(new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND download.db-ip.com') })),
}

for (const [what, respond] of Object.entries(badDownloads)) {
  test(`${what} never replaces a good database`, async () => {
    const { cacheDir, file } = cacheWithDatabase(31)
    const before = readFileSync(file)
    const geo = createGeo({ cacheDir, fetch: async () => respond() })
    await geo.ensure()
    assert.deepEqual(readFileSync(file), before)
    assert.deepEqual(readdirSync(cacheDir), ['dbip-city-lite.mmdb']) // no half-written file left behind
    assert.deepEqual(geo.status(), { geo: 'ready', geoProgress: null, geoMessage: null })
    assert.deepEqual(geo.lookup('8.8.8.8'), london)
  })

  test(`${what} with no database yet leaves none, and says why`, async () => {
    const cacheDir = cache()
    const geo = createGeo({ cacheDir, fetch: async () => respond() })
    await geo.ensure()
    assert.deepEqual(readdirSync(cacheDir), [])
    assert.equal(geo.status().geo, 'unavailable')
    assert.match(geo.status().geoMessage, /^Could not download the location database: ./)
    assert.equal(geo.lookup('8.8.8.8'), null)
  })
}
