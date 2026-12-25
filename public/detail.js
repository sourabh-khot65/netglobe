// The detail card for the selected connection, filled in place.
import { SCOPES, endpoint, human, isPublic, rate, setText } from './util.js';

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

// c: the connection. gone: it is no longer in the connection table. km: great-circle
// distance from home or null. homeName: your city, if known. geoStatus: status.geo.
export function showDetail(c, { gone, km, homeName, geoStatus }) {
  $('detail').hidden = !c;
  if (!c) return;
  const udp = c.proto === 'udp';
  setText($('d-app'), `${c.process || 'Unknown process'}${c.pid == null ? '' : ` · pid ${c.pid}`}`);
  setText($('d-remote'), c.hostname ? `${c.hostname} (reverse DNS name)` : c.remoteAddr);
  setText($('d-local'), endpoint(c.localAddr, c.localPort));
  setText($('d-proto'), `${String(c.proto).toUpperCase()} · IPv${c.family}`);
  setText($('d-peer'), endpoint(c.remoteAddr, c.remotePort));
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
  setText($('d-in'), c.bytesIn == null ? 'Not reported by this system' : `${human(c.bytesIn)}   ${rate('↓', c.rateIn)}`);
  setText($('d-out'), c.bytesOut == null ? 'Not reported by this system' : `${human(c.bytesOut)}   ${rate('↑', c.rateOut)}`);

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
