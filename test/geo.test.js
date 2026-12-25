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
    if (typeof value === 'string') {
      const size = Buffer.byteLength(value) // 29 and over is written as 29 plus one more byte
      return Buffer.concat([Buffer.from(size < 29 ? [0x40 | size] : [0x40 | 29, size - 29]), Buffer.from(value)])
    }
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

// One record with the fields of both databases, so the same bytes can stand in for either file.
const place = (city, latitude) => ({
  city: { names: { en: city } },
  country: { iso_code: 'GB', names: { en: 'United Kingdom' } },
  location: { latitude, longitude: -0.125 },
  autonomous_system_number: 64500,
  autonomous_system_organization: `${city} Net`,
})
const london = { lat: 51.5, lon: -0.125, city: 'London', country: 'United Kingdom', countryCode: 'GB' }
const londonNet = { org: 'London Net', asn: 64500 }
const databases = ['dbip-asn-lite.mmdb', 'dbip-city-lite.mmdb']
const gz = (bytes, status = 200) => new Response(status === 200 ? gzipSync(bytes) : 'no', { status })
const cache = () => mkdtempSync(join(tmpdir(), 'netglobe-geo-'))
const DAY = 24 * 60 * 60 * 1000

// A cache that already holds both databases, good and `days` old.
function cacheWithDatabase(days) {
  const cacheDir = cache()
  const files = databases.map(name => join(cacheDir, name))
  const then = new Date(Date.now() - days * DAY)
  for (const file of files) {
    writeFileSync(file, mmdb(place('London', 51.5)))
    utimesSync(file, then, then)
  }
  return { cacheDir, files }
}

test('a first run downloads, checks and installs both databases', async () => {
  const cacheDir = cache()
  const body = gzipSync(mmdb(place('London', 51.5)))
  const geo = createGeo({ cacheDir, fetch: async () => new Response(body, { headers: { 'content-length': String(body.length) } }) })
  assert.deepEqual(geo.status(), { geo: 'downloading', geoProgress: null, geoMessage: null })
  assert.equal(geo.lookup('8.8.8.8'), null)
  assert.equal(geo.org('8.8.8.8'), null)
  await geo.ensure()
  assert.deepEqual(geo.status(), { geo: 'ready', geoProgress: null, geoMessage: null })
  assert.deepEqual(geo.lookup('8.8.8.8'), london)
  assert.deepEqual(geo.org('8.8.8.8'), londonNet)
  assert.equal(geo.lookup('200.1.1.1'), null) // not in the database
  assert.equal(geo.org('200.1.1.1'), null)
  assert.deepEqual(readdirSync(cacheDir).sort(), databases)
})

test('a 404 for this month falls back to last month', async () => {
  const urls = []
  const thisMonth = new Date().toISOString().slice(0, 7)
  const geo = createGeo({
    cacheDir: cache(),
    fetch: async url => {
      urls.push(url)
      return url.includes(thisMonth) ? gz('', 404) : gz(mmdb(place('London', 51.5)))
    },
  })
  await geo.ensure()
  assert.equal(geo.status().geo, 'ready')
  assert.deepEqual(geo.org('8.8.8.8'), londonNet)
  for (const name of ['dbip-city-lite', 'dbip-asn-lite']) {
    const months = urls.map(url => new RegExp(`^https://download\\.db-ip\\.com/free/${name}-(\\d{4})-(\\d{2})\\.mmdb\\.gz$`).exec(url)).filter(Boolean)
    assert.equal(months.length, 2, urls.join(' '))
    const index = m => Number(m[1]) * 12 + Number(m[2])
    assert.equal(index(months[0]) - index(months[1]), 1)
    assert.equal(`${months[0][1]}-${months[0][2]}`, thisMonth)
  }
})

test('a fresh database is used without any request', async () => {
  const { cacheDir } = cacheWithDatabase(29)
  const geo = createGeo({ cacheDir, fetch: async () => assert.fail('no download expected') })
  await geo.ensure()
  assert.deepEqual(geo.lookup('8.8.8.8'), london)
  assert.deepEqual(geo.org('8.8.8.8'), londonNet)
})

test('a database over 30 days old is replaced by a good download', async () => {
  const { cacheDir } = cacheWithDatabase(31)
  const geo = createGeo({ cacheDir, fetch: async () => gz(mmdb(place('Leeds', 53.8))) })
  await geo.ensure()
  assert.equal(geo.lookup('8.8.8.8').city, 'Leeds')
  assert.equal(geo.org('8.8.8.8').org, 'Leeds Net')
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
    const { cacheDir, files } = cacheWithDatabase(31)
    const before = files.map(file => readFileSync(file))
    const geo = createGeo({ cacheDir, fetch: async () => respond() })
    await geo.ensure()
    assert.deepEqual(files.map(file => readFileSync(file)), before)
    assert.deepEqual(readdirSync(cacheDir).sort(), databases) // no half-written file left behind
    assert.deepEqual(geo.status(), { geo: 'ready', geoProgress: null, geoMessage: null })
    assert.deepEqual(geo.lookup('8.8.8.8'), london)
    assert.deepEqual(geo.org('8.8.8.8'), londonNet)
  })

  test(`${what} with no database yet leaves none, and says why`, async () => {
    const cacheDir = cache()
    const geo = createGeo({ cacheDir, fetch: async () => respond() })
    await geo.ensure()
    assert.deepEqual(readdirSync(cacheDir), [])
    assert.equal(geo.status().geo, 'unavailable')
    assert.match(geo.status().geoMessage, /^Could not download the location database: ./)
    assert.equal(geo.lookup('8.8.8.8'), null)
    assert.equal(geo.org('8.8.8.8'), null)
  })
}

test('a missing owner database costs the owner name only', async () => {
  const geo = createGeo({ cacheDir: cache(), fetch: async url => (url.includes('asn') ? gz('', 500) : gz(mmdb(place('London', 51.5)))) })
  await geo.ensure()
  assert.deepEqual(geo.status(), { geo: 'ready', geoProgress: null, geoMessage: null })
  assert.deepEqual(geo.lookup('8.8.8.8'), london)
  assert.equal(geo.org('8.8.8.8'), null)
})
