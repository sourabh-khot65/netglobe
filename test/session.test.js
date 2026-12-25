import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSession } from '../public/session.js'

const conn = (id, bytesIn, bytesOut, scope = 'public', process = 'curl') => ({ id, bytesIn, bytesOut, scope, process })

test('session totals add only what each connection gained since it was first seen', () => {
  const add = createSession(c => c.process)
  // The first sight of a connection is its starting point: its lifetime total is not counted.
  assert.deepEqual(add([conn('a', 5000, 900)]), { down: 0, up: 0, apps: new Map() })
  let totals = add([conn('a', 5600, 1000), conn('b', 70000, 10)])
  assert.equal(totals.down, 600)
  assert.equal(totals.up, 100)
  // b was new in the last snapshot; a's count went down (a reused socket) and adds nothing.
  totals = add([conn('a', 100, 1000), conn('b', 70050, 10)])
  assert.equal(totals.down, 650)
  assert.equal(totals.up, 100)
  assert.deepEqual(totals.apps.get('curl'), [750, 0])
})

test('session totals keep local traffic out of the headline and skip missing byte counts', () => {
  const add = createSession(c => c.process)
  add([conn('l', 0, 0, 'loopback', 'node'), conn('n', null, null)])
  const totals = add([conn('l', 400, 100, 'loopback', 'node'), conn('n', null, null)])
  assert.equal(totals.down + totals.up, 0)
  assert.deepEqual(totals.apps.get('node'), [0, 500])
  assert.equal(totals.apps.has('curl'), false)
  // A connection that closed and came back under the same id starts again from its new count.
  add([])
  assert.deepEqual(add([conn('l', 9000, 0, 'loopback', 'node')]).apps.get('node'), [0, 500])
})
