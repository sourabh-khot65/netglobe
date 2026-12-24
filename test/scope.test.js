import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classify } from '../src/scope.js'

const table = [
  // input, scope, family, normalised address
  ['10.0.0.1', 'private', 4, '10.0.0.1'],
  ['172.16.0.1', 'private', 4, '172.16.0.1'],
  ['172.32.0.1', 'public', 4, '172.32.0.1'],
  ['192.168.1.1', 'private', 4, '192.168.1.1'],
  ['127.0.0.1', 'loopback', 4, '127.0.0.1'],
  ['169.254.1.1', 'link-local', 4, '169.254.1.1'],
  ['100.64.0.1', 'cgnat', 4, '100.64.0.1'],
  ['100.128.0.1', 'public', 4, '100.128.0.1'],
  ['224.0.0.251', 'multicast', 4, '224.0.0.251'],
  ['255.255.255.255', 'multicast', 4, '255.255.255.255'],
  ['0.0.0.0', 'unspecified', 4, '0.0.0.0'],
  ['8.8.8.8', 'public', 4, '8.8.8.8'],
  ['::1', 'loopback', 6, '::1'],
  ['fe80::1%en0', 'link-local', 6, 'fe80::1'],
  ['fe80::1%12', 'link-local', 6, 'fe80::1'],
  ['fc00::1', 'private', 6, 'fc00::1'],
  ['fd12:3456::1', 'private', 6, 'fd12:3456::1'],
  ['ff02::fb', 'multicast', 6, 'ff02::fb'],
  ['::', 'unspecified', 6, '::'],
  ['::ffff:10.0.0.1', 'private', 4, '10.0.0.1'],
  ['::ffff:127.0.0.1', 'loopback', 4, '127.0.0.1'],
  ['::FFFF:7F00:1', 'loopback', 4, '127.0.0.1'],
  ['0:0:0:0:0:ffff:808:808', 'public', 4, '8.8.8.8'],
  ['2606:4700::1111', 'public', 6, '2606:4700::1111'],
  ['2606:4700:0:0:0:0:0:1111', 'public', 6, '2606:4700::1111'],
]

for (const [input, scope, family, addr] of table) {
  test(`${input} is ${scope}`, () => {
    assert.deepEqual(classify(input), { scope, family, addr })
  })
}

test('text that is not an address gives null', () => {
  for (const input of ['', '*', 'example.com', '1.2.3', '1.2.3.4.5', 'fe80::zz']) assert.equal(classify(input), null, input)
})
