// netglobe dashboard: reads one snapshot a second from /events (server-sent events) and
// shows it as a globe, totals, summary panels, a connection list and status banners.
import { createGlobe } from './globe.js';
import { createList } from './list.js';
import { showDetail } from './detail.js';
import { updatePanels } from './panels.js';
import { el, human, placeKey, reducedMotion, setText } from './util.js';

const $ = (id) => document.getElementById(id);
const LOST_AFTER_MS = 3000;
const HOME_KEY = 'netglobe.home';
const narrow = matchMedia('(max-width: 799px)');

let snapshot = null;      // the last snapshot received
let lastMessageAt = Date.now();
let lost = false;         // no message for LOST_AFTER_MS
let unreadable = false;   // the last message could not be shown
let selected = null;      // the selected connection, as last seen
let savedHome = loadHome();

const globe = createGlobe($('globe'), {
  // An arc or dot was clicked: select the busiest connection that lands there.
  onPick(key) {
    const there = snapshot.connections.filter((c) => placeKey(c.geo) === key);
    const busiest = there.sort((a, b) => (b.rateIn ?? 0) + (b.rateOut ?? 0) - (a.rateIn ?? 0) - (a.rateOut ?? 0))[0];
    if (busiest) select(busiest.id, true);
  },
  // The bare globe was clicked while netglobe does not know where you are.
  onSetHome(position) {
    savedHome = position;
    try { localStorage.setItem(HOME_KEY, JSON.stringify(position)); } catch { /* private mode: keep it for this visit */ }
    globe.update(snapshot.connections, savedHome, { byCount: snapshot.status.bytes === 'none', mayPickHome: true });
    renderStatus();
  },
  // The globe fills the window; this moves its centre to the middle of the gap the panels
  // leave, and says how wide the globe should be drawn.
  frame() {
    if (narrow.matches) return { x: 0, y: 0, size: innerWidth * 0.86 };
    const left = $('left').getBoundingClientRect().right;
    const right = $('right').getBoundingClientRect().left;
    const top = $('top').getBoundingClientRect().bottom;
    const bottom = $('bottom').getBoundingClientRect().top;
    return {
      x: (left + right) / 2 - innerWidth / 2,
      y: (top + bottom) / 2 - innerHeight / 2,
      size: Math.max(320, Math.min((right - left) * 0.98, (bottom - top) * 1.2)),
    };
  },
});
const list = createList($('list'), (id) => select(id));

function loadHome() {
  try {
    const { lat, lon } = JSON.parse(localStorage.getItem(HOME_KEY));
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
  } catch {
    return null;
  }
}

// Selects a connection, or clears the selection with null. Choosing the selected row
// again clears it, unless keep is set.
function select(id, keep) {
  selected = id == null || (!keep && id === selected?.id) ? null : snapshot?.connections.find((c) => c.id === id) ?? null;
  list.select(selected?.id ?? null);
  globe?.select(selected ? placeKey(selected.geo) : null);
  renderDetail(false);
}

function renderDetail(gone) {
  const home = snapshot?.home ?? savedHome;
  showDetail(selected, {
    gone,
    km: selected && globe ? globe.distanceKm(selected.geo) : null,
    homeName: home?.city,
    geoStatus: snapshot?.status.geo,
  });
}
$('d-close').addEventListener('click', () => select(null));
addEventListener('keydown', (e) => { if (e.key === 'Escape' && selected) select(null); });

// Header numbers ease to their new value instead of jumping.
const shown = new Map(); // node -> the value it currently shows
function tween(node, to, format) {
  const from = shown.get(node) ?? to;
  shown.set(node, to);
  if (reducedMotion.matches || from === to) { format(to); return; }
  const start = performance.now();
  const step = (now) => {
    if (shown.get(node) !== to) return; // a newer value took over
    const t = Math.min(1, (now - start) / 500);
    format(from + (to - from) * (1 - (1 - t) ** 3));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// snap: the new snapshot. previous: the one before it, or null for the first.
function render(snap, previous) {
  const { status, connections } = snap;
  const before = new Map((previous?.connections ?? []).map((c) => [c.id, c]));
  const ids = new Set(connections.map((c) => c.id));
  const opened = previous ? connections.filter((c) => !before.has(c.id)) : [];
  const closed = [...before.values()].filter((c) => !ids.has(c.id));

  list.update(connections, status, snap.listening);
  globe?.update(connections, snap.home ?? savedHome, { byCount: status.bytes === 'none', mayPickHome: !snap.home });
  updatePanels(snap, opened, closed);

  // Keep the detail card on a connection that just closed; only its globe highlight goes.
  if (selected) {
    const now = connections.find((c) => c.id === selected.id);
    if (now) selected = now; else globe?.select(null);
    renderDetail(!now);
  }

  const sum = (field) => connections.reduce((total, c) => total + (c[field] ?? 0), 0);
  const countries = new Set(connections.map((c) => c.geo?.countryCode || c.geo?.country).filter(Boolean));
  tween($('stat-connections'), connections.length, (v) => setText($('stat-connections'), String(Math.round(v))));
  tween($('stat-countries'), countries.size, (v) => setText($('stat-countries'), String(Math.round(v))));
  for (const [name, field] of [['down', 'rateIn'], ['up', 'rateOut']]) {
    const show = (v) => {
      const [value, unit] = status.bytes === 'none' ? ['n/a', ''] : human(v).split(' ');
      setText($(`stat-${name}`), value);
      setText($(`unit-${name}`), unit && `${unit}/s`);
    };
    tween($(`stat-${name}`), sum(field), show);
  }

  document.body.classList.toggle('no-bytes', status.bytes === 'none'); // hides the colour key
  setText($('notes'), [
    'Sampled once a second; shorter connections can be missed.',
    !status.names && 'Names are off: start netglobe with --names for reverse DNS names.',
    status.bytes === 'tcp' && 'This system reports traffic volume for TCP only.',
    status.bytes === 'none' && 'This system does not report traffic volume, so speeds are not shown.',
    status.skippedLines > 0 && `${status.skippedLines} ${status.skippedLines === 1 ? 'line' : 'lines'} of system output could not be read and ${status.skippedLines === 1 ? 'was' : 'were'} skipped.`,
  ].filter(Boolean).join(' '));
}

// Messages from the server may or may not end in a full stop; more text follows them.
const sentence = (text) => `${text.trim().replace(/[.!?]$/, '')}.`;

// Banners are rebuilt only when their wording changes, so a screen reader hears each once.
let bannerKey = '';
function renderStatus() {
  const status = snapshot?.status;
  const banners = []; // [kind, title, detail]
  if (lost) banners.push(['alert', 'Reconnecting', `Lost contact with netglobe on this machine.${snapshot ? ' The last data is still shown.' : ''}`]);
  if (unreadable) banners.push(['alert', 'Unreadable update', 'The dashboard could not read the last update from netglobe.']);
  if (status?.collector === 'error') banners.push(['alert', 'Cannot read connections', `${sentence(status.message || 'The system tool failed')} ${status.stale ? 'Showing the last good sample and retrying.' : 'Retrying.'}`]);
  else if (status?.collector === 'unsupported') banners.push(['alert', 'Unsupported system', status.message || `netglobe cannot read connections on ${snapshot.platform}.`]);
  else if (status?.stale) banners.push(['note', 'Data is stale', 'Showing an older sample.']);
  if (status?.geo === 'downloading') banners.push(['note', 'Downloading the location database', 'Places appear on the globe when it finishes.']);
  if (status?.geo === 'unavailable') banners.push(['note', 'Location database unavailable', `${status.geoMessage ? `${sentence(status.geoMessage)} ` : ''}It will retry by itself. The list keeps working.`]);
  if (status?.geo === 'ready' && !snapshot.home && !savedHome && globe) banners.push(['note', 'Your position is unknown', 'Click the globe to set your position.']);

  const key = JSON.stringify(banners);
  if (key !== bannerKey) {
    bannerKey = key;
    $('banners').replaceChildren(...banners.map(([kind, title, detail]) => {
      const banner = el('div', `banner ${kind}`);
      banner.append(el('strong', '', title), el('span', '', detail));
      if (title.startsWith('Downloading')) banner.append(el('progress'));
      return banner;
    }));
  }
  const progress = $('banners').querySelector('progress');
  if (progress && status?.geoProgress != null) progress.value = status.geoProgress;

  const old = lost || unreadable || !!status?.stale;
  document.body.classList.toggle('stale', old);
  setText($('live'), !snapshot ? (lost ? 'Offline' : 'Connecting') : old ? 'Stale' : 'Live');
  $('live').className = snapshot && !old ? 'live' : '';
}

function connect() {
  const source = new EventSource('/events');
  source.onmessage = (event) => {
    lastMessageAt = Date.now();
    lost = false;
    try {
      const previous = snapshot;
      snapshot = JSON.parse(event.data);
      render(snapshot, previous);
      unreadable = false;
    } catch (err) {
      // One bad update must not take the page down; say so and wait for the next.
      console.error('netglobe: could not show an update', err);
      unreadable = true;
    }
    renderStatus();
  };
  // The browser reconnects after a dropped connection by itself, but gives up for good
  // after an HTTP error. Start again in that case.
  source.onerror = () => {
    if (source.readyState === EventSource.CLOSED) setTimeout(connect, 2000);
  };
}

setInterval(() => {
  const now = Date.now() - lastMessageAt > LOST_AFTER_MS;
  if (now !== lost) { lost = now; renderStatus(); }
}, 1000);

connect();
