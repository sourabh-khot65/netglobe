// Dev only: serves public/ and streams made-up snapshots that follow the /events
// contract, so the dashboard can be built and checked without the real collector.
//
//   node scripts/mock-server.js        then open http://127.0.0.1:4740/
//
// Scenarios: http://127.0.0.1:4740/?scenario=<name>, or SCENARIO=<name> in the
// environment. Several can be combined with commas.
//   collector-error  geo-downloading  geo-unavailable  no-home  bytes-none  empty  names
//   quiet   what a real machine looks like: about 230 connections, 160 of them local, and
//           nine in ten of the public ones idle, bunched in a few cities
//   crowd   400 public connections, for checking the frame rate
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 4740;
const root = fileURLToPath(new URL('../public/', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2',
};
// The policy the real server sends, so the page is developed under it.
const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:";

const HOSTILE = '<img src=x onerror=alert(1)>';
const HOME = { lat: 28.61, lon: 77.21, city: 'New Delhi', country: 'India' };
// city, country, code, lat, lon. Addresses below come from the documentation ranges.
const CITIES = [
  ['San Francisco', 'United States', 'US', 37.77, -122.42], ['Ashburn', 'United States', 'US', 39.04, -77.49],
  ['Toronto', 'Canada', 'CA', 43.65, -79.38], ['São Paulo', 'Brazil', 'BR', -23.55, -46.63],
  ['London', 'United Kingdom', 'GB', 51.51, -0.13], ['Dublin', 'Ireland', 'IE', 53.35, -6.26],
  ['Frankfurt', 'Germany', 'DE', 50.11, 8.68], ['Amsterdam', 'Netherlands', 'NL', 52.37, 4.9],
  ['Stockholm', 'Sweden', 'SE', 59.33, 18.07], ['Johannesburg', 'South Africa', 'ZA', -26.2, 28.05],
  ['Dubai', 'United Arab Emirates', 'AE', 25.2, 55.27], ['Mumbai', 'India', 'IN', 19.08, 72.88],
  ['Singapore', 'Singapore', 'SG', 1.35, 103.82], ['Tokyo', 'Japan', 'JP', 35.68, 139.69],
  ['Seoul', 'South Korea', 'KR', 37.57, 126.98], ['Sydney', 'Australia', 'AU', -33.87, 151.21],
  // As the location database has them: a district in brackets, and one city under two points.
  ['Seattle (Downtown Seattle)', 'United States', 'US', 47.61, -122.33], ['Mumbai', 'India', 'IN', 19.23, 72.98],
];
// One app holding several connections to one server and port: they share a line in the list.
const SHARED = { process: 'claude', city: 16, addr: '2001:db8:6bc0:19f2:c5a6:6564:158d:10', port: 443, owner: ['Anthropic, PBC', 399358] };
const PROCESSES = ['Google Chrome', 'Slack', 'Spotify', 'node', 'git-remote-http', 'Dropbox',
  'zoom.us', 'Mail', 'Visual Studio Code', 'curl', 'ssh', 'claude', 'my app, v2', HOSTILE];
// Network owner and AS number, as the owner database spells them. null: not in the database.
const ORGS = [['Google LLC', 15169], ['Amazon.com, Inc.', 16509], ['Cloudflare, Inc.', 13335],
  ['Microsoft Corporation', 8075], ['Akamai Technologies, Inc.', 20940], ['Fastly, Inc.', 54113],
  ['Apple Inc.', 714], ['GitHub, Inc.', 36459], ['Bharti Airtel Ltd.', 9498], ['Hetzner Online GmbH', 24940],
  ['Zoom Video Communications, Inc', 30103], [HOSTILE, 64500], null];
// quiet: most connections land in a handful of places, the first ones most of all.
const QUIET_CITIES = [11, 11, 11, 12, 12, 12, 4, 4, 5, 0, 0, 1, 15, 6, 16, 17, 17];
const SERVICES = { 22: 'SSH', 53: 'DNS', 80: 'HTTP', 443: 'HTTPS', 993: 'IMAPS', 5353: 'mDNS' };
// How a TCP connection ends: we close first (and wait in TIME-WAIT), or the peer does.
const ACTIVE_CLOSE = ['fin-wait-1', 'fin-wait-2', 'time-wait', 'closed'];
const PASSIVE_CLOSE = ['close-wait', 'last-ack', 'closed'];
const LOCAL = [ // remoteAddr, remotePort, proto, scope, process
  ['192.168.1.1', 53, 'udp', 'private', 'mDNSResponder'], ['192.168.1.42', 445, 'tcp', 'private', 'Finder'],
  ['127.0.0.1', 5432, 'tcp', 'loopback', 'node'], ['fe80::1c2a:9bff:fe01:77', 5353, 'udp', 'link-local', 'mDNSResponder'],
  ['224.0.0.251', 5353, 'udp', 'multicast', 'mDNSResponder'], ['100.64.0.7', 443, 'tcp', 'cgnat', 'tailscaled'],
];
// quiet: what fills a developer's machine. Mostly loopback, and some of it busy.
const QUIET_LOCAL = [
  ['127.0.0.1', 5432, 'tcp', 'loopback', 'node'], ['127.0.0.1', 5432, 'tcp', 'loopback', 'postgres'],
  ['127.0.0.1', 63767, 'tcp', 'loopback', 'ssh'], ['127.0.0.1', 6443, 'tcp', 'loopback', 'limactl'],
  ['127.0.0.1', 9229, 'tcp', 'loopback', 'Visual Studio Code'], ['::1', 3000, 'tcp', 'loopback', 'Google Chrome'],
  ['192.168.1.1', 53, 'udp', 'private', 'mDNSResponder'], ['192.168.1.42', 7000, 'tcp', 'private', 'rapportd'],
];

const rand = (n) => Math.floor(Math.random() * n);
const pick = (list) => list[rand(list.length)];

function makeWorld(flags) {
  const quiet = flags.has('quiet');
  const locals = quiet ? QUIET_LOCAL : LOCAL;
  const size = quiet ? 70 : flags.has('crowd') ? 400 : 36; // public connections kept open
  let serial = 0;
  let tick = 0;

  // spec: a LOCAL row. burst: { city, process } for several connections opened together.
  function open(spec, burst) {
    const n = serial++;
    const process = spec ? spec[4] : burst?.process ?? PROCESSES[n % PROCESSES.length];
    const shared = !spec && !burst && process === SHARED.process;
    const city = burst?.city ?? CITIES[shared ? SHARED.city : quiet ? pick(QUIET_CITIES) : n < CITIES.length ? n : rand(CITIES.length)]; // otherwise every city at least once
    // Each place is served by three owners at most, as real places are by a few big networks.
    const owner = shared ? SHARED.owner : ORGS[(CITIES.indexOf(city) * 5 + n % 3) % ORGS.length];
    const v6 = !spec && Math.random() < 0.25;
    const proto = spec ? spec[2] : !shared && Math.random() < 0.2 ? 'udp' : 'tcp';
    const remotePort = spec ? spec[1] : shared ? SHARED.port : proto === 'udp' ? pick([443, 443, 443, 53]) : pick([443, 443, 443, 443, 443, 80, 22, 993, 8443]);
    const remoteAddr = spec ? spec[0] : shared ? SHARED.addr
      : v6 ? `2001:db8:${rand(65536).toString(16)}::${(1 + rand(4000)).toString(16)}`
        : `${pick(['203.0.113', '198.51.100', '192.0.2'])}.${1 + rand(250)}`;
    // The source address a real stack would pick: same family and reach as the remote.
    const localAddr = remoteAddr === '127.0.0.1' || remoteAddr === '::1' ? remoteAddr
      : remoteAddr.startsWith('fe80:') ? 'fe80::aede:48ff:fe00:1122'
        : remoteAddr.includes(':') ? '2001:db8:4900:c8f9:19f2:c5a6:6564:158d' : '192.168.1.23';
    const localPort = 49152 + rand(16000);
    const pid = spec ? 300 + locals.indexOf(spec) : 1000 + PROCESSES.indexOf(process);
    return {
      id: `${proto}|${localAddr}:${localPort}|${remoteAddr}:${remotePort}|${pid}`,
      proto, family: remoteAddr.includes(':') ? 6 : 4, localAddr, localPort, remoteAddr, remotePort,
      // A new TCP connection is first seen mid-handshake, except the ones there at the start.
      state: proto === 'udp' ? null : tick && !spec ? 'syn-sent' : 'established',
      pid, process,
      bytesIn: 0, bytesOut: 0, rateIn: 0, rateOut: 0,
      scope: spec ? spec[3] : 'public',
      service: proto === 'udp' && remotePort === 443 ? 'HTTPS (QUIC)' : SERVICES[remotePort] ?? null,
      hostname: !spec && flags.has('names')
        ? n === 3 ? `${HOSTILE}.example.net` : `edge-${n}.${city[0].toLowerCase().replace(/\W+/g, '-')}.example.net`
        : null,
      geo: spec ? null : { city: city[0], country: city[1], countryCode: city[2], lat: city[3], lon: city[4] },
      org: spec ? null : owner?.[0] ?? null, asn: spec ? null : owner?.[1] ?? null,
      // Mock-only: how busy it gets, whether it mostly uploads, and its way out.
      peak: burst ? 2e6 : shared ? pick([0, 600, 2e4]) : quiet ? (Math.random() < (spec ? 0.05 : 0.1) ? pick([600, 3e3, 2e4, 2e5]) : 0) : pick([0, 0, 2e3, 2e4, 2e4, 3e5, 4e6]),
      uploads: Math.random() < 0.2,
      ending: null, ttl: burst ? 6 + rand(4) : Infinity, born: tick,
    };
  }

  let conns = [...Array.from({ length: size }, () => open()),
    ...(quiet ? Array.from({ length: 160 }, (_, i) => open(locals[i % locals.length])) : locals.map((spec) => open(spec)))];

  return function snapshot() {
    tick++;
    const frozen = flags.has('collector-error');
    if (!frozen || tick === 1) { // a frozen world still has one good sample to show
      const live = conns.filter((c) => c.scope === 'public' && !c.ending && c.process !== HOSTILE);
      if (tick > 1 && Math.random() < (quiet ? 0.2 : 0.5)) pick(live).ttl = 0; // one starts to close
      if (tick % 14 === 0 && !quiet) { // a burst: one app opens several connections to one place
        const burst = { city: pick(CITIES), process: pick(PROCESSES.slice(0, 6)) };
        for (let i = 0; i < 4; i++) conns.push(open(null, burst));
      }
      if (live.length < size - 2) conns.push(open());
      for (const c of conns) {
        if (c.state === 'syn-sent') { // the handshake is seen for one sample
          if (c.born !== tick) c.state = 'established';
          continue;
        }
        if (c.ttl-- <= 0 && !c.ending) c.ending = c.proto === 'udp' ? ['gone'] : [...(Math.random() < 0.6 ? ACTIVE_CLOSE : PASSIVE_CLOSE), 'gone'];
        if (c.ending) c.state = c.ending.shift();
        const busy = c.ending ? 0 : c.peak;
        const big = Math.round(busy * Math.random());
        const small = Math.round(big * 0.04 * Math.random());
        c.rateIn = c.uploads ? small : big;
        c.rateOut = c.uploads ? big : small;
        c.bytesIn += c.rateIn;
        c.bytesOut += c.rateOut;
      }
      conns = conns.filter((c) => c.state !== 'gone');
    }
    const noBytes = flags.has('bytes-none');
    const noGeo = flags.has('geo-downloading') || flags.has('geo-unavailable');
    return {
      ts: Date.now(),
      platform: noBytes ? 'win32' : 'darwin',
      status: {
        collector: frozen ? 'error' : 'ok',
        message: frozen ? 'nettop exited with code 1: NStatManagerCreate failed' : null,
        stale: frozen,
        skippedLines: frozen ? 0 : 2,
        bytes: noBytes ? 'none' : 'all',
        geo: flags.has('geo-downloading') ? 'downloading' : flags.has('geo-unavailable') ? 'unavailable' : 'ready',
        geoProgress: flags.has('geo-downloading') ? Math.min(1, tick / 40) : null,
        geoMessage: flags.has('geo-unavailable') ? 'Download failed: getaddrinfo ENOTFOUND download.db-ip.com' : null,
        names: flags.has('names'),
      },
      home: noGeo || flags.has('no-home') ? null : HOME,
      listening: flags.has('empty') ? 0 : 14,
      connections: flags.has('empty') ? [] : conns.map(({ peak, uploads, ending, ttl, born, ...c }) => ({
        ...c,
        ...(noBytes && { bytesIn: null, bytesOut: null, rateIn: null, rateOut: null }),
        ...(noGeo && { geo: null }),
      })),
    };
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://mock');
  if (url.pathname === '/events') {
    // The page URL carries ?scenario=, and the browser sends that URL as the Referer of
    // the stream, so app.js needs no mock-only code.
    const page = new URL(req.headers.referer ?? 'http://mock/');
    const names = url.searchParams.get('scenario') ?? page.searchParams.get('scenario') ?? process.env.SCENARIO ?? '';
    const next = makeWorld(new Set(names.split(',').map((s) => s.trim()).filter(Boolean)));
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    const send = () => res.write(`data: ${JSON.stringify(next())}\n\n`);
    send();
    const timer = setInterval(send, 1000);
    req.on('close', () => clearInterval(timer));
    return;
  }
  try {
    const file = resolve(root, `.${decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)}`);
    if (!file.startsWith(root)) throw new Error('outside public/');
    const body = await readFile(file);
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', ...(type.startsWith('text/html') && { 'Content-Security-Policy': CSP }) });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`mock netglobe at http://127.0.0.1:${PORT}/ (pid ${process.pid})`);
});
