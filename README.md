# netglobe

See where your device's network traffic goes, live, on a globe.

netglobe runs on your own machine. Once a second it reads the list of open
network connections from your operating system, works out where each remote
server is using a database stored on your disk, and shows the result in a
dashboard at `http://127.0.0.1:4730`: a globe with an arc for each remote
place, and a list of connections grouped by app.

## Use

```
npx netglobe
```

Needs Node 20 or newer. No admin password, no account, no API key. The first
run downloads the location database (about 59 MB); after that it works offline.
Press Ctrl+C to stop.

| Flag | What it does |
|------|--------------|
| `--port <n>` | Port for the dashboard. Default 4730. If it is taken, the next free one is used. |
| `--no-open` | Do not open the browser. The address is printed either way. |
| `--names` | Show reverse DNS names for remote addresses. Off by default, see Privacy. |
| `--help` | Show the flags. |
| `--version` | Show the version. |

## What each system shows

netglobe asks the tool that ships with each operating system, so the detail differs:

| OS | Tool | Apps | TCP state | Byte counts |
|----|------|------|-----------|-------------|
| macOS | `nettop` | all | yes | yes, TCP and UDP |
| Linux | `ss` | only your own processes, unless run as root | yes | TCP only |
| Windows | `netstat -ano` and `tasklist` | all | yes | none |

Where the system gives no byte counts, the dashboard shows connections and
their state only. It never estimates.

## Privacy

- The server listens on `127.0.0.1` only and refuses any request that was not
  addressed to `127.0.0.1` or `localhost`, so another website cannot read your
  connection list.
- The addresses you talk to never leave your machine. Places come from a
  database on your disk, not from an online lookup.
- netglobe itself sends two kinds of request: the database download from
  `download.db-ip.com` (first run, then when the copy is over 30 days old), and
  one request to `api.ipify.org` at start to learn your public address, which
  puts your own position on the globe. If that fails, you click the globe to
  set it.
- `--names` adds a third: a reverse DNS lookup for each public remote address,
  sent to your DNS resolver. That is why it is off by default. A reverse name
  is the name the address's owner published; it is not always the site you
  asked for.

## Limits

- Connections are sampled once a second. One that opens and closes between
  two samples is not seen, so the speeds shown are a little lower than the
  system's own totals.
- Locations are approximate: they are where the database places the address,
  usually the right city or country, sometimes neither.
- Private, loopback and other local addresses have no place on a map. They
  are listed, not drawn.
- The Windows reader has been tested against sample output only, not on a
  real Windows machine.
- Windows without English as its language shows TCP states in the words
  `netstat` prints there.
- Windows `netstat` does not list the remote end of UDP sockets, so only TCP
  connections appear there.
- On Linux without root, sockets of other users show no app name.
- The database is kept in the system cache folder (`~/Library/Caches/netglobe`,
  `~/.cache/netglobe` or `%LOCALAPPDATA%\netglobe\Cache`). Set
  `NETGLOBE_CACHE_DIR` to put it elsewhere.

## Development

```
npm install
npm test
npm start
```

## Credits

[IP Geolocation by DB-IP](https://db-ip.com). The IP to City Lite database is
licensed under CC BY 4.0.

MIT licence. See `LICENSE`.
