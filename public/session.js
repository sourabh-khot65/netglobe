// Bytes moved since the page was opened, worked out from each connection's running byte
// counts: every snapshot adds what each count gained since the snapshot before. What a
// connection had moved before it was first seen is not counted, and a count that went down
// (the socket was reused) adds nothing. Kept in memory only, so a reload starts again.

// appOf(connection): the name its app is listed under. Returns add(connections), which
// takes a snapshot's connections and returns the totals so far: down and up for internet
// connections, and per app the bytes both ways as [internet, local].
export function createSession(appOf) {
  let seen = new Map(); // connection id -> the connection as last seen
  const totals = { down: 0, up: 0, apps: new Map() };
  const gain = (now, before) => (now != null && before != null && now > before ? now - before : 0);
  return function add(connections) {
    const now = new Map();
    for (const c of connections) {
      now.set(c.id, c);
      const before = seen.get(c.id);
      if (!before) continue;
      const down = gain(c.bytesIn, before.bytesIn);
      const up = gain(c.bytesOut, before.bytesOut);
      if (!down && !up) continue;
      const internet = c.scope === 'public';
      if (internet) { totals.down += down; totals.up += up; }
      const name = appOf(c);
      const app = totals.apps.get(name) ?? totals.apps.set(name, [0, 0]).get(name);
      app[internet ? 0 : 1] += down + up;
    }
    seen = now;
    return totals;
  };
}
