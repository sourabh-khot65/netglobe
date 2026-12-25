# How netglobe works

The long version of the README: where each number comes from, what the tool
cannot know, and how the local server is locked down.

## Where the numbers come from

There is no capture and no kernel module. netglobe runs the tool your system
already ships, with fixed arguments and no shell, and parses what it prints.

| OS | Command | Apps | TCP state | Byte counters |
|----|---------|------|-----------|---------------|
| macOS | `nettop -L 1 -n -x -J bytes_in,bytes_out,state`, plus `ps -axo pid=,comm=` for full names | all | yes | TCP and UDP |
| Linux | `ss -H -n -a -t -i -p` and `ss -H -n -a -u -p` | your own processes, all of them as root | yes | TCP only |
| Windows | `netstat -ano`, plus `tasklist /fo csv /nh` | all | yes | none |

Some details that matter if you are going to trust the screen:

- **A row is a socket.** Its identity is protocol, local address and port,
  remote address and port, and pid. Listening sockets are counted, not listed.
- **Rates are differences.** The tools report cumulative bytes per socket.
  netglobe subtracts the previous sample and divides by the time between the
  two. A socket seen for the first time has rate 0, not its lifetime total. A
  counter that went down means the 4-tuple was reused, and also gives 0. The
  list shows the mean of the last five samples so rows do not jump around.
- **On Linux, "out" is `bytes_acked`.** That is what the peer has
  acknowledged, so upload trails the wire by a round trip. `ss` has no
  counters for UDP, so UDP rows show state only.
- **On macOS, QUIC shows up.** `nettop` prints QUIC flows as their own kind;
  netglobe files them under UDP, and udp/443 is labelled "HTTPS (QUIC)".
- **Where there are no counters, nothing is estimated.** Windows shows
  connections and states, and the lanes stay in the idle colour.
- **TCP states are normalised.** `CloseWait`, `CLOSE-WAIT` and `CLOSE_WAIT`
  all become `close-wait`.
- **Addresses are normalised too.** IPv4-mapped IPv6 (`::ffff:a.b.c.d`) is
  treated as the IPv4 address it carries, and zone ids (`%en0`) are dropped.
- **The service column is the port, nothing more.** tcp/443 is called HTTPS
  whatever is inside it.
- **Place and owner are local lookups.** City comes from DB-IP's IP to City
  Lite, AS number and name from IP to ASN Lite, both read from disk as MMDB.
  They are refreshed when the copy is over 30 days old; a failed refresh
  leaves the old copy in use.

If the system tool fails or hangs, the last good sample stays up, marked as
stale with the tool's own error, and netglobe retries with a backoff that tops
out at ten seconds.

## What it cannot tell you

- **Anything about payload.** No packets are read: no hostnames, no SNI, no
  DNS queries. It knows the endpoints, the owning process and the counters.
- **Short flows.** A connection that opens and closes between two samples is
  never seen, so totals come out a little under the system's own.
- **Where an anycast address really answered from.** The globe draws each
  address where the database places its prefix. For 1.1.1.1, 8.8.8.8 and most
  CDN front ends that is a registration address, not the site that served
  you. Read the globe as "whose network", and be sceptical of "which city".
- **The site behind a CDN.** The owner is whoever announces the block:
  Cloudflare or Amazon, not the name you typed.
- **Your own position, exactly.** Your dot is placed from your public
  address, which is your provider's idea of where you are, or your VPN's exit.
  The dashboard asks the browser for a better fix once, and "Set my location"
  overrides both.
- **Other users' process names on Linux**, unless it runs as root.
- **UDP peers on Windows.** `netstat` does not print the remote end of UDP
  sockets, so only TCP appears there. On a non-English Windows the TCP states
  appear in the words `netstat` uses.

The Linux and Windows readers have only been tested against sample output,
not on real machines. If you run one and it misreads something, a paste of
the `ss` or `netstat -ano` output in an issue is the most useful thing you can
send.

## What netglobe itself sends

A tool that shows you your traffic should say what traffic it makes.

- Two database downloads from `download.db-ip.com`: on first run, then when a
  copy is more than 30 days old.
- One request to `api.ipify.org` at start, to learn your public address so
  your own dot can be placed. If it fails you click the globe instead.
- If you allow it, your browser's location lookup, once. That goes to your
  browser vendor's location service, not through netglobe.
- With `--names` only: one PTR query per public remote address, to your
  configured resolver. This tells that resolver which addresses you talk to,
  which is why it is off by default.

The remote addresses themselves are never sent anywhere. The page loads no
fonts, scripts or map tiles from the network; the globe library, textures and
country outlines ship inside the package.

## The local server

Your connection list is worth protecting from other things on your machine and
in your browser, so:

- It listens on `127.0.0.1` only.
- Requests whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>` get a
  403. A page that rebinds its own name to loopback still sends its own name.
- `GET` and `HEAD` only. There is nothing to change, so there is no way to
  change it.
- The page is served with `Content-Security-Policy: default-src 'self'`.
- Snapshots go to the page as server-sent events on `/events`. A reader that
  falls behind skips snapshots; nothing queues up.
- App names come from the executable path (`ps` is asked for `comm`, never
  `args`), because command lines hold secrets.

## In the dashboard

- Click a line in Top countries, Top networks or By service to narrow
  everything to it. Click it again, or press Esc, to undo. A lit country on
  the globe does the same as its line.
- Click a connection, or a dot on the globe, for its details. An app's
  repeated connections to one server and port share a line; its card lists
  each of them.
- Point at an app or a connection to light up its lanes.
- Pause freezes the screen so a busy moment can be read. Totals and the chart
  keep counting underneath.
- Keys: `/` search, `P` pause, `H` hide the panels, Esc undo the last choice.

