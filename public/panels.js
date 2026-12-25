// The summary panels: the traffic chart, top countries, top networks, services and the
// activity feed. All of them are about internet (public) connections only: loopback and
// local-network chatter would drown the picture. Worked out from the snapshots and kept in
// memory only.
import { el, human, isPublic, portText, remote, setText, shortOrg } from './util.js';

const $ = (id) => document.getElementById(id);
const HISTORY = 60; // seconds on the chart
const ROWS = 5;     // lines per ranking
const FEED = 30;    // lines kept in the feed
const SERIES = [['down', '63, 224, 255'], ['up', '255, 159, 67']]; // field, colour as r, g, b
const SERVICES = ['HTTPS', 'HTTPS (QUIC)', 'DNS', 'SSH', 'Other'];

const history = [];     // { down, up } per snapshot, newest last
const heat = new Map(); // list id -> smoothed values, so lines do not swap places every second

// Rounds up to 1, 2 or 5 times a power of ten: a tidy top for the chart's scale.
function niceMax(value) {
  const power = 10 ** Math.floor(Math.log10(Math.max(value, 1000)));
  return [1, 2, 5, 10].map((m) => m * power).find((m) => m >= value);
}

function drawChart() {
  const canvas = $('chart');
  const ratio = devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);

  // The samples there are always span the full width, so the first seconds already read
  // as a chart; the label under it says how much time that is.
  const points = history.length === 1 ? [history[0], history[0]] : history;
  const top = niceMax(Math.max(...points.map((h) => Math.max(h.down, h.up))));
  const floor = height - 15; // room for the time labels
  const x = (i) => (i / (points.length - 1)) * width;
  const y = (value) => floor - (value / top) * (floor - 14);

  ctx.font = `10px ${getComputedStyle(canvas).fontFamily}`;
  ctx.lineWidth = 1;
  for (const part of [0, 0.5, 1]) {
    const at = Math.round(y(top * part)) + 0.5;
    ctx.strokeStyle = `rgba(140, 165, 255, ${part ? 0.16 : 0.32})`;
    ctx.beginPath(); ctx.moveTo(0, at); ctx.lineTo(width, at); ctx.stroke();
    ctx.fillStyle = '#8492b4';
    if (part) ctx.fillText(`${human(top * part)}/s`, 0, at - 4);
  }
  ctx.fillText(`${history.length - 1} s ago`, 0, height - 2);
  ctx.textAlign = 'right';
  ctx.fillText('now', width, height - 2);
  ctx.textAlign = 'left';

  for (const [field, rgb] of SERIES) {
    ctx.beginPath();
    points.forEach((h, i) => (i ? ctx.lineTo(x(i), y(h[field])) : ctx.moveTo(x(i), y(h[field]))));
    ctx.strokeStyle = `rgb(${rgb})`;
    ctx.lineWidth = 1.75;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.lineTo(width, floor); ctx.lineTo(0, floor); ctx.closePath();
    const fill = ctx.createLinearGradient(0, 14, 0, floor);
    fill.addColorStop(0, `rgba(${rgb}, 0.34)`);
    fill.addColorStop(1, `rgba(${rgb}, 0.03)`);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.beginPath(); ctx.arc(width - 2.5, y(points.at(-1)[field]), 2.5, 0, 7); ctx.fillStyle = `rgb(${rgb})`; ctx.fill();
  }
}
addEventListener('resize', () => history.length && drawChart());

// Sums connections into [{ name, count, bytes }] by a key.
function tally(connections, keyOf) {
  const groups = new Map();
  for (const c of connections) {
    const name = keyOf(c);
    if (!name) continue;
    const g = groups.get(name) ?? groups.set(name, { name, count: 0, bytes: 0 }).get(name);
    g.count++;
    g.bytes += (c.rateIn ?? 0) + (c.rateOut ?? 0);
  }
  return [...groups.values()];
}

// Fills a ranking in place: the busiest first, then the ones with most connections. Each
// line has a block as long as its share of connections and, along its bottom edge, a line
// as long as its share of traffic. Traffic is smoothed over a few seconds, so the order
// and the numbers stay readable.
function ranking(list, items, byCount) {
  const smooth = heat.get(list.id) ?? heat.set(list.id, new Map()).get(list.id);
  const live = new Set(items.map((item) => item.name));
  for (const key of smooth.keys()) if (!live.has(key)) smooth.delete(key);
  for (const item of items) {
    item.heat = (smooth.get(item.name) ?? item.bytes) * 0.7 + item.bytes * 0.3;
    smooth.set(item.name, item.heat);
  }
  const ranked = items.sort((a, b) => b.heat - a.heat || b.count - a.count || a.name.localeCompare(b.name)).slice(0, ROWS);
  const mostCount = Math.max(...items.map((item) => item.count), 1);
  const mostHeat = Math.max(...items.map((item) => item.heat), 1);
  while (list.childElementCount > ranked.length) list.lastChild.remove();
  ranked.forEach((item, i) => {
    let row = list.children[i];
    if (!row) {
      row = el('li');
      row.append(el('i', 'share'), el('i', 'flow'), el('span', 'name'), el('span', 'count mono'), el('span', 'value mono'));
      list.append(row);
    }
    const [share, flow, name, count, value] = row.children;
    share.style.transform = `scaleX(${(item.count / mostCount).toFixed(3)})`;
    flow.style.transform = `scaleX(${(item.heat / mostHeat).toFixed(3)})`;
    setText(name, item.name);
    setText(count, String(item.count));
    setText(value, byCount ? '' : item.heat < 0.5 ? 'idle' : `${human(item.heat)}/s`);
    value.classList.toggle('zero', item.heat < 0.5);
  });
}

function feedLine(kind, c, geoStatus, at) {
  const line = el('li', kind);
  line.append(
    el('time', 'mono', new Date(at).toLocaleTimeString([], { hour12: false })),
    el('span', 'what', kind),
    el('span', 'who', c.process || 'Unknown process'),
    el('span', 'to', remote(c, geoStatus)),
    el('span', 'mono', portText(c)),
  );
  return line;
}

// snap: a snapshot. internet: its public connections. opened, closed: the public
// connections that appeared and vanished since the snapshot before.
export function updatePanels(snap, internet, opened, closed) {
  const { status } = snap;
  const byCount = status.bytes === 'none';
  const sum = (list, field) => list.reduce((total, c) => total + (c[field] ?? 0), 0);

  history.push({ down: sum(internet, 'rateIn'), up: sum(internet, 'rateOut') });
  if (history.length > HISTORY) history.shift();
  const now = history.at(-1);
  const local = snap.connections.filter((c) => !isPublic(c));
  const localRate = sum(local, 'rateIn') + sum(local, 'rateOut');
  $('throughput').classList.toggle('none', byCount);
  setText($('now-down'), `${human(now.down)}/s`);
  setText($('now-up'), `${human(now.up)}/s`);
  setText($('chart-peak'), `peak ${human(Math.max(...history.map((h) => Math.max(h.down, h.up))))}/s`);
  setText($('chart-note'), byCount ? 'This system does not report traffic volume, so there is nothing to chart.'
    : localRate >= 1 ? `Local traffic, not counted: ${human(localRate)}/s` : '');
  if (!byCount) drawChart();

  for (const small of document.querySelectorAll('.by')) setText(small, byCount ? 'connections' : 'connections · traffic');
  ranking($('countries'), tally(internet, (c) => c.geo?.country || c.geo?.countryCode), byCount);
  ranking($('networks'), tally(internet, (c) => shortOrg(c.org)), byCount);

  const counts = SERVICES.map((name) => internet.filter((c) => (SERVICES.includes(c.service) ? c.service : 'Other') === name).length);
  const segments = $('services');
  const key = $('services-key');
  SERVICES.forEach((name, i) => {
    if (!segments.children[i]) {
      segments.append(el('i', `s${i}`));
      const item = el('li');
      item.append(el('i', `s${i}`), el('span', '', name.replace('HTTPS (QUIC)', 'QUIC')), el('b', 'mono'));
      key.append(item);
    }
    segments.children[i].style.flexGrow = counts[i];
    setText(key.children[i].lastChild, String(counts[i]));
    key.children[i].classList.toggle('zero', !counts[i]);
  });

  const feed = $('feed');
  const events = [...opened.map((c) => ['opened', c]), ...closed.map((c) => ['closed', c])];
  for (const [kind, c] of events.slice(0, 8)) feed.prepend(feedLine(kind, c, status.geo, snap.ts));
  if (events.length > 8) feed.prepend(el('li', 'more', `and ${events.length - 8} more in the same second`));
  while (feed.childElementCount > FEED) feed.lastChild.remove();
}
