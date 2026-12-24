// The globe scene: earth at night, atmosphere, and for every remote place a glowing dot
// and two arc lanes (one for data coming in, one for data going out), plus rings, city
// labels and hover tooltips. Drawn by globe.gl (window.Globe).
import { el, human, placeKey, reducedMotion } from './util.js';

const DOWN = [63, 224, 255];  // cyan: download, dashes travel towards home
const UP = [255, 159, 67];    // orange: upload, dashes travel away from home
const IDLE = [140, 160, 215]; // soft blue: nothing moving, or the system gives no byte counts
const HOME = [255, 255, 255];
const rgba = ([r, g, b], a) => `rgba(${r},${g},${b},${a.toFixed(2)})`;

// Busier lanes are brighter, thicker and faster, in four steps: idle, under 10 kB/s, under
// 1 MB/s, above. Steps, not a continuous scale, because changing thickness rebuilds the
// arc's shape and that must stay rare for 150 arcs to run smoothly.
const ALPHA = [0.3, 0.55, 0.8, 1];
const STROKE = [0.1, 0.18, 0.3, 0.46]; // degrees
const DASH_MS = [0, 4200, 2400, 1300]; // time for a dash to travel the arc
const DOT = [0.2, 0.28, 0.4, 0.55];    // degrees
const MAX_ARCS = 150; // lanes drawn, and places given a dot
const stepOf = (rate) => (rate >= 1e6 ? 3 : rate >= 1e4 ? 2 : rate > 0 ? 1 : 0);
const MAX_LABELS = 8;
const MAX_RINGS = 12;
const FADE_MS = 2000;
const ADDITIVE = 2; // THREE.AdditiveBlending: overlapping arcs add up to a glow

const radians = (deg) => (deg * Math.PI) / 180;
// Great-circle angle between two { lat, lng } points, in radians (haversine).
function angle(a, b) {
  const h = Math.sin(radians(b.lat - a.lat) / 2) ** 2
    + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lng - a.lng) / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function pin(className) {
  const node = el('div', `pin ${className}`);
  node.append(el('i'), el('span'));
  return node;
}

// Returns null when the browser cannot draw it; the caller then runs without a globe.
// onPick(placeKey): an arc or dot was clicked. onSetHome({ lat, lon }): the bare globe was.
// frame(): { x, y, size } in pixels: how far to shift the globe's centre so the panels
// do not cover it, and how wide to draw it.
export function createGlobe(container, { onPick, onSetHome, frame }) {
  let globe;
  try {
    globe = new window.Globe(container, { animateIn: false });
  } catch {
    container.replaceChildren(el('p', 'no-globe',
      'This browser cannot draw the globe because WebGL is not available. Everything else still works.'));
    return null;
  }

  const places = new Map(); // place key -> place, kept across snapshots so arcs are reused
  // A fixed pool of dots, pointed at the places shown and hidden when spare. Taking a dot
  // away makes the library dispose the material all dots share, and the shader rebuild
  // that follows is a visible stutter.
  const dots = Array.from({ length: MAX_ARCS }, () => ({ lat: 0, lng: 0, radius: 0.1, color: null, place: null }));
  const homePin = { lat: 0, lng: 0, el: pin('home') };
  const homeRing = { lat: 0, lng: 0, rgb: HOME, max: 7, speed: 1.6, repeat: 2200 };
  let shown = [];
  let pulses = [];
  let home = null;
  let selectedKey = null;
  let seenIds = null;
  let canSetHome = false;
  let dragging = false;
  let fadeTimer;
  let resumeTimer;

  // Ambient light only: the night texture is shown as it is, and dots keep their colour.
  const ambient = globe.lights().find((light) => light.isAmbientLight);
  ambient.color.set('#ffffff');
  ambient.intensity *= 1.9; // the night photograph is very dark; lift it so continents read
  globe.lights([ambient]);

  const tip = (p) => {
    const node = el('div', 'tip');
    const apps = [...p.apps];
    node.append(
      el('strong', '', [p.city, p.country].filter(Boolean).join(', ') || 'Unknown place'),
      el('span', '', `${p.count} ${p.count === 1 ? 'connection' : 'connections'} · ${apps.slice(0, 3).join(', ')}${apps.length > 3 ? ` +${apps.length - 3}` : ''}`),
      el('span', 'rates', p.rateIn == null && p.rateOut == null ? 'No traffic volume from this system'
        : `↓ ${human(p.rateIn ?? 0)}/s   ↑ ${human(p.rateOut ?? 0)}/s`),
    );
    return node;
  };

  globe
    .backgroundColor('#03050b')
    .backgroundImageUrl('vendor/night-sky.png')
    .globeImageUrl('vendor/earth-night.jpg')
    .atmosphereColor('#5b9bff').atmosphereAltitude(0.24)
    // The sphere stays hoverable so it hides what is behind it; it is clickable only
    // while a click can set your position.
    .pointerEventsFilter((obj) => ['arc', 'point', 'globe'].includes(obj.__globeObjType))
    .showPointerCursor((type) => type !== 'globe' || canSetHome)
    .onGlobeClick(({ lat, lng }) => canSetHome && onSetHome({ lat, lon: lng }))
    .onArcClick((lane) => onPick(lane.place.key))
    .onPointClick((dot) => dot.place && onPick(dot.place.key))
    .arcLabel((lane) => tip(lane.place)).pointLabel((dot) => dot.place && tip(dot.place))
    .arcsTransitionDuration(0).arcCircularResolution(4)
    // A lane starts where its data comes from, so its dashes travel the way the data does.
    .arcStartLat((lane) => (lane.up ? home.lat : lane.place.lat)).arcStartLng((lane) => (lane.up ? home.lng : lane.place.lng))
    .arcEndLat((lane) => (lane.up ? lane.place.lat : home.lat)).arcEndLng((lane) => (lane.up ? lane.place.lng : home.lng))
    // The upload lane flies a little higher, so the two never lie on top of each other.
    .arcAltitude((lane) => lane.place.arcAlt * (lane.up ? 1.5 : 1))
    .arcColor((lane) => lane.colors).arcStroke((lane) => lane.stroke)
    .arcDashLength((lane) => (lane.dashMs ? 0.45 : 1)).arcDashGap((lane) => (lane.dashMs ? 0.12 : 0))
    .arcDashAnimateTime((lane) => lane.dashMs)
    .pointsTransitionDuration(0).pointAltitude(0.005)
    .pointColor((dot) => dot.color).pointRadius((dot) => dot.radius)
    .ringColor((ring) => (t) => rgba(ring.rgb, 0.9 * (1 - t)))
    .ringMaxRadius((ring) => ring.max).ringPropagationSpeed((ring) => ring.speed).ringRepeatPeriod((ring) => ring.repeat)
    .htmlTransitionDuration(0).htmlElement((d) => d.el);

  const controls = globe.controls();
  controls.autoRotateSpeed = 0.35;
  const rotate = () => { controls.autoRotate = !reducedMotion.matches && !selectedKey && !dragging; };
  // Auto-rotation stops while you drag or zoom and picks up again a few seconds later.
  controls.addEventListener('start', () => { clearTimeout(resumeTimer); dragging = true; rotate(); });
  controls.addEventListener('end', () => { resumeTimer = setTimeout(() => { dragging = false; rotate(); }, 4000); });

  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    const { x, y, size } = frame();
    // The camera height at which the globe is `size` pixels across.
    const half = radians(globe.camera().fov / 2);
    const altitude = 1 / Math.sin(Math.atan((size / height) * Math.tan(half))) - 1;
    globe.width(width).height(height).globeOffset([x, y]).pointOfView({ altitude });
  }
  new ResizeObserver(resize).observe(container);
  addEventListener('resize', resize); // the panels can move without the container changing size

  function draw() {
    const now = Date.now();
    let fading = false;
    const still = reducedMotion.matches;
    const lanes = [];
    const second = []; // each place's quieter lane, drawn while there is room under the cap
    dots.forEach((dot, i) => {
      const p = shown[i];
      dot.place = p ?? null;
      if (!p) { dot.color = null; return; }
      const selected = p.key === selectedKey;
      const fade = p.closedAt ? Math.max(0, 1 - (now - p.closedAt) / FADE_MS) : 1;
      if (fade > 0 && fade < 1) fading = true;
      const dim = (selected ? 1 : selectedKey ? 0.3 : 1) * fade;
      for (const lane of p.lanes) {
        const flow = (lane.up ? p.rateOut : p.rateIn) ?? 0;
        // A place with nothing moving keeps one soft, still lane.
        if (!flow && (lane.up || p.moving)) continue;
        const step = flow ? Math.max(1, stepOf(lane.up ? p.smoothOut : p.smoothIn)) : p.step;
        const alpha = (selected ? 1 : ALPHA[step]) * dim;
        const rgb = flow ? (lane.up ? UP : DOWN) : IDLE;
        // Dim where the data comes from, bright where it is going.
        lane.colors = flow ? [rgba(rgb, alpha * 0.2), rgba(rgb, alpha)] : rgba(rgb, alpha * 0.7);
        lane.stroke = STROKE[step] * (selected ? 1.8 : 1);
        lane.dashMs = flow && !still ? DASH_MS[step] : 0;
        (lane.up === p.up ? lanes : second).push(lane);
      }
      const rgb = p.moving ? (p.up ? UP : DOWN) : IDLE;
      Object.assign(dot, { lat: p.lat, lng: p.lng, color: rgba(rgb, fade), radius: DOT[p.step] * (selected ? 1.6 : 1) });
    });

    lanes.push(...second.slice(0, MAX_ARCS - lanes.length));

    // Labels: the selected place and the busiest few, skipping any that would sit on top
    // of one already placed.
    const selected = places.get(selectedKey);
    const labelled = [];
    for (const p of [selected, ...shown].filter((q) => q?.count)) {
      if (labelled.length === MAX_LABELS) break;
      p.at = globe.getScreenCoords(p.lat, p.lng);
      if (!labelled.some((q) => Math.abs(q.at.x - p.at.x) < 90 && Math.abs(q.at.y - p.at.y) < 18)) labelled.push(p);
    }
    for (const p of labelled) {
      p.el ??= pin('place');
      p.el.classList.toggle('selected', p === selected);
      p.el.classList.toggle('up', p.moving && p.up);
      p.el.classList.toggle('idle', !p.moving);
      const name = p.city || p.country || 'Unknown place';
      p.el.lastChild.textContent = p === selected ? `${name} · ${p.count}` : name;
    }
    const pins = [...labelled];
    if (home) {
      Object.assign(homePin, home);
      Object.assign(homeRing, home);
      homePin.el.lastChild.textContent = home.city || 'You';
      pins.push(homePin);
    }

    // Rings: a slow beacon at home, a faster one on the busiest places, one pulse per new
    // connection. None with reduced motion.
    const busy = labelled.filter((p) => p.step >= 2 && !p.closedAt).slice(0, 4);
    for (const p of busy) {
      p.ring ??= { lat: p.lat, lng: p.lng, max: 3.2, speed: 2.2, repeat: 1100 };
      p.ring.rgb = p.up ? UP : DOWN;
    }
    const rings = still ? [] : [...(home ? [homeRing] : []), ...busy.map((p) => p.ring), ...pulses].slice(0, MAX_RINGS);

    globe.arcsData(home ? lanes : []).pointsData(dots).ringsData(rings).htmlElementsData(pins);
    rotate();
    // Arc materials are made by the library a moment later; switch new ones to additive
    // blending so arcs glow where they overlap and never hide the earth.
    setTimeout(() => {
      for (const lane of lanes) {
        const material = lane.__threeObjArc?.children[0]?.material;
        if (material && material.blending !== ADDITIVE) Object.assign(material, { blending: ADDITIVE, depthWrite: false });
      }
    }, 30);

    // The library has no per-arc fade, so closing arcs are re-coloured a few times a second.
    clearTimeout(fadeTimer);
    if (fading && !still) fadeTimer = setTimeout(draw, 100);
  }
  reducedMotion.addEventListener('change', draw);

  return {
    // connections: a snapshot's list. newHome: { lat, lon, city } or null.
    // byCount: there are no byte counts, so rank and size places by connection count.
    // mayPickHome: a click on the bare globe may set your position.
    update(connections, newHome, { byCount, mayPickHome }) {
      const now = Date.now();
      canSetHome = mayPickHome;
      if (newHome && (!home || home.lat !== newHome.lat || home.lng !== newHome.lon)) {
        home = { lat: newHome.lat, lng: newHome.lon, city: newHome.city };
        globe.pointOfView({ lat: home.lat, lng: home.lng }, 0);
      } else if (!newHome) {
        home = null;
      }

      for (const p of places.values()) { p.count = 0; p.rateIn = p.rateOut = null; p.apps.clear(); }
      const ids = new Set();
      const pulsed = new Set();
      for (const c of connections) {
        const key = placeKey(c.geo);
        if (!key) continue;
        ids.add(c.id);
        let p = places.get(key);
        if (!p) {
          p = { key, lat: c.geo.lat, lng: c.geo.lon, city: c.geo.city, country: c.geo.country, count: 0, heat: 0, step: 0, apps: new Set() };
          p.lanes = [{ place: p, up: false }, { place: p, up: true }];
          places.set(key, p);
        }
        p.count++;
        p.closedAt = null;
        p.apps.add(c.process || 'Unknown process');
        if (c.rateIn != null) p.rateIn = (p.rateIn ?? 0) + c.rateIn;
        if (c.rateOut != null) p.rateOut = (p.rateOut ?? 0) + c.rateOut;
        // A new connection pulses once where it lands (not on the first snapshot).
        if (seenIds && !seenIds.has(c.id) && !pulsed.has(key)) {
          pulsed.add(key);
          pulses.push({ lat: p.lat, lng: p.lng, rgb: HOME, max: 5, speed: 4, repeat: 0, at: now });
        }
      }
      seenIds = ids;
      pulses = pulses.filter((pulse) => now - pulse.at < FADE_MS).slice(-6);

      for (const p of places.values()) {
        if (!p.count) {
          p.closedAt ??= now;
          if (now - p.closedAt > FADE_MS) places.delete(p.key);
          continue;
        }
        const rate = (p.rateIn ?? 0) + (p.rateOut ?? 0);
        p.moving = rate > 0;
        p.up = (p.rateOut ?? 0) > (p.rateIn ?? 0);
        p.step = byCount ? Math.min(p.count, 3) - 1 : stepOf(rate);
        // Lane thickness follows a smoothed rate: every change of thickness rebuilds the
        // lane's shape, and raw rates cross the steps every second.
        p.smoothIn = (p.smoothIn ?? p.rateIn ?? 0) * 0.6 + (p.rateIn ?? 0) * 0.4;
        p.smoothOut = (p.smoothOut ?? p.rateOut ?? 0) * 0.6 + (p.rateOut ?? 0) * 0.4;
        // A smoothed rank, so city labels do not flicker as rates jump about.
        p.heat = p.heat * 0.7 + (byCount ? p.count : rate) * 0.3;
        // Higher for longer hops, capped so far arcs stay on screen.
        p.arcAlt = home ? Math.min(0.5, 0.02 + angle(home, p) * 0.16) : 0;
      }
      shown = [...places.values()].sort((a, b) => b.heat - a.heat || b.count - a.count).slice(0, MAX_ARCS);
      draw();
    },

    // Highlights a place and flies to it. null clears the selection.
    select(key) {
      selectedKey = key;
      const p = places.get(key);
      if (p) globe.pointOfView({ lat: p.lat, lng: p.lng }, reducedMotion.matches ? 0 : 900);
      draw();
    },

    // Great-circle distance from home to a location, in km, or null when either is unknown.
    distanceKm(geo) {
      return home && placeKey(geo) ? angle(home, { lat: geo.lat, lng: geo.lon }) * 6371 : null;
    },
  };
}
