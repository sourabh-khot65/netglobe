import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { commands, parse } from '../src/collectors/linux.js'

const read = name => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
const oneLine = parse([read('linux-ss-tcp-oneline.txt'), read('linux-ss-udp.txt')])
const twoLine = parse([read('linux-ss-tcp-multiline.txt'), ''])
const to = (addr, port) => oneLine.connections.find(c => c.remoteAddr === addr && c.remotePort === port)

test('the commands are ss for TCP with -i, and ss for UDP', () => {
  assert.equal(commands.length, 2)
  for (const c of commands) assert.equal(c.file, 'ss')
  assert.ok(commands[0].args.includes('-t') && commands[0].args.includes('-i'))
  assert.ok(commands[1].args.includes('-u'))
})

test('one-line and two-line output give equal rows', () => {
  assert.equal(twoLine.connections.length, 2)
  assert.equal(twoLine.skipped, 0)
  for (const c of twoLine.connections) assert.deepEqual(c, oneLine.connections.find(o => o.id === c.id))
})

test('the one-line fixture gives its connections', () => {
  assert.deepEqual(
    oneLine.connections.map(c => `${c.process}/${c.pid} ${c.proto}${c.family} ${c.localAddr}:${c.localPort} > ${c.remoteAddr}:${c.remotePort} ${c.state} ${c.bytesIn}/${c.bytesOut} ${c.scope}`),
    [
      'nc/20 tcp4 172.17.0.4:34217 > 203.0.113.154:80 established 0/1 public',
      'null/null tcp4 172.17.0.4:41036 > 198.51.100.132:443 time-wait 0/0 public',
      'nc/17 tcp4 127.0.0.1:33051 > 127.0.0.1:9000 close-wait 1/1 loopback',
      'nc/13 tcp4 127.0.0.1:9000 > 127.0.0.1:33051 fin-wait-2 0/1 loopback',
      'curl/31 tcp6 2001:db8::5:50000 > 2001:db8:ffff::1:443 established 904211/5120 public',
      'chrome/40 udp4 172.17.0.4:40000 > 203.0.113.9:443 null null/null public',
    ],
  )
})

test('bytes_acked is out and bytes_received is in; the first of several users is taken', () => {
  const c = to('2001:db8:ffff::1', 443)
  assert.deepEqual([c.bytesOut, c.bytesIn, c.process, c.pid], [5120, 904211, 'curl', 31])
})

test('[::ffff:127.0.0.1] rows are loopback, family 4', () => {
  const c = to('127.0.0.1', 33051)
  assert.deepEqual([c.scope, c.family, c.localAddr], ['loopback', 4, '127.0.0.1'])
})

test('UDP rows have null bytes and no state', () => {
  const c = to('203.0.113.9', 443)
  assert.deepEqual([c.proto, c.bytesIn, c.bytesOut, c.state, c.service], ['udp', null, null, null, 'HTTPS (QUIC)'])
})

test('listening sockets are counted and garbage is skipped', () => {
  assert.equal(oneLine.listening, 3) // TCP LISTEN and two unconnected UDP sockets
  assert.equal(oneLine.skipped, 1)
})

test('a zone id after the bracket is dropped', () => {
  const { connections } = parse(['ESTAB 0 0 [fe80::1]%eth0.100:546 [fe80::2]%eth0.100:547\n', ''])
  assert.deepEqual([connections[0].localAddr, connections[0].remoteAddr, connections[0].remotePort, connections[0].scope], ['fe80::1', 'fe80::2', 547, 'link-local'])
})
