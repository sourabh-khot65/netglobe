# netglobe

[![npm](https://img.shields.io/npm/v/netglobe)](https://www.npmjs.com/package/netglobe)
![node](https://img.shields.io/node/v/netglobe)
![licence](https://img.shields.io/npm/l/netglobe)

A `top` for where your sockets go. Every open connection on your machine, its
far end located and drawn live on a globe.

```
npx netglobe
```

![The dashboard: totals across the top, the globe in the middle, connections grouped by app on the right](https://raw.githubusercontent.com/sourabh-khot65/netglobe/main/docs/dashboard.png)

No root, no packet capture, no account, no API key. Node 20 or newer. The
first run downloads two databases (about 64 MB); after that it works offline.
The picture shows made-up traffic.

## Why

`netstat`, `ss` and `nettop` already know every connection your machine has
open. They tell you an address and a port. They do not tell you that the
address is in Frankfurt, that it belongs to Akamai, or that the app holding it
open is your editor.

netglobe reads that same socket table once a second, looks each remote address
up in a local database, and shows the answer three ways: a globe, a list
grouped by app, and rankings by country, network and service.

Tools that capture packets (Wireshark, bandwhich, Sniffnet) see more, and need
elevated privileges or a capture driver to do it. netglobe sees less and needs
neither.

## What you get

- One dot per remote place, with a lane for bytes in and a lane for bytes out.
- Every connection by app: protocol, address, port, TCP state, rate.
- Rankings by country, by network (the AS that announces the address) and by
  service. Click one to narrow the globe and the list to it.
- A detail card per connection: both endpoints, pid, AS number and name, city.
- Pause, to read a busy moment. Search with `/`.

## How it works

It runs the tool your system already ships, with fixed arguments and no shell,
and parses what it prints.

| OS | Command | Rates | Status |
|----|---------|-------|--------|
| macOS | `nettop -L 1 -n -x -J bytes_in,bytes_out,state` | TCP and UDP | Built and run on real traffic |
| Linux | `ss -H -n -a -t -i -p`, `ss -H -n -a -u -p` | TCP only | Tested against sample output |
| Windows | `netstat -ano`, `tasklist` | none | Tested against sample output |

Rates are the difference between two samples of a socket's cumulative byte
counters. City and AS come from the DB-IP Lite databases, read from disk.
Private, loopback and link-local peers are listed but never drawn.

On Linux, other users' process names need root. If the Linux or Windows reader
misreads your machine, the raw `ss` or `netstat -ano` output in an issue is the
most useful thing you can send.

## What it cannot tell you

- **Anything about payload.** No hostnames, no SNI, no DNS queries.
- **Short flows.** A connection that opens and closes between two samples is
  never seen.
- **Where an anycast address answered from.** 1.1.1.1 is drawn where its
  prefix is registered. Trust "whose network" more than "which city".
- **The site behind a CDN.** The owner is whoever announces the block.

## What it sends

A tool that shows you your traffic should say what traffic it makes.

- Two database downloads from `download.db-ip.com`, repeated after 30 days.
- One request to `api.ipify.org` at start, to place your own dot.
- With `--names` only: one PTR query per remote address, to your resolver.

Your connection list goes nowhere. The server listens on `127.0.0.1`, checks
the `Host` header, answers `GET` only, and the page loads nothing from the
network.

## Options

| Flag | What it does |
|------|--------------|
| `--port <n>` | Dashboard port. Default 4730, or the next free one. |
| `--no-open` | Do not open the browser. |
| `--names` | Show PTR names for remote addresses. |

`NETGLOBE_CACHE_DIR` moves the databases. Keys: `/` search, `P` pause, `H`
hide panels, Esc undo a filter.

Every parsing rule and caveat is in
[docs/how-it-works.md](https://github.com/sourabh-khot65/netglobe/blob/main/docs/how-it-works.md).

## Working on it

```
git clone https://github.com/sourabh-khot65/netglobe && cd netglobe
npm install
npm test
node scripts/mock-server.js   # the dashboard with made-up traffic, port 4740
```

One runtime dependency (`maxmind`). No frontend build step. Issues and pull
requests are welcome, most of all from Linux and Windows.

## Credits and licence

[IP Geolocation by DB-IP](https://db-ip.com), CC BY 4.0. The globe is
[globe.gl](https://github.com/vasturiano/globe.gl); bundled licences are in
`public/vendor/LICENSES.txt`.

MIT.
