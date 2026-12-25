import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { commands, parse } from '../src/collectors/win32.js'

const read = name => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
const result = parse([read('win32-netstat.txt'), read('win32-tasklist.csv')])
const to = (addr, port) => result.connections.find(c => c.remoteAddr === addr && c.remotePort === port)

test('the commands are netstat and tasklist with fixed arguments', () => {
  assert.deepEqual(commands, [
    { file: 'netstat', args: ['-ano'] },
    { file: 'tasklist', args: ['/fo', 'csv', '/nh'], optional: true },
  ])
})

test('the fixture gives its connections, with no byte counts', () => {
  assert.deepEqual(
    result.connections.map(c => `${c.process}/${c.pid} ${c.proto}${c.family} ${c.localAddr}:${c.localPort} > ${c.remoteAddr}:${c.remotePort} ${c.state} ${c.bytesIn}/${c.bytesOut} ${c.scope}`),
    [
      'chrome.exe/4321 tcp4 192.168.1.5:50123 > 203.0.113.34:443 established null/null public',
      'System Idle Process/0 tcp4 192.168.1.5:50124 > 198.51.100.7:443 time-wait null/null public',
      'chrome.exe/4321 tcp4 192.168.1.5:50125 > 203.0.113.35:80 syn-sent null/null public',
      'My App, Pro.exe/5120 tcp4 127.0.0.1:49670 > 127.0.0.1:49671 established null/null loopback',
      'chrome.exe/4321 tcp6 2001:db8::1:50126 > 2001:db8:ffff::2:443 established null/null public',
      'System/4 tcp6 fe80::1:50127 > fe80::2:445 established null/null link-local',
      'chrome.exe/4321 tcp4 192.168.1.5:50128 > 203.0.113.36:443 hergestellt null/null public',
    ],
  )
})

test('IPv6 brackets and the %12 zone are handled', () => {
  const c = to('fe80::2', 445)
  assert.deepEqual([c.family, c.localAddr, c.localPort, c.scope], [6, 'fe80::1', 50127, 'link-local'])
  assert.equal(to('2001:db8:ffff::2', 443).localAddr, '2001:db8::1')
})

test('a state word in another language passes through lower-cased', () => {
  assert.equal(to('203.0.113.36', 443).state, 'hergestellt')
})

test('pid 5120 maps to the name with a comma', () => {
  assert.equal(to('127.0.0.1', 49671).process, 'My App, Pro.exe')
})

test('UDP *:* rows and LISTENING rows count as listening', () => {
  assert.equal(result.listening, 4)
  assert.equal(result.connections.some(c => c.proto === 'udp'), false)
})

test('headings are not counted as bad lines, the nonsense row is', () => {
  assert.equal(result.skipped, 1)
})

test('a pid missing from tasklist gives a null name', () => {
  assert.equal(parse([read('win32-netstat.txt'), '']).connections[0].process, null)
})
