import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { test } from 'node:test'
import { createNames } from '../src/names.js'

test('names are cached, at most 5 lookups run at once, and a failure is just no name', async () => {
  const pending = []
  const asked = []
  let most = 0
  const names = createNames({
    reverse: addr =>
      new Promise((resolve, reject) => {
        asked.push(addr)
        pending.push(() => (addr === '192.0.2.3' ? reject(new Error('ENOTFOUND')) : resolve([`host-${addr}`, 'other'])))
        most = Math.max(most, pending.length)
      }),
  })
  const addrs = Array.from({ length: 12 }, (_, i) => `192.0.2.${i}`)
  for (const addr of addrs) assert.equal(names.lookup(addr), null)
  for (const addr of addrs) names.lookup(addr) // asking again does not look up again

  while (asked.length < 12 || pending.length) {
    await turn()
    pending.shift()?.()
  }
  await turn()
  assert.equal(most, 5)
  assert.equal(asked.length, 12)
  assert.equal(names.lookup('192.0.2.0'), 'host-192.0.2.0')
  assert.equal(names.lookup('192.0.2.11'), 'host-192.0.2.11')
  assert.equal(names.lookup('192.0.2.3'), null)
  assert.equal(asked.length, 12)
})
