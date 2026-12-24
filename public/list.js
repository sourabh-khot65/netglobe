// The connection list: one row per connection, updated in place once a second, with
// search, filter chips and sorting. Public connections first, then a "Local network" group.
import { el, endpoint, phase, rate, setText, where } from './util.js';

const $ = (id) => document.getElementById(id);

export function createList(root, onSelect) {
  const rows = new Map(); // connection id -> row
  const sections = { public: el('div', 'rows'), local: el('div', 'rows') };
  const localHead = el('h3', '', 'Local network');
  root.append(sections.public, localHead, sections.local);
  let selectedId = null;
  let filter = 'all';
  let sort = 'rate';
  let query = '';
  let listening = 0;
  let started = false;

  function row(id) {
    let r = rows.get(id);
    if (r) return r;
    r = { el: el('button', started ? 'row new' : 'row'), heat: 0, badge: el('span', 'badge'), app: el('span', 'app'),
      down: el('span', 'rate down mono'), addr: el('span', 'addr mono'), meta: el('span', 'meta'),
      up: el('span', 'rate up mono'), barDown: el('b', 'down'), barUp: el('b', 'up') };
    r.el.type = 'button';
    r.el.dataset.id = id;
    r.el.setAttribute('aria-pressed', String(id === selectedId));
    const second = el('span', 'second');
    second.append(r.meta, r.addr);
    const bar = el('i', 'bar');
    bar.append(r.barDown, r.barUp);
    r.el.append(r.badge, r.app, r.down, second, r.up, bar);
    rows.set(id, r);
    return r;
  }

  function fill(r, c, status, top) {
    const [badge, kind] = phase(c);
    setText(r.badge, badge);
    r.badge.className = `badge ${kind}`;
    r.badge.title = c.proto === 'udp' ? 'UDP: connectionless, no state' : `TCP state: ${c.state}`;
    setText(r.app, c.process || 'Unknown process');
    setText(r.addr, endpoint(c.hostname || c.remoteAddr, c.remotePort));
    r.addr.title = c.hostname ? `${c.hostname} is the reverse DNS name of ${c.remoteAddr}` : '';
    setText(r.meta, [where(c, status.geo), c.service || String(c.proto).toUpperCase(), c.hostname && 'reverse DNS'].filter(Boolean).join(' · '));
    setText(r.down, rate('↓', c.rateIn));
    setText(r.up, rate('↑', c.rateOut));
    r.down.classList.toggle('zero', !c.rateIn);
    r.up.classList.toggle('zero', !c.rateOut);
    // A thin bar under the row, as long as this connection is busy next to the busiest.
    // Scaled, not resized: a transform eases without re-laying-out hundreds of rows.
    const down = (c.rateIn ?? 0) / top;
    r.barDown.style.transform = `scaleX(${down.toFixed(3)})`;
    r.barUp.style.transform = `translateX(${(down * 100).toFixed(1)}%) scaleX(${((c.rateOut ?? 0) / top).toFixed(3)})`;
    r.heat = r.heat * 0.7 + ((c.rateIn ?? 0) + (c.rateOut ?? 0)) * 0.3; // smoothed, for a calm sort
  }

  // A closed connection fades for 2 s (in CSS), then its row goes.
  function close(id, r) {
    rows.delete(id);
    r.el.classList.add('closing');
    r.el.disabled = true;
    setTimeout(() => r.el.remove(), 2000);
  }

  const matches = (c) => (filter === 'all' || (filter === 'tcp' || filter === 'udp' ? c.proto === filter : (c.scope === 'public') === (filter === 'public')))
    && (!query || [c.process, c.remoteAddr, c.hostname, c.remotePort, c.service, c.proto, c.state, c.geo?.city, c.geo?.country, c.geo?.countryCode]
      .join(' ').toLowerCase().includes(query));

  // Hides what the search and chips exclude, and puts rows in order. Rows are moved only
  // when the order really changed, and never under the pointer or keyboard focus.
  function arrange() {
    const lists = { public: [], local: [] };
    let visible = 0;
    for (const r of rows.values()) {
      r.el.hidden = !matches(r.c);
      if (!r.el.hidden) visible++;
      lists[r.c.scope === 'public' ? 'public' : 'local'].push(r);
    }
    const busy = root.matches(':hover') || root.querySelector(':focus-visible');
    const app = (r) => (r.c.process || '').toLowerCase();
    for (const [name, list] of Object.entries(lists)) {
      list.sort((a, b) => (sort === 'app' && app(a).localeCompare(app(b))) || b.heat - a.heat);
      const section = sections[name];
      const current = [...section.children].filter((node) => !node.classList.contains('closing'));
      const wanted = list.map((r) => r.el);
      const added = wanted.filter((node) => node.parentNode !== section);
      // prepend, so rows that are fading out sink to the end instead of leaving holes
      if (busy) section.append(...added);
      else if (added.length || wanted.some((node, i) => node !== current[i])) section.prepend(...wanted);
    }
    localHead.hidden = !lists.local.some((r) => !r.el.hidden);
    const empty = $('empty');
    empty.hidden = visible > 0;
    setText(empty, rows.size ? 'Nothing matches the search and filters.' : 'No connections right now.');
    setText($('panel-sub'), `${visible === rows.size ? rows.size : `${visible} of ${rows.size}`} · ${listening} listening`);
  }

  root.addEventListener('click', (e) => {
    const button = e.target.closest('.row');
    if (button) onSelect(button.dataset.id);
  });
  // Tab reaches every row; the arrow keys are the quick way through a long list.
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...root.querySelectorAll('.row:enabled:not([hidden])')];
    const next = all[all.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1)];
    if (next) { next.focus(); e.preventDefault(); }
  });
  $('search').addEventListener('input', (e) => { query = e.target.value.trim().toLowerCase(); arrange(); });
  for (const [id, set] of [['filters', (v) => { filter = v; }], ['sorts', (v) => { sort = v; }]]) {
    $(id).addEventListener('click', (e) => {
      const chip = e.target.closest('button');
      if (!chip) return;
      set(chip.dataset.filter ?? chip.dataset.sort);
      for (const other of $(id).children) other.setAttribute('aria-pressed', String(other === chip));
      arrange();
    });
  }

  return {
    update(connections, status, listeningCount) {
      listening = listeningCount;
      const live = new Set();
      const top = Math.max(1, ...connections.map((c) => (c.rateIn ?? 0) + (c.rateOut ?? 0)));
      for (const c of connections) {
        live.add(c.id);
        const r = row(c.id);
        r.c = c;
        fill(r, c, status, top);
      }
      for (const [id, r] of rows) if (!live.has(id)) close(id, r);
      started = true;
      arrange();
    },

    select(id) {
      rows.get(selectedId)?.el.setAttribute('aria-pressed', 'false');
      selectedId = id;
      const selected = rows.get(id)?.el;
      selected?.setAttribute('aria-pressed', 'true');
      selected?.scrollIntoView({ block: 'nearest' });
    },
  };
}
