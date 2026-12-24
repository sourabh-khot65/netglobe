import { readFile } from 'node:fs/promises'
import http from 'node:http'
import { extname, join, resolve, sep } from 'node:path'

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.geojson': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:"

export function createServer({ publicDir, getSnapshot, subscribe }) {
  const root = resolve(publicDir)

  const server = http.createServer(async (req, res) => {
    const plain = (status, text, headers) => {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers })
      res.end(text)
    }

    // A website that points its own name at 127.0.0.1 (DNS rebinding) still sends that name in Host.
    const port = req.socket.localPort
    const host = req.headers.host
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return plain(403, 'Forbidden')
    if (req.method !== 'GET' && req.method !== 'HEAD') return plain(405, 'Method not allowed', { Allow: 'GET, HEAD' })

    let path
    try {
      path = decodeURIComponent(req.url.split('?')[0])
    } catch {
      return plain(400, 'Bad request')
    }

    if (path === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
      if (req.method === 'HEAD') return res.end()
      // Snapshots are complete, so a reader that falls behind misses some instead of filling memory.
      const send = snapshot => {
        if (!res.writableNeedDrain) res.write(`data: ${JSON.stringify(snapshot)}\n\n`)
      }
      send(getSnapshot())
      res.on('close', subscribe(send))
      return
    }

    // join() resolves every "..", so a path that climbed out no longer starts with the folder.
    const file = join(root, path === '/' ? 'index.html' : path)
    if (!file.startsWith(root + sep)) return plain(404, 'Not found')
    let body
    try {
      body = await readFile(file)
    } catch {
      return plain(404, 'Not found')
    }
    const type = types[extname(file).toLowerCase()] ?? 'application/octet-stream'
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      ...(type.startsWith('text/html') && { 'Content-Security-Policy': CSP }),
    })
    res.end(body)
  })

  // Loopback only, whatever the caller passes.
  const listen = server.listen.bind(server)
  server.listen = (port, ...rest) => listen(port, '127.0.0.1', rest.findLast(arg => typeof arg === 'function'))
  return server
}
