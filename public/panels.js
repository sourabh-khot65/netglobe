// The summary panels: throughput chart, top destinations, services, top apps and the
// activity feed. Everything is worked out here from the snapshots and kept in memory only.
import { el, human, portText, rate, setText, where } from './util.js';

const $ = (id) => document.getElementById(id);
const HISTORY = 60; // seconds on the chart
const ROWS = 5;     // bars per ranking
const FEED = 30;    // lines kept in the feed
const DOWN = '#3fe0ff';
const UP = '#ff9f43';
const SERVICES = ['HTTPS', 'HTTPS (QUIC)', 'DNS', 'SSH', 'Other'];

const history = [];     // { down, up } per snapshot, newest last
const heat = new Map(); // list id -> smoothed values, so bars do not swap places every second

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
  if (canvas.width !== Math.round(width * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const top = niceMax(Math.max(...history.map((h) => Math.max(h.down, h.up))));
  const x = (i) => width - (history.length - 1 - i) * (width / (HISTORY - 1));
  const y = (value) => height - 1 - (value / top) * (height - 18);

  ctx.strokeStyle = 'rgba(140, 165, 255, 0.16)';
  ctx.lineWidth = 1;
  for (const part of [0.5, 1]) {
    const line = Math.round(y(top * part)) + 0.5;
    ctx.beginPath(); ctx.moveTo(0, line); ctx.lineTo(width, line); ctx.stroke();
  }
  ctx.font = `11px ${getComputedStyle(canvas).fontFamily}`;
  ctx.fillStyle = '#93a0c0';
  ctx.fillText(`${human(top)}/s`, 0, 10);

  for (const [field, colour, fill] of [['down', DOWN, 'rgba(63, 224, 255, 0.16)'], ['up', UP, 'rgba(255, 159, 67, 0.12)']]) {
    ctx.beginPath();
    history.forEach((h, i) => (i ? ctx.lineTo(x(i), y(h[field])) : ctx.moveTo(x(i), y(h[field]))));
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.75;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.lineTo(width, height); ctx.lineTo(x(0), height); ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }
}

// Fills a ranked list of bars in place. items: [{ name, value }]. Values are smoothed
// over a few seconds, so the order and the numbers stay readable.
function bars(list, items, format) {
  const smooth = heat.get(list.id) ?? heat.set(list.id, new Map()).get(list.id);
  const live = new Set(items.map((item) => item.name));
  for (const key of smooth.keys()) if (!live.has(key)) smooth.delete(key);
  for (const item of items) {
    item.heat = (smooth.get(item.name) ?? item.value) * 0.7 + item.value * 0.3;
    smooth.set(item.name, item.heat);
    item.text = format(item.heat);
  }
  const ranked = items.sort((a, b) => b.heat - a.heat).slice(0, ROWS);
  const most = Math.max(...ranked.map((item) => item.heat), 1);
  while (list.childElementCount > ranked.length) list.lastChild.remove();
  ranked.forEach((item, i) => {
    let row = list.children[i];
    if (!row) {
      row = el('li');
      row.append(el('span', 'name'), el('span', 'value mono'), el('i'));
      row.lastChild.append(el('b'));
      list.append(row);
    }
    setText(row.children[0], item.name);
    setText(row.children[1], item.text);
    row.lastChild.firstChild.style.width = `${Math.max(1.5, (item.heat / most) * 100).toFixed(1)}%`;
  });
}

// Sums connections into [{ name, value }] by a key, for the bar lists.
function tally(connections, keyOf, byCount) {
  const groups = new Map();
  for (const c of connections) {
    const key = keyOf(c);
    if (!key) continue;
    const g = groups.get(key) ?? groups.set(key, { name: key, count: 0, bytes: 0 }).get(key);
    g.count++;
    g.bytes += (c.rateIn ?? 0) + (c.rateOut ?? 0);
  }
  return [...groups.values()].map((g) => ({ name: g.name, value: byCount ? g.count : g.bytes }));
}

function feedLine(kind, c, geoStatus, at) {
  const line = el('li', kind);
  line.append(
    el('time', 'mono', new Date(at).toLocaleTimeString([], { hour12: false })),
    el('span', 'what', kind),
    el('span', 'who', c.process || 'Unknown process'),
    el('span', 'mono', `${portText(c)}${c.geo ? ' to ' : ' · '}${where(c, geoStatus)}`),
  );
  return line;
}

// snap: a snapshot. opened, closed: the connections that appeared and vanished since the
// one before.
export function updatePanels(snap, opened, closed) {
  const { connections, status } = snap;
  const byCount = status.bytes === 'none';

  history.push({
    down: connections.reduce((sum, c) => sum + (c.rateIn ?? 0), 0),
    up: connections.reduce((sum, c) => sum + (c.rateOut ?? 0), 0),
  });
  if (history.length > HISTORY) history.shift();
  $('chart').hidden = byCount;
  const now = history.at(-1);
  setText($('chart-note'), byCount ? 'This system does not report traffic volume, so there is nothing to chart.'
    : `${rate('↓', now.down)}  ${rate('↑', now.up)}  peak ${human(Math.max(...history.map((h) => Math.max(h.down, h.up))))}/s`);
  if (!byCount) drawChart();

  const by = byCount ? 'by connections' : 'by traffic';
  setText($('destinations-by'), by);
  setText($('apps-by'), by);
  const format = byCount ? (value) => String(Math.round(value)) : (value) => `${human(value)}/s`;
  bars($('destinations'), tally(connections, (c) => c.geo?.country || c.geo?.countryCode, byCount), format);
  bars($('apps'), tally(connections, (c) => c.process || 'Unknown process', byCount), format);

  const counts = SERVICES.map((name) => connections.filter((c) => (SERVICES.includes(c.service) ? c.service : 'Other') === name).length);
  const segments = $('services');
  const key = $('services-key');
  SERVICES.forEach((name, i) => {
    if (!segments.children[i]) {
      segments.append(el('i', `s${i}`));
      const item = el('li');
      item.append(el('i', `s${i}`), el('span', '', name), el('b', 'mono'));
      key.append(item);
    }
    segments.children[i].style.flexGrow = counts[i];
    setText(key.children[i].lastChild, String(counts[i]));
  });

  const feed = $('feed');
  const events = [...opened.map((c) => ['opened', c]), ...closed.map((c) => ['closed', c])];
  for (const [kind, c] of events.slice(0, 8)) feed.prepend(feedLine(kind, c, status.geo, snap.ts));
  if (events.length > 8) feed.prepend(el('li', 'more', `and ${events.length - 8} more in the same second`));
  while (feed.childElementCount > FEED) feed.lastChild.remove();
}
