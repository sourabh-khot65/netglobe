// The detail card for the selected connection, filled in place.
import { SCOPES, el, endpoint, human, isPublic, phase, rate, setText } from './util.js';

const $ = (id) => document.getElementById(id);

// Where each TCP state sits on the strip SYN, ESTABLISHED, FIN, TIME-WAIT, CLOSED, and
// what it means (RFC 9293). The side that closes second never enters TIME-WAIT.
const STATES = {
  'syn-sent': [0, 'SYN-SENT: this device sent SYN and is waiting for the SYN-ACK.'],
  'syn-received': [0, 'SYN-RECEIVED: a SYN arrived and was answered; waiting for the final ACK.'],
  established: [1, 'ESTABLISHED: the handshake is done and data can flow both ways.'],
  'fin-wait-1': [2, 'FIN-WAIT-1: this device closed first; its FIN is sent and not yet acknowledged.'],
  'fin-wait-2': [2, 'FIN-WAIT-2: our FIN was acknowledged; waiting for the other side to send its FIN.'],
  closing: [2, 'CLOSING: both sides sent FIN at the same time; waiting for the last ACK.'],
  'close-wait': [2, 'CLOSE-WAIT: the other side closed first; the app here has not closed yet. This side will skip TIME-WAIT.'],
  'last-ack': [2, 'LAST-ACK: the other side closed first; our FIN is sent and awaits its ACK. This side skips TIME-WAIT.'],
  'time-wait': [3, 'TIME-WAIT: closed. The side that closed first waits twice the maximum segment lifetime so stray packets cannot reach a new connection.'],
  closed: [4, 'CLOSED: the connection is over.'],
};

// Writes an address, with or without a port. A long IPv6 one may wrap, but only between
// its groups, and its last two parts (the last group and the port) stay on one line.
function showAddress(node, text) {
  if (node.textContent === text) return;
  const groups = text.split(':').slice(0, -2).map((group) => `${group}:`);
  node.replaceChildren(...groups.flatMap((group) => [group, el('wbr')]), el('span', 'keep', text.slice(groups.join('').length)));
}

// The connections that share the selected one's line in the list (same app, server and
// port), each a button that shows that one, and what they move together.
function showMembers(c, members, gone, rates) {
  const box = $('d-members');
  box.hidden = members.length < (gone ? 1 : 2);
  if (box.hidden) return;
  const sum = (i) => (members.some((m) => rates(m)[i] != null) ? members.reduce((total, m) => total + (rates(m)[i] ?? 0), 0) : null);
  setText($('d-members-title'), `${members.length} ${members.length === 1 ? 'connection' : 'connections'} to this server${gone ? ' still open' : ''}`);
  const [down, up] = $('d-together').children;
  $('d-together').hidden = sum(0) == null && sum(1) == null; // no byte counts: nothing to add up
  setText(down, rate('↓', sum(0)));
  setText(up, rate('↑', sum(1)));
  const list = $('d-member-list');
  const shown = gone ? '' : c.id;
  while (list.childElementCount > members.length) list.lastChild.remove();
  // In the order of their local ports, so no line moves while you choose one.
  [...members].sort((a, b) => a.localPort - b.localPort).forEach((m, i) => {
    if (!list.children[i]) {
      const button = el('button');
      button.type = 'button';
      button.append(el('i'), el('span', 'port mono'), el('span'), el('span', 'rate down mono'), el('span', 'rate up mono'));
      list.append(button);
    }
    const button = list.children[i];
    const [dot, port, badge, down, up] = button.children;
    const [label, kind] = phase(m);
    const [rateIn, rateOut] = rates(m);
    button.dataset.id = m.id;
    button.setAttribute('aria-pressed', String(m.id === shown));
    // The list shows a few lines and scrolls: bring the shown one in when it changes.
    if (m.id === shown && list.dataset.shown !== shown) list.scrollTop = button.offsetTop - button.offsetHeight;
    dot.className = `dot ${kind}`;
    setText(port, `:${m.localPort}`);
    setText(badge, label);
    badge.className = `badge ${kind}`;
    badge.hidden = !label;
    setText(down, rate('↓', rateIn));
    setText(up, rate('↑', rateOut));
    down.classList.toggle('zero', !rateIn);
    up.classList.toggle('zero', !rateOut);
  });
  list.dataset.shown = shown;
}

// c: the connection. gone: it is no longer in the connection table. km: great-circle
// distance from home or null. homeName: your city, if known. geoStatus: status.geo.
// members: the open connections that share its line in the list, itself included.
// rates(connection): its [rateIn, rateOut] as the list shows them.
export function showDetail(c, { gone, km, homeName, geoStatus, members, rates }) {
  $('detail').hidden = !c;
  if (!c) return;
  showMembers(c, members, gone, rates);
  const udp = c.proto === 'udp';
  setText($('d-app'), `${c.process || 'Unknown process'}${c.pid == null ? '' : ` · pid ${c.pid}`}`);
  if (c.hostname) setText($('d-remote'), `${c.hostname} (reverse DNS name)`); else showAddress($('d-remote'), c.remoteAddr);
  showAddress($('d-local'), endpoint(c.localAddr, c.localPort));
  setText($('d-proto'), `${String(c.proto).toUpperCase()} · IPv${c.family}`);
  showAddress($('d-peer'), endpoint(c.remoteAddr, c.remotePort));
  // The owner's full name, as registered, and its number in the internet's routing tables.
  setText($('d-org'), !isPublic(c) ? 'None: not a public address'
    : [c.org, c.asn != null && `AS${c.asn}`].filter(Boolean).join(' · ') || 'Unknown');
  setText($('d-service'), c.service || `Port ${c.remotePort}, no well-known service`);
  setText($('d-scope'), SCOPES[c.scope] ?? c.scope);
  setText($('d-place'), !isPublic(c) ? 'Not on the map: not a public address'
    : c.geo ? `${[c.geo.city, c.geo.country].filter(Boolean).join(', ')} (approximate)`
      : geoStatus === 'downloading' ? 'Locating' : 'Location unavailable');
  setText($('d-distance'), km == null ? 'Unknown'
    : `About ${Math.round(km).toLocaleString('en')} km${homeName ? ` from ${homeName}` : ''}, great circle`);
  setText($('d-in'), c.bytesIn == null ? 'Not reported by this system' : `${human(c.bytesIn)}   ${rate('↓', rates(c)[0])}`);
  setText($('d-out'), c.bytesOut == null ? 'Not reported by this system' : `${human(c.bytesOut)}   ${rate('↑', rates(c)[1])}`);

  const [step, meaning] = gone && !udp ? [4, 'CLOSED: this connection has left the connection table.'] : STATES[c.state] ?? [-1, null];
  const passive = c.state === 'close-wait' || c.state === 'last-ack';
  $('d-states').hidden = udp;
  [...$('d-states').children].forEach((item, i) => {
    item.className = i === step ? 'now' : i < step && !(i === 3 && step === 4) ? 'done' : passive && i === 3 ? 'skipped' : '';
    if (i === step) item.setAttribute('aria-current', 'step'); else item.removeAttribute('aria-current');
  });
  setText($('d-note'), udp ? `UDP is connectionless: no handshake and no states.${gone ? ' This flow is no longer in the connection table.' : ''}`
    : meaning ?? `State as reported by the system: ${c.state}.`);
}
