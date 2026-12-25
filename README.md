# netglobe

A `top` for where your sockets go. Every connection has a near end, which is
you, and a far end. This shows you the far ends.

```
npx netglobe
```

![The dashboard: totals across the top, the globe in the middle, connections grouped by app on the right](docs/dashboard.png)

Once a second it reads the open connections from your operating system, looks
up where each remote address is and whose network announces it, and draws that
on a globe at `http://127.0.0.1:4730`. Node 20 or newer. No root, no packet
capture, no account. The first run downloads two databases (about 64 MB);
after that it works offline. The picture above is made-up traffic.

## Where the numbers come from

It runs the tool your system already ships, with fixed arguments and no shell.

| OS | Command | Byte counters |
|----|---------|---------------|
| macOS | `nettop -L 1 -n -x -J bytes_in,bytes_out,state` | TCP and UDP |
| Linux | `ss -H -n -a -t -i -p`, `ss -H -n -a -u -p` | TCP only; other users' processes need root |
| Windows | `netstat -ano`, `tasklist` | none; TCP only, untested on a real machine |

Rates are the difference between two samples of a socket's cumulative
counters. City and AS come from DB-IP Lite databases read from disk.

## What it cannot tell you

- Anything about payload: no hostnames, no SNI, no DNS queries.
- Flows that open and close between two samples.
- Where an anycast address answered from. 1.1.1.1 is drawn where its prefix is
  registered. Trust "whose network" more than "which city".
- The site behind a CDN. The owner is whoever announces the block.

## What it sends

Two database downloads from `download.db-ip.com` (again after 30 days) and one
request to `api.ipify.org` to place your own dot. With `--names`, one PTR
query per remote address to your resolver. Your connection list goes nowhere:
the server listens on `127.0.0.1`, checks `Host`, and answers `GET` only.

## Flags

| Flag | What it does |
|------|--------------|
| `--port <n>` | Dashboard port. Default 4730, or the next free one. |
| `--no-open` | Do not open the browser. |
| `--names` | Show PTR names for remote addresses. |

`NETGLOBE_CACHE_DIR` moves the databases. Keys in the dashboard: `/` search,
`P` pause, `H` hide panels, Esc undo a filter.

The details, including every parsing rule and caveat, are in
[docs/how-it-works.md](docs/how-it-works.md).

## Working on it

```
npm install
npm test
node scripts/mock-server.js   # the dashboard with made-up traffic, port 4740
```

One runtime dependency (`maxmind`), no frontend build step.

## Credits and licence

[IP Geolocation by DB-IP](https://db-ip.com), CC BY 4.0. The globe is
[globe.gl](https://github.com/vasturiano/globe.gl); bundled licences are in
`public/vendor/LICENSES.txt`. MIT.
