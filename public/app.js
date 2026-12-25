// netglobe dashboard: reads one snapshot a second from /events (server-sent events) and
// shows it as a globe, totals, summary panels, a connection list and status banners.
import { createGlobe } from './globe.js';
import { createList } from './list.js';
import { showDetail } from './detail.js';
import { recordMissed, showFocus, updatePanels } from './panels.js';
import { createSession } from './session.js';
import { FACETS, appOf, el, human, inFocus, isPublic, peerOf, placeKey, reducedMotion, setText, watchHover } from './util.js';

const $ = (id) => document.getElementById(id);
const LOST_AFTER_MS = 3000;
const HOME_KEY = 'netglobe.home';
const narrow = matchMedia('(max-width: 799px)');

let snapshot = null;      // the snapshot on screen: the last one received, unless paused
let paused = false;       // the screen is frozen; snapshots still arrive and are counted
let held = null;          // the last snapshot received while paused
let lastMessageAt = Date.now();
let lost = false;         // no message for LOST_AFTER_MS
let unreadable = false;   // the last message could not be shown
let selected = null;      // the selected connection, as last seen
let focus = null;         // the country, network or service the list and globe are narrowed to: { kind, value }
const session = createSession(appOf); // bytes moved since the page was opened
let savedHome = loadHome(); // where the user said they are; it wins over the automatic position
let picking = false;      // the next click on the globe sets your position
const bare = () => document.body.classList.contains('bare'); // the panels are hidden
let browserHome = null;   // where the browser says this device is
// The server's position is where the internet provider is registered, often another city.
// The browser's own (it asks once) is this device's, so it wins when it is allowed.
const homeNow = () => savedHome ?? browserHome ?? snapshot?.home ?? null;
const showGlobe = () => snapshot && globe?.update(snapshot.connections, homeNow(), { noBytes: snapshot.status.bytes === 'none', mayPickHome: picking || !homeNow() });

const globe = createGlobe($('globe'), {
  // An arc or dot was clicked: select the busiest connection that lands there.
  onPick(key) {
    const there = snapshot.connections.filter((c) => placeKey(c.geo) === key);
    const busiest = there.sort((a, b) => (b.rateIn ?? 0) + (b.rateOut ?? 0) - (a.rateIn ?? 0) - (a.rateOut ?? 0))[0];
    if (busiest) select(busiest.id, true);
  },
  // A lit country was clicked: narrow to it, as its line in Top countries does.
  onCountry(code) {
    const there = snapshot.connections.find((c) => isPublic(c) && c.geo?.countryCode === code);
    if (there) setFocus({ kind: 'country', value: FACETS.country(there) });
  },
  // The globe was clicked while setting your position, or while netglobe has none.
  onSetHome(position) {
    try { localStorage.setItem(HOME_KEY, JSON.stringify(position)); } catch { /* private mode: keep it for this visit */ }
    setHome(position);
  },
  // The globe fills the window; this moves its centre to the middle of the gap the panels
  // leave, and says how wide the globe should be drawn.
  frame() {
    if (narrow.matches) return { x: 0, y: 0, size: innerWidth * 0.86 };
    if (bare()) return { x: 0, y: 0, size: Math.min(innerWidth, innerHeight) * 0.84 };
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
  // What lies over the globe: place names keep clear of these.
  obstacles: () => [...(bare() ? [document.querySelector('.brand')] : [$('top'), $('left'), $('right'), $('bottom')]),
    $('legend'), $('tools'), ...$('banners').children],
});
const list = createList($('list'), { onSelect: (id) => select(id), onFocus: setFocus, onHover: (test) => globe?.hover(test) });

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

// Narrows the list and the globe to one line of a summary panel. null, or the line that is
// already the focus, shows everything again.
function setFocus(next) {
  const to = next && !(next.kind === focus?.kind && next.value === focus.value) ? { kind: next.kind, value: next.value } : null;
  focus = to;
  showFocus(to);
  list.focus(to);
  globe?.focus(to && ((c) => inFocus(c, to)));
  // In a narrow window the list is above the panels: bring it to where the eye is.
  if (to && narrow.matches) $('connections').scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth' });
}
$('left').addEventListener('click', (e) => {
  const line = e.target.closest('button[data-kind]');
  if (line) setFocus(line.dataset);
});
// A line's value is read when it is needed: the lines of a ranking change what they stand for.
watchHover($('left'), (line) => globe?.hover(line?.dataset.kind ? (c) => inFocus(c, line.dataset) : null));

// Asks the browser where this device is. Refused, unsupported or slow: the provider's city stays.
function locate() {
  if (savedHome || !navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    browserHome = { lat: coords.latitude, lon: coords.longitude };
    showGlobe();
    renderDetail(false);
    renderStatus();
  }, () => {}, { timeout: 10000, maximumAge: 60 * 60 * 1000 });
}
locate();

// Sets your position by hand, or with null goes back to the automatic one.
function setHome(position) {
  savedHome = position;
  picking = false;
  showGlobe();
  renderDetail(false);
  renderStatus();
}
$('set-home').addEventListener('click', () => { picking = !picking; showGlobe(); renderStatus(); });
$('banners').addEventListener('click', (e) => {
  if (e.target.dataset.act === 'cancel') { picking = false; showGlobe(); renderStatus(); }
  if (e.target.dataset.act === 'automatic') {
    try { localStorage.removeItem(HOME_KEY); } catch { /* private mode: nothing was stored */ }
    setHome(null);
    locate();
  }
});

// Hides every panel and leaves the globe, for looking and for screenshots.
function togglePanels() {
  const hidden = document.body.classList.toggle('bare');
  $('toggle-panels').setAttribute('aria-pressed', String(hidden));
  setText($('toggle-panels').firstChild, hidden ? 'Show panels' : 'Hide panels');
  globe?.resize();
}
$('toggle-panels').addEventListener('click', togglePanels);

// Freezes what is on screen so a busy moment can be read. Snapshots keep arriving: the
// session totals and the chart go on counting, and resuming shows the latest at once.
function togglePause() {
  paused = !paused;
  $('pause').setAttribute('aria-pressed', String(paused));
  setText($('pause').firstChild, paused ? 'Resume' : 'Pause');
  // Shown as its own predecessor, so the feed skips what opened and closed meanwhile.
  if (!paused && held) { snapshot = held; held = null; render(snapshot, snapshot); }
  renderStatus();
}
$('pause').addEventListener('click', togglePause);

function renderDetail(gone) {
  const home = homeNow();
  showDetail(selected, {
    gone,
    km: selected && globe ? globe.distanceKm(selected.geo) : null,
    homeName: home?.city,
    geoStatus: snapshot?.status.geo,
    members: selected ? snapshot.connections.filter((c) => appOf(c) === appOf(selected) && peerOf(c) === peerOf(selected)) : [],
    rates: list.rates,
  });
}
$('d-close').addEventListener('click', () => select(null));
$('d-member-list').addEventListener('click', (e) => {
  const member = e.target.closest('button');
  if (member) select(member.dataset.id, true);
});
// Escape undoes one thing at a time, the most recent kind first: text in the search box,
// location picking, the selection, then the focus.
addEventListener('keydown', (e) => {
  const search = $('search');
  const typing = e.target.matches('input');
  const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
  if (e.key === 'Escape' && e.target === search) {
    e.preventDefault(); // the browser would clear the box without telling the list
    if (search.value) { search.value = ''; search.dispatchEvent(new Event('input')); } else search.blur();
  } else if (e.key === 'Escape' && picking) { picking = false; showGlobe(); renderStatus(); }
  else if (e.key === 'Escape' && selected) select(null);
  else if (e.key === 'Escape' && focus) setFocus(null);
  else if (e.key === '/' && plain && !typing) {
    e.preventDefault(); // or the slash is typed into the box
    if (bare()) {
      togglePanels();
      // A hidden box cannot take the focus, and the panels are back only two frames on.
      requestAnimationFrame(() => requestAnimationFrame(() => search.focus()));
    } else search.focus();
  } else if (e.key.toLowerCase() === 'h' && plain && !typing) togglePanels();
  else if (e.key.toLowerCase() === 'p' && plain && !typing) togglePause();
});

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

  // The headline, the summary panels and the feed are about the internet only; the list
  // has everything, behind its Internet / Local switch.
  const internet = connections.filter(isPublic);
  const totals = session(connections);
  // A copy: the totals go on counting while paused, and the list must not see that.
  list.update(connections, status, snap.listening, new Map([...totals.apps].map(([name, bytes]) => [name, [...bytes]])));
  showGlobe();
  updatePanels(snap, internet, opened.filter(isPublic), closed.filter(isPublic));

  // Keep the detail card on a connection that just closed; only its globe highlight goes.
  if (selected) {
    const now = connections.find((c) => c.id === selected.id);
    if (now) selected = now; else globe?.select(null);
    renderDetail(!now);
  }

  const sum = (field) => internet.reduce((total, c) => total + (c[field] ?? 0), 0);
  const distinct = (keyOf) => new Set(internet.map(keyOf).filter(Boolean)).size;
  for (const [name, value] of [['connections', internet.length], ['local', connections.length - internet.length],
    ['countries', distinct((c) => c.geo?.countryCode || c.geo?.country)], ['networks', distinct((c) => c.asn ?? c.org)]]) {
    tween($(`stat-${name}`), value, (v) => setText($(`stat-${name}`), String(Math.round(v))));
  }
  for (const [name, field] of [['down', 'rateIn'], ['up', 'rateOut']]) {
    const show = (v) => {
      const [value, unit] = status.bytes === 'none' ? ['n/a', ''] : human(v).split(' ');
      setText($(`stat-${name}`), value);
      setText($(`unit-${name}`), unit && `${unit}/s`);
    };
    tween($(`stat-${name}`), sum(field), show);
    setText($(`total-${name}`), `${human(totals[name])} this session`); // hidden when there are no byte counts
  }

  document.body.classList.toggle('no-bytes', status.bytes === 'none'); // hides the colour key
  setText($('legend-idle'), status.bytes === 'none' ? 'Open connection' : 'Open, nothing moving');
  const notes = [
    'Sampled once a second; shorter connections can be missed',
    !status.names && 'Reverse DNS names are off (start with --names)',
    status.bytes === 'tcp' && 'This system reports traffic volume for TCP only',
    status.bytes === 'none' && 'This system does not report traffic volume',
    status.skippedLines > 0 && `${status.skippedLines} unreadable ${status.skippedLines === 1 ? 'line' : 'lines'} of system output skipped`,
  ].filter(Boolean).join(' · ');
  setText($('notes'), notes);
  $('notes').title = notes; // the footer is one line; the rest shows on hover when it is cut
}

// Messages from the server may or may not end in a full stop; more text follows them.
const sentence = (text) => `${text.trim().replace(/[.!?]$/, '')}.`;

// Banners are rebuilt only when their wording changes, so a screen reader hears each once.
let bannerKey = '';
function renderStatus() {
  const latest = held ?? snapshot; // a pause freezes the data, never the news of a fault
  const status = latest?.status;
  const home = homeNow();
  const banners = []; // [kind, title, detail, buttons]
  if (lost) banners.push(['alert', 'Reconnecting', `Lost contact with netglobe on this machine.${snapshot ? ' The last data is still shown.' : ''}`]);
  if (unreadable) banners.push(['alert', 'Unreadable update', 'The dashboard could not read the last update from netglobe.']);
  if (status?.collector === 'error') banners.push(['alert', 'Cannot read connections', `${sentence(status.message || 'The system tool failed')} ${status.stale ? 'Showing the last good sample and retrying.' : 'Retrying.'}`]);
  else if (status?.collector === 'unsupported') banners.push(['alert', 'Unsupported system', status.message || `netglobe cannot read connections on ${latest.platform}.`]);
  else if (status?.stale) banners.push(['note', 'Data is stale', 'Showing an older sample.']);
  if (status?.geo === 'downloading') banners.push(['note', 'Downloading the location database', 'Places appear on the globe when it finishes.']);
  if (status?.geo === 'unavailable') banners.push(['note', 'Location database unavailable', `${status.geoMessage ? `${sentence(status.geoMessage)} ` : ''}It will retry by itself. The list keeps working.`]);
  if (picking) banners.push(['note', 'Set my location', 'Click the globe where you are.', { cancel: 'Cancel', ...(savedHome && (browserHome || snapshot?.home) && { automatic: 'Use the automatic position' }) }]);
  else if (status?.geo === 'ready' && !home && globe) banners.push(['note', 'Your position is unknown', 'Click the globe where you are.']);

  const key = JSON.stringify(banners);
  if (key !== bannerKey) {
    bannerKey = key;
    $('banners').replaceChildren(...banners.map(([kind, title, detail, buttons = {}]) => {
      const banner = el('div', `banner ${kind}`);
      banner.append(el('strong', '', title), el('span', '', detail));
      for (const [act, label] of Object.entries(buttons)) {
        const button = el('button', '', label);
        button.type = 'button';
        button.dataset.act = act;
        banner.append(button);
      }
      if (title.startsWith('Downloading')) banner.append(el('progress'));
      return banner;
    }));
  }
  const progress = $('banners').querySelector('progress');
  if (progress && status?.geoProgress != null) progress.value = status.geoProgress;

  $('set-home').setAttribute('aria-pressed', String(picking));
  $('set-home').hidden = !globe;
  document.body.classList.toggle('picking', picking);
  const old = lost || unreadable || !!status?.stale;
  document.body.classList.toggle('stale', old);
  setText($('live'), !snapshot ? (lost ? 'Offline' : 'Connecting') : paused ? 'Paused' : old ? 'Stale' : 'Live');
  $('live').className = !snapshot ? '' : paused ? 'paused' : old ? '' : 'live';
}

function connect() {
  const source = new EventSource('/events');
  source.onmessage = (event) => {
    lastMessageAt = Date.now();
    lost = false;
    try {
      const next = JSON.parse(event.data);
      if (paused && snapshot) {
        session(next.connections);
        if (held) recordMissed(held.connections.filter(isPublic)); // the last one held is charted when it is shown
        held = next;
      } else {
        const previous = snapshot;
        snapshot = next;
        render(snapshot, previous);
      }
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
