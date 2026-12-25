// Small helpers shared by the dashboard modules.

// Builds an element. Text always goes in as textContent: process names, host names and
// status messages come from outside the app and must never be parsed as HTML.
export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

// Writes text only when it changed, so a once-a-second update does not touch idle nodes.
export function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

// 1234567 -> "1.2 MB". Decimal units, as network speeds are usually quoted.
export function human(bytes) {
  const units = ['B', 'kB', 'MB', 'GB', 'TB'];
  let n = Math.max(0, bytes);
  let i = 0;
  while (Math.round(n) >= 1000 && i < units.length - 1) { n /= 1000; i++; }
  return `${i && n < 99.95 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

// "↓ 1.2 MB/s", or nothing when the system gives no byte counts for this connection.
export const rate = (arrow, value) => (value == null ? '' : `${arrow} ${human(value)}/s`);

// Connections to the same place share one arc: a place is the location rounded to 0.1
// of a degree. Returns null when there is no usable location.
export function placeKey(geo) {
  return geo && Number.isFinite(geo.lat) && Number.isFinite(geo.lon)
    ? `${geo.lat.toFixed(1)},${geo.lon.toFixed(1)}`
    : null;
}

export const SCOPES = {
  public: 'Public internet',
  private: 'Private network',
  loopback: 'This device (loopback)',
  'link-local': 'Link-local, not routed',
  cgnat: 'Carrier-grade NAT (100.64.0.0/10)',
  multicast: 'Multicast group',
  unspecified: 'Unspecified address',
};

export const isPublic = (c) => c.scope === 'public';

// "Amazon.com, Inc." -> "Amazon.com": a network owner without its legal suffix, for tight
// places. The detail card shows the full name.
export const shortOrg = (org) => (org ? String(org).replace(/,?\s+(inc|llc|ltd|corporation|corp)\.?$/i, '') : null);

// "San Francisco (Financial District)" -> "San Francisco": a city without its district, for
// tight places. The detail card shows the full name.
export const shortCity = (city) => (city ? String(city).replace(/\s*\([^)]*\)\s*$/, '') || String(city) : null);

// Where a connection goes, as short text: "Dublin, IE", "Private network", "locating".
export function where(c, geoStatus) {
  if (!isPublic(c)) return SCOPES[c.scope] ?? c.scope;
  if (c.geo) return [shortCity(c.geo.city), c.geo.countryCode || c.geo.country].filter(Boolean).join(', ') || 'Unknown place';
  return geoStatus === 'downloading' ? 'locating' : 'location unavailable';
}

// Who and where: "Amazon.com · Dublin, IE". Just the place when the owner is not known.
export const remote = (c, geoStatus) => [shortOrg(c.org), where(c, geoStatus)].filter(Boolean).join(' · ');

// The app a connection belongs to, and the server it talks to. One app often holds many
// connections to the same server and port: they share a line in the list.
export const appOf = (c) => c.process || 'Unknown process';
export const peerOf = (c) => `${c.proto}|${c.remoteAddr}|${c.remotePort}`;

// What the summary panels group internet connections by. A focus is one value of one of
// these, { kind, value }: it picks out exactly the connections its panel line counted.
export const SERVICES = ['HTTPS', 'HTTPS (QUIC)', 'DNS', 'SSH', 'Other'];
export const FACETS = {
  country: (c) => c.geo?.country || c.geo?.countryCode || null,
  network: (c) => shortOrg(c.org),
  service: (c) => (SERVICES.includes(c.service) ? c.service : 'Other'),
};
export const inFocus = (c, focus) => isPublic(c) && FACETS[focus.kind](c) === focus.value;
export const focusName = (focus) => (focus.kind === 'service' && focus.value === 'Other' ? 'Other services' : focus.value);

// "TCP 443 HTTPS", "UDP 443 HTTPS (QUIC)", "TCP 50123"
export const portText = (c) => `${String(c.proto).toUpperCase()} ${c.remotePort}${c.service ? ` ${c.service}` : ''}`;

// "203.0.113.5:443", and "[2001:db8::1]:443" for IPv6 so the port cannot be misread.
export const endpoint = (addr, port) => (String(addr).includes(':') ? `[${addr}]:${port}` : `${addr}:${port}`);

// A connection's state as a short badge and a phase used for colour. An established
// connection is the normal case and gets no badge. Unknown states (a system that reports
// them in another language, say) are shown as they came.
const PHASES = {
  'syn-sent': ['SYN', 'syn'], 'syn-received': ['SYN', 'syn'], established: ['', 'open'],
  'fin-wait-1': ['FIN', 'fin'], 'fin-wait-2': ['FIN', 'fin'], closing: ['FIN', 'fin'],
  'close-wait': ['FIN', 'fin'], 'last-ack': ['FIN', 'fin'], 'time-wait': ['WAIT', 'fin'], closed: ['CLOSED', 'closed'],
};
export function phase(c) {
  if (c.proto === 'udp') return ['UDP', 'udp'];
  return PHASES[c.state] ?? [String(c.state ?? 'TCP').slice(0, 6).toUpperCase(), 'other'];
}

export const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

// Tells onChange which button inside root the pointer is on or the keyboard focus is in,
// and null when it is on none.
export function watchHover(root, onChange) {
  let current = null;
  const set = (button) => { if (button !== current) onChange(current = button); };
  for (const type of ['pointerover', 'focusin']) root.addEventListener(type, (e) => set(e.target.closest('button')));
  for (const type of ['pointerleave', 'focusout']) root.addEventListener(type, () => set(null));
}
