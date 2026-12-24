import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { commands, parse } from '../src/collectors/darwin.js'

const fixture = readFileSync(new URL('./fixtures/darwin-nettop.csv', import.meta.url), 'utf8')
const result = parse([fixture])
const to = (addr, port) => result.connections.find(c => c.remoteAddr === addr && c.remotePort === port)

test('the command is nettop with fixed arguments', () => {
  assert.deepEqual(commands, [{ file: 'nettop', args: ['-L', '1', '-n', '-x', '-J', 'bytes_in,bytes_out,state'] }])
})

test('the fixture gives its connections', () => {
  assert.deepEqual(
    result.connections.map(c => `${c.process}/${c.pid} ${c.proto}${c.family} ${c.localAddr}:${c.localPort} > ${c.remoteAddr}:${c.remotePort} ${c.state} ${c.bytesIn}/${c.bytesOut} ${c.scope} ${c.service}`),
    [
      'Google Chrome H/1503 tcp4 10.0.0.20:52100 > 203.0.113.10:443 established 700000/80000 public HTTPS',
      'Google Chrome H/1503 tcp6 2001:db8:1:2:c5a6:6564:158d:1a3:59382 > 2001:db8:ffff::365:7ea3:443 established 10183/3760 public HTTPS',
      'Google Chrome H/1503 udp4 10.0.0.20:57404 > 198.51.100.34:443 null 6438/5168 public HTTPS (QUIC)',
      'Google Chrome H/1503 udp6 2001:db8:1:2:c5a6:6564:158d:1a3:62304 > 2001:db8:abcd::10:443 null 95724/1283 public HTTPS (QUIC)',
      'Google Chrome H/1503 tcp4 10.0.0.20:52101 > 203.0.113.11:443 close-wait 1/2 public HTTPS',
      '2.1.158/60412 tcp4 10.0.0.20:52200 > 192.0.2.77:443 established 5000/7000 public HTTPS',
      'my app, v2/777 tcp4 10.0.0.20:52300 > 10.0.0.1:53 established 10/20 private DNS',
      'my app, v2/777 tcp4 127.0.0.1:52400 > 127.0.0.1:8021 established 100/100 loopback null',
      'my app, v2/777 udp6 fe80::1:123 > fe80::2:123 null 48/48 link-local NTP',
    ],
  )
})

test('ids are proto|local|remote|pid and unique', () => {
  assert.equal(to('203.0.113.10', 443).id, 'tcp|10.0.0.20:52100|203.0.113.10:443|1503')
  assert.equal(new Set(result.connections.map(c => c.id)).size, result.connections.length)
})

test('process names with dots, spaces and commas keep the full name and pid', () => {
  assert.deepEqual([to('192.0.2.77', 443).process, to('192.0.2.77', 443).pid], ['2.1.158', 60412])
  assert.deepEqual([to('10.0.0.1', 53).process, to('10.0.0.1', 53).pid], ['my app, v2', 777])
})

test('IPv6 addr.port is split at the last dot', () => {
  const c = to('2001:db8:ffff::365:7ea3', 443)
  assert.deepEqual([c.family, c.localAddr, c.localPort], [6, '2001:db8:1:2:c5a6:6564:158d:1a3', 59382])
})

test('the garbage line and the notaport row are skipped and counted', () => {
  assert.equal(result.skipped, 2)
  assert.equal(result.connections.some(c => c.localPort === 0 || Number.isNaN(c.localPort)), false)
})

test('Listen rows and rows with no remote end count as listening', () => {
  assert.equal(result.listening, 9)
})

test('a process row that cannot be read does not lend the previous pid to its sockets', () => {
  const text = 'good.1,,0,0,\nbroken row,,0,0,\ntcp4 10.0.0.2:5000<->203.0.113.1:443,Established,1,1,\n'
  const { connections, skipped } = parse([text])
  assert.deepEqual([connections[0].pid, connections[0].process, skipped], [null, null, 1])
})

test('a quic row (real nettop prints them) is a UDP connection', () => {
  const text = 'Chrome.9,,0,0,\nquic6 2001:db8::5.50000<->2001:db8:ffff::1.443,,9889,10186,\n'
  const { connections, skipped } = parse([text])
  const c = connections[0]
  assert.deepEqual([c.proto, c.family, c.state, c.service, c.bytesIn, c.bytesOut, skipped], ['udp', 6, null, 'HTTPS (QUIC)', 9889, 10186, 0])
})

test('empty output gives nothing', () => {
  assert.deepEqual(parse(['']), { connections: [], listening: 0, skipped: 0 })
})
