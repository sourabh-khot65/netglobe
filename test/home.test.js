import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHome } from '../src/home.js'

const london = { lat: 51.5, lon: -0.125, city: 'London', country: 'United Kingdom', countryCode: 'GB' }

test('home is the public address placed by the database, once the database is there', async () => {
  let ready = false
  const asked = []
  const geo = { lookup: addr => (asked.push(addr), ready ? london : null) }
  const home = createHome({ geo, fetch: async () => new Response('203.0.113.7\n') })
  await home.ready
  assert.equal(home.get(), null)
  ready = true
  assert.deepEqual(home.get(), { lat: 51.5, lon: -0.125, city: 'London', country: 'United Kingdom' })
  assert.deepEqual(asked, ['203.0.113.7', '203.0.113.7'])
})

test('no home when the lookup fails or answers something that is not an address', async () => {
  const geo = { lookup: () => assert.fail('nothing to look up') }
  for (const fetch of [async () => { throw new Error('offline') }, async () => new Response('<html>'), async () => new Response('1.2.3.4', { status: 500 })]) {
    const home = createHome({ geo, fetch })
    await home.ready
    assert.equal(home.get(), null)
  }
})
