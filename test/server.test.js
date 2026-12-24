import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createServer } from '../src/server.js'

// public/ sits inside a folder that also holds a file the server must never give out.
const outer = mkdtempSync(join(tmpdir(), 'netglobe-server-'))
const publicDir = join(outer, 'public')
mkdirSync(join(publicDir, 'vendor'), { recursive: true })
writeFileSync(join(outer, 'package.json'), 'SECRET')
writeFileSync(join(publicDir, 'index.html'), '<h1>globe</h1>')
writeFileSync(join(publicDir, 'vendor', 'lib.js'), 'let a')

const snapshot = { ts: 1, connections: [{ process: '<img src=x onerror=alert(1)>' }] }
const subscribers = new Set()
const server = createServer({
  publicDir,
  getSnapshot: () => snapshot,
  subscribe(send) {
    subscribers.add(send)
    return () => subscribers.delete(send)
  },
})

const traversals = [
  '/..%2f..%2fpackage.json',
  '/..%2fpackage.json',
  '/../package.json',
  '/%2e%2e/package.json',
  '/vendor/../../package.json',
  '/..%5cpackage.json',
  '/%00',
  '/vendor',
  '/missing.js',
  '/%E0%A4%A',
]

// Hands the request handler a request without a socket, because the sandbox may not allow listening.
function call({ method = 'GET', url = '/', host = 'localhost:4730' } = {}) {
  return new Promise(done => {
    const out = { status: 0, headers: {}, body: '' }
    const res = Object.assign(new EventEmitter(), {
      writableNeedDrain: false,
      writeHead(status, headers = {}) {
        out.status = status
        out.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
      },
      write(chunk) {
        out.body += chunk
        done(out) // an event stream never ends: answer with what has arrived
      },
      end(chunk = '') {
        out.body += chunk
        done(out)
      },
    })
    out.res = res
    server.emit('request', { method, url, headers: host === null ? {} : { host }, socket: { localPort: 4730 } }, res)
  })
}

test('/ serves index.html with the content security policy', async () => {
  const r = await call()
  assert.equal(r.status, 200)
  assert.equal(r.body, '<h1>globe</h1>')
  assert.match(r.headers['content-type'], /^text\/html/)
  assert.equal(r.headers['content-security-policy'], "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:")
})

test('other files are served by path with their type, for 127.0.0.1 too', async () => {
  const r = await call({ url: '/vendor/lib.js?v=1', host: '127.0.0.1:4730' })
  assert.deepEqual([r.status, r.body, r.headers['x-content-type-options']], [200, 'let a', 'nosniff'])
  assert.match(r.headers['content-type'], /^text\/javascript/)
})

test('a wrong Host is 403, whatever is asked for', async () => {
  for (const host of ['evil.example', 'evil.example:4730', 'localhost', 'localhost:9999', '127.0.0.1.evil.example:4730', '[::1]:4730', null]) {
    for (const url of ['/', '/events', '/vendor/lib.js']) {
      const r = await call({ host, url })
      assert.equal(r.status, 403, `${host} ${url}`)
      assert.equal(r.body, 'Forbidden')
    }
  }
})

test('traversal attempts are 404 and never file contents', async () => {
  for (const url of traversals) {
    const r = await call({ url })
    assert.ok(r.status === 404 || r.status === 400, `${url} gave ${r.status}`)
    assert.doesNotMatch(r.body, /SECRET/)
  }
  assert.equal((await call({ url: '/..%2f..%2fpackage.json' })).status, 404)
})

test('only GET and HEAD are allowed', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH']) {
    const r = await call({ method, url: '/events' })
    assert.deepEqual([r.status, r.headers.allow], [405, 'GET, HEAD'], method)
  }
  assert.equal((await call({ method: 'HEAD' })).status, 200)
})

test('/events sends a snapshot at once, then each one pushed, until the page goes away', async () => {
  const r = await call({ url: '/events' })
  assert.equal(r.status, 200)
  assert.equal(r.headers['content-type'], 'text/event-stream')
  assert.equal(r.body, `data: ${JSON.stringify(snapshot)}\n\n`)

  const [send] = subscribers
  send({ ts: 2 })
  assert.ok(r.body.endsWith('data: {"ts":2}\n\n'))

  r.res.writableNeedDrain = true // a reader that has fallen behind is not sent more
  send({ ts: 3 })
  assert.doesNotMatch(r.body, /"ts":3/)

  r.res.emit('close')
  assert.equal(subscribers.size, 0)
})

test('no response carries a CORS header', async () => {
  for (const request of [{}, { url: '/events' }, { url: '/vendor/lib.js' }, { url: '/missing' }, { host: 'evil.example' }, { method: 'POST' }]) {
    const r = await call(request)
    assert.deepEqual(Object.keys(r.headers).filter(name => name.startsWith('access-control-')), [])
  }
})

test('over a real socket: bound to 127.0.0.1, same answers', async t => {
  try {
    await new Promise((done, reject) => server.once('error', reject).listen(0, done))
  } catch (err) {
    if (err.code === 'EPERM' || err.code === 'EACCES') return t.skip('this sandbox does not allow listening on a port')
    throw err
  }
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const { address, port } = server.address()
  assert.equal(address, '127.0.0.1')

  // http.request sends the path as written, so ".." reaches the server.
  const get = (path, headers = {}, method = 'GET') =>
    new Promise((done, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path, method, headers }, res => {
        let body = ''
        res.on('data', chunk => {
          body += chunk
          if (path === '/events') res.destroy()
        })
        res.on('close', () => done({ status: res.statusCode, headers: res.headers, body }))
      })
      req.on('error', reject)
      req.end()
    })

  assert.equal((await get('/')).body, '<h1>globe</h1>')
  assert.equal((await get('/', { Host: `localhost:${port}` })).status, 200)
  assert.equal((await get('/', { Host: 'evil.example' })).status, 403)
  assert.equal((await get('/events', { Host: `evil.example:${port}` })).status, 403)
  assert.equal((await get('/', {}, 'POST')).status, 405)
  for (const path of traversals.filter(p => p !== '/%00')) {
    const r = await get(path)
    assert.ok(r.status === 404 || r.status === 400, `${path} gave ${r.status}`)
    assert.doesNotMatch(r.body, /SECRET/)
  }
  const events = await get('/events')
  assert.equal(events.body, `data: ${JSON.stringify(snapshot)}\n\n`)
  assert.equal(Object.keys(events.headers).some(name => name.startsWith('access-control-')), false)
})
