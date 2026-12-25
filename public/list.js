// The connection list, grouped by app. A group is one header line (app, connections,
// countries, total rate) that opens to show its connections. Only open groups have rows in
// the page, and everything is updated in place once a second.
import { appOf, el, endpoint, focusName, human, inFocus, isPublic, peerOf, phase, rate, remote, setText, watchHover } from './util.js';

const $ = (id) => document.getElementById(id);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// The rates shown are averages over this many seconds, and the order follows the same
// numbers: what a line says and where it sits always agree, and neither jumps every second.
const WINDOW = 5;
const KINDS = { country: ['Country', 'in'], network: ['Network', 'on'], service: ['Service', 'using'] };

// Shows a pair of rates: both, or one quiet "idle", or nothing when the system gives none.
function showRates(l, rateIn, rateOut) {
  const idle = rateIn != null && rateOut != null && !rateIn && !rateOut;
  setText(l.down, idle ? 'idle' : rate('↓', rateIn));
  setText(l.up, idle ? '' : rate('↑', rateOut));
  l.down.classList.toggle('zero', !rateIn);
  l.up.classList.toggle('zero', !rateOut);
}

// A thin bar along the bottom of a line: download then upload, as long as this line is
// busy next to the busiest. Scaled, not resized: a transform eases without a new layout.
function showBar(l, rateIn, rateOut, top) {
  const down = (rateIn ?? 0) / top;
  l.bar.firstChild.style.transform = `scaleX(${down.toFixed(3)})`;
  l.bar.lastChild.style.transform = `translateX(${(down * 100).toFixed(1)}%) scaleX(${((rateOut ?? 0) / top).toFixed(3)})`;
}

// The parts a group header and a connection row share: a marker, a title, a second line,
// two rates and the bar.
function line(className) {
  const l = { el: el('button', className), mark: el('i'), title: el('span', 'title'), second: el('span', 'second'),
    down: el('span', 'rate down mono'), up: el('span', 'rate up mono'), bar: el('i', 'bar') };
  l.el.type = 'button';
  l.bar.append(el('b', 'down'), el('b', 'up'));
  l.el.append(l.mark, l.title, l.down, l.second, l.up, l.bar);
  return l;
}

// Puts a parent's children in the wanted order, moving only the ones out of place. Rows
// that are fading out are not in the list and sink to the end.
function reorder(parent, wanted) {
  wanted.forEach((node, i) => { if (parent.children[i] !== node) parent.insertBefore(node, parent.children[i] ?? null); });
}

// onSelect(id): a connection's row was chosen. onFocus(null): the focus chip was cleared.
// onHover(test): the pointer or the keyboard focus is on a line; test says which
// connections that line stands for, and is null when it is on none.
export function createList(root, { onSelect, onFocus, onHover }) {
  const groups = new Map(); // app name -> group
  const open = new Set();   // names of the groups the user opened
  const recent = new Map(); // connection id -> its last few [rateIn, rateOut]
  const flow = new Map();   // connection id -> [rateIn, rateOut] averaged over them
  let connections = [];
  let status = {};
  let listening = 0;
  let totals = new Map();   // app name -> [internet, local] bytes since the page opened
  let focus = null;         // { kind, value } from a summary panel: only its connections show
  let selectedId = null;
  let scope = 'public';
  let proto = null;
  let sort = 'rate';
  let query = '';
  let started = false;

  function group(name) {
    let g = groups.get(name);
    if (g) return g;
    g = { ...line('group'), name, rows: new Map(), body: el('div', 'rows'), box: el('section') };
    g.mark.className = 'chevron';
    g.box.append(g.el, g.body);
    groups.set(name, g);
    return g;
  }

  function row(g, key) {
    let r = g.rows.get(key);
    if (r) return r;
    r = { ...line(started ? 'row new' : 'row'), badge: el('span', 'badge'), meta: el('span'), addr: el('span', 'addr mono') };
    r.second.append(r.badge, r.meta, r.addr);
    g.rows.set(key, r);
    return r;
  }

  // item: the connections of one app to one server and port, busiest first.
  function fillRow(r, item, top) {
    // The line stands for the selected connection if it holds it, else for its busiest.
    const c = item.members.find((m) => m.id === selectedId) ?? item.members[0];
    r.el.dataset.id = c.id;
    const [badge, kind] = phase(c);
    r.mark.className = `dot ${kind}`;
    r.mark.title = c.proto === 'udp' ? 'UDP: connectionless, no state' : `TCP state: ${c.state}`;
    setText(r.badge, badge);
    r.badge.className = `badge ${kind}`;
    r.badge.hidden = !badge;
    setText(r.title, remote(c, status.geo));
    setText(r.meta, [c.service || (c.proto === 'udp' ? '' : 'TCP'), item.members.length > 1 && `${item.members.length} connections`,
      c.hostname && 'reverse DNS'].filter(Boolean).join(' · '));
    setText(r.addr, endpoint(c.hostname || c.remoteAddr, c.remotePort));
    r.addr.title = c.hostname ? `${c.hostname} is the reverse DNS name of ${c.remoteAddr}` : '';
    showRates(r, item.rateIn, item.rateOut);
    showBar(r, item.rateIn, item.rateOut, top);
    r.el.setAttribute('aria-pressed', String(c.id === selectedId));
  }

  function showChip(shown) {
    $('focus').hidden = !focus;
    if (!focus) return;
    setText($('focus-kind'), KINDS[focus.kind][0]);
    setText($('focus-name'), focusName(focus));
    setText($('focus-count'), count(shown, 'connection', 'connections'));
    $('focus-clear').setAttribute('aria-label', `Clear the filter: ${focusName(focus)}`);
  }

  // A closed connection fades for 2 s (in CSS), then its row goes.
  function closeRow(r) {
    r.el.classList.add('closing');
    r.el.disabled = true;
    setTimeout(() => r.el.remove(), 2000);
  }

  const inScope = (c) => scope === 'all' || isPublic(c) === (scope === 'public');
  const matches = (c) => inScope(c) && (!proto || c.proto === proto) && (!focus || inFocus(c, focus))
    && (!query || [c.process, c.remoteAddr, c.hostname, c.remotePort, c.service, c.proto, c.state, c.org, c.asn && `AS${c.asn}`, c.geo?.city, c.geo?.country, c.geo?.countryCode]
      .join(' ').toLowerCase().includes(query));
  // A rate (0: in, 1: out) summed over some connections, or null when the system reports
  // it for none of them.
  const total = (list, i) => (list.some((c) => flow.get(c.id)[i] != null) ? list.reduce((sum, c) => sum + (flow.get(c.id)[i] ?? 0), 0) : null);
  const heat = (c) => (flow.get(c.id)[0] ?? 0) + (flow.get(c.id)[1] ?? 0);

  // closing: this is a new snapshot, so a row that is gone stands for connections that
  // closed and fades out. After a change of filter the rows that no longer match just go.
  function render(closing) {
    const found = new Map(); // app name -> its connections that pass the search and chips
    let shown = 0;
    for (const c of connections) {
      if (!matches(c)) continue;
      shown++;
      const name = appOf(c);
      (found.get(name) ?? found.set(name, []).get(name)).push(c);
    }
    for (const [name, g] of groups) if (!found.has(name)) { g.box.remove(); groups.delete(name); }

    for (const [name, list] of found) {
      const g = group(name);
      g.list = list.sort((a, b) => heat(b) - heat(a) || (a.id < b.id ? -1 : 1));
      g.rateIn = total(list, 0);
      g.rateOut = total(list, 1);
      g.heat = (g.rateIn ?? 0) + (g.rateOut ?? 0);
      // The app's bytes since the page opened, for the kind of connection on show.
      const [internet, localBytes] = totals.get(name) ?? [0, 0];
      g.total = status.bytes === 'none' ? 0 : scope === 'public' ? internet : scope === 'local' ? localBytes : internet + localBytes;
      const countries = new Set(list.map((c) => c.geo?.countryCode || c.geo?.country).filter(Boolean)).size;
      const local = list.filter((c) => !isPublic(c)).length;
      setText(g.title, name);
      setText(g.second, [count(list.length, 'connection', 'connections'), countries && count(countries, 'country', 'countries'),
        local && (local === list.length ? 'local' : `${local} local`), g.total > 0 && `${human(g.total)} session`].filter(Boolean).join(' · '));
      showRates(g, g.rateIn, g.rateOut);

      // A search or a focus opens every group it finds something in: the matches are what
      // was asked for.
      g.isOpen = open.has(name) || !!query || !!focus;
      g.el.setAttribute('aria-expanded', String(g.isOpen));
      const peers = new Map();
      for (const c of g.list) (peers.get(peerOf(c)) ?? peers.set(peerOf(c), []).get(peerOf(c))).push(c);
      g.items = [...peers].map(([key, members]) => ({ key, members, rateIn: total(members, 0), rateOut: total(members, 1),
        heat: members.reduce((sum, c) => sum + heat(c), 0) })).sort((a, b) => b.heat - a.heat || (a.key < b.key ? -1 : 1));
    }
    const top = Math.max(1, ...[...groups.values()].flatMap((g) => g.items.map((item) => item.heat)));
    for (const g of groups.values()) {
      const live = new Set(g.isOpen ? g.items.map((item) => item.key) : []);
      for (const [key, r] of g.rows) {
        if (live.has(key)) continue;
        g.rows.delete(key);
        if (g.isOpen && closing) closeRow(r); else r.el.remove();
      }
      if (g.isOpen) for (const item of g.items) fillRow(row(g, item.key), item, top);
    }
    const most = Math.max(1, ...[...groups.values()].map((g) => g.heat));

    // Nothing is moved under the pointer or the keyboard focus; new lines go to the end.
    const busy = root.matches(':hover') || root.querySelector(':focus-visible');
    const place = (parent, wanted) => (busy ? parent.append(...wanted.filter((node) => !node.parentNode)) : reorder(parent, wanted));
    const ordered = [...groups.values()].sort((a, b) => (sort === 'name' && a.name.localeCompare(b.name)) || (sort === 'total' && b.total - a.total)
      || b.heat - a.heat || b.list.length - a.list.length || a.name.localeCompare(b.name));
    place(root, ordered.map((g) => g.box));
    for (const g of ordered) {
      showBar(g, g.rateIn, g.rateOut, most);
      place(g.body, g.items.filter((item) => g.rows.has(item.key)).map((item) => g.rows.get(item.key).el));
    }

    const internet = connections.filter(isPublic).length;
    [internet, connections.length - internet, connections.length].forEach((n, i) => setText($('scopes').children[i].lastChild, String(n)));
    const empty = $('empty');
    empty.hidden = shown > 0;
    setText(empty, !connections.length ? 'No connections right now.'
      : focus && !connections.some((c) => inFocus(c, focus)) ? `Nothing ${KINDS[focus.kind][1]} ${focusName(focus)} right now.`
      : query || proto || focus ? 'Nothing matches the search and filters.'
        : scope === 'public' ? 'No internet connections right now. Local ones are under Local.' : 'No local connections right now.');
    setText($('panel-sub'), `${count(groups.size, 'app', 'apps')} · ${listening} listening`);
    showChip(shown);
  }

  root.addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.id) { onSelect(button.dataset.id); return; }
    const { name } = [...groups.values()].find((g) => g.el === button);
    if (!open.delete(name)) open.add(name);
    render();
  });
  // Tab reaches every line; the arrow keys are the quick way through a long list.
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...root.querySelectorAll('button:enabled')];
    const next = all[all.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1)];
    if (next) { next.focus(); e.preventDefault(); }
  });
  $('search').addEventListener('input', (e) => { query = e.target.value.trim().toLowerCase(); render(); });
  $('focus-clear').addEventListener('click', () => {
    $('scopes').querySelector('[aria-pressed="true"]').focus(); // the chip is about to go; keep the keyboard's place
    onFocus(null);
  });
  watchHover(root, (button) => {
    const g = button && [...groups.values()].find((group) => group.box.contains(button));
    const key = g && [...g.rows].find(([, r]) => r.el === button)?.[0];
    onHover(g && (key || button === g.el) ? (c) => appOf(c) === g.name && (!key || peerOf(c) === key) && matches(c) : null);
  });

  // Each strip of chips holds one value. The protocol chips can also be switched off again.
  function chips(id, set) {
    $(id).addEventListener('click', (e) => {
      const chip = e.target.closest('button');
      if (!chip) return;
      const value = set(chip.dataset.value);
      for (const other of $(id).querySelectorAll('button')) other.setAttribute('aria-pressed', String(other.dataset.value === value));
      render();
    });
  }
  chips('scopes', (value) => {
    scope = value;
    if (focus && value === 'local') onFocus(null); // a focus is about internet connections only
    return value;
  });
  chips('protos', (value) => (proto = proto === value ? null : value));
  chips('sorts', (value) => (sort = value));

  return {
    // appTotals: app name -> [internet, local] bytes since the page opened.
    update(list, newStatus, listeningCount, appTotals) {
      connections = list;
      status = newStatus;
      listening = listeningCount;
      totals = appTotals;
      const live = new Set();
      for (const c of list) {
        live.add(c.id);
        const samples = recent.get(c.id) ?? recent.set(c.id, []).get(c.id);
        if (samples.push([c.rateIn, c.rateOut]) > WINDOW) samples.shift();
        flow.set(c.id, [0, 1].map((i) => (c[i ? 'rateOut' : 'rateIn'] == null ? null
          : Math.round(samples.reduce((sum, sample) => sum + (sample[i] ?? 0), 0) / samples.length))));
      }
      for (const id of recent.keys()) if (!live.has(id)) { recent.delete(id); flow.delete(id); }
      render(true);
      // Start with the busiest app open, so the first look shows what a group holds.
      if (!started && groups.size) { open.add([...groups.values()].find((g) => g.box === root.firstElementChild).name); render(); }
      started = true;
    },

    // Marks a connection as selected, opens its group and brings its row into view.
    select(id) {
      selectedId = id;
      const c = connections.find((item) => item.id === id);
      if (c) open.add(appOf(c));
      if (c && focus && !inFocus(c, focus)) onFocus(null); // outside the focus: drop it, so the row can show
      if (c && !inScope(c)) $('scopes').lastElementChild.click(); // outside the current view: show all
      else render();
      if (c) groups.get(appOf(c))?.rows.get(peerOf(c))?.el.scrollIntoView({ block: 'nearest' });
    },

    // A connection's [rateIn, rateOut] as the list shows them (averaged), so that the detail
    // card says what its row says. One that has closed keeps its last sample.
    rates: (c) => flow.get(c.id) ?? [c.rateIn, c.rateOut],

    // Shows only the connections of one country, network or service; null shows all again.
    focus(next) {
      focus = next;
      if (focus && scope === 'local') $('scopes').firstElementChild.click(); // they are all under Internet
      else render();
    },
  };
}
