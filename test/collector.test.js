import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { createCollector } from '../src/collector.js'

const nettop = (bytesIn, bytesOut) =>
  `,state,bytes_in,bytes_out,\napp.7,,0,0,\ntcp4 10.0.0.2:5000<->203.0.113.1:443,Established,${bytesIn},${bytesOut},\n`

// The darwin collector also runs ps for app names; these tests script nettop only.
const nettopOnly = run => async file => (file === 'ps' ? '' : run(file))

// Runs a collector on a hand-moved clock until `until(snapshots)` is true.
async function collect(options, until) {
  const snapshots = []
  const collector = createCollector({ platform: 'darwin', intervalMs: 2, ...options, run: nettopOnly(options.run) })
  await new Promise(done => {
    collector.on('snapshot', s => {
      snapshots.push(s)
      if (until(snapshots)) done()
    })
    collector.start()
  })
  collector.stop()
  return snapshots
}

test('rates: first sight is 0, then bytes per second, and a counter that goes down is 0', async () => {
  const samples = [nettop(1000, 500), nettop(3000, 600), nettop(200, 100)]
  let clock = 0
  let calls = 0
  const run = async () => {
    clock += 1000 // each sample is one second after the last
    return samples[Math.min(calls++, samples.length - 1)]
  }
  const snapshots = await collect({ run, now: () => clock }, s => s.length === 3)
  const rates = snapshots.map(s => [s.connections[0].rateIn, s.connections[0].rateOut])
  assert.deepEqual(rates, [[0, 0], [2000, 100], [0, 0]])
  assert.deepEqual(snapshots[1].status, { collector: 'ok', message: null, stale: false, skippedLines: 0, bytes: 'all' })
  assert.equal(snapshots[1].platform, 'darwin')
  assert.equal(snapshots[1].ts, 2000)
})

test('rates are null when the OS gives no byte counts', async () => {
  const netstat = '  TCP    192.168.1.5:50123      203.0.113.34:443       ESTABLISHED     4321\r\n'
  const [first] = await collect({ platform: 'win32', run: async file => (file === 'netstat' ? netstat : '') }, s => s.length === 1)
  assert.deepEqual([first.connections[0].rateIn, first.connections[0].rateOut, first.status.bytes], [null, null, 'none'])
})

test('a failing run keeps the old connections as stale and is not retried inside the backoff', async () => {
  const clock = 0
  let calls = 0
  const run = async () => {
    if (++calls === 1) return nettop(1000, 500)
    throw new Error('nettop was not found on this system')
  }
  const snapshots = await collect({ run, now: () => clock }, s => s.length === 6)
  const [good, ...stale] = snapshots
  assert.equal(good.status.collector, 'ok')
  assert.equal(calls, 2) // five more ticks, none of them retried inside the 1 s backoff
  for (const s of stale) {
    assert.deepEqual(s.status, { collector: 'error', message: 'nettop was not found on this system', stale: true, skippedLines: 0, bytes: 'all' })
    assert.deepEqual(s.connections, good.connections)
  }
})

test('an optional command that fails costs its detail, not the sample', async () => {
  const collector = createCollector({
    platform: 'darwin',
    run: async file => {
      if (file === 'ps') throw new Error('ps failed: operation not permitted')
      return nettop(1, 1)
    },
  })
  const first = await new Promise(done => {
    collector.on('snapshot', done)
    collector.start()
  })
  collector.stop()
  assert.equal(first.status.collector, 'ok')
  assert.deepEqual(first.connections.map(c => c.process), ['app'])
})

test('the backoff ends and the collector recovers by itself', async () => {
  let clock = 0
  let calls = 0
  const run = async () => {
    if (++calls === 2) throw new Error('boom')
    return nettop(1000 * calls, 0)
  }
  const snapshots = await collect({ run, now: () => clock }, s => {
    if (s.at(-1).status.stale) clock += 500 // two stale ticks reach the 1 s backoff
    return s.length > 1 && !s.at(-1).status.stale
  })
  assert.equal(calls, 3)
  assert.deepEqual(snapshots.at(-1).status, { collector: 'ok', message: null, stale: false, skippedLines: 0, bytes: 'all' })
})

test('a slow run is never overlapped', async () => {
  let running = 0
  let most = 0
  let calls = 0
  const run = async () => {
    calls++
    most = Math.max(most, ++running)
    await sleep(30)
    running--
    return nettop(1, 1)
  }
  const snapshots = await collect({ run }, s => s.length >= 20)
  assert.equal(most, 1)
  assert.ok(calls < snapshots.length, `${calls} runs for ${snapshots.length} ticks`)
})

test('an unsupported platform says so and never runs anything', async () => {
  let calls = 0
  const [first] = await collect({ platform: 'sunos', run: async () => calls++ }, s => s.length === 1)
  assert.equal(first.status.collector, 'unsupported')
  assert.match(first.status.message, /sunos/)
  assert.deepEqual([first.connections, first.listening, calls], [[], 0, 0])
})
