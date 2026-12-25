// The globe scene: earth at night, atmosphere, the countries in use lit up, and for every
// remote place a glowing dot and two arc lanes (one for data coming in, one for data going
// out), plus rings, city labels and hover tooltips. Drawn by globe.gl (window.Globe).
import { el, human, placeKey, reducedMotion, shortCity, shortOrg } from './util.js';

const DOWN = [63, 224, 255];  // cyan: download, dashes travel towards home
const UP = [255, 159, 67];    // orange: upload, dashes travel away from home
const IDLE = [170, 190, 255]; // soft blue: nothing moving, or the system gives no byte counts
const HOME = [255, 255, 255];
const rgba = ([r, g, b], a) => `rgba(${r},${g},${b},${a.toFixed(2)})`;

// A lane's level says how busy it is next to the busiest lane on screen: 4 is within a
// tenth of the busiest, each level below is ten times quieter, and 0 is idle. Relative, so
// the lanes are in a clear order whether the busiest moves 5 kB/s or 50 MB/s. Levels, not a
// continuous scale, because changing thickness rebuilds the lane's shape and that must stay
// rare for 150 lanes to run smoothly.
const ALPHA = [0.8, 0.5, 0.66, 0.84, 1];
const STROKE = [0.16, 0.14, 0.22, 0.32, 0.46]; // degrees
const DASH_MS = [0, 5200, 3600, 2400, 1400]; // time for a dash to travel the lane
const levelOf = (rate, top) => (rate > 0 ? Math.min(4, Math.max(1, 4 - Math.floor(Math.log10(top / rate)))) : 0);
// A place's dot grows with its connections: 1, 2, 4, 8, 16 and more.
const dotRadius = (count) => 0.2 + 0.11 * Math.min(4, Math.log2(count)); // degrees
const MAX_ARCS = 150; // lanes drawn, and places given a dot
const MAX_LABELS = 14; // places given a marker; a name shows only where it fits
const MAX_RINGS = 12;
const FADE_MS = 2000;
// How much of its strength a place keeps when it is not what is being looked at: outside
// the focus, not what the pointer is on in the panels, or not the selected place.
const UNFOCUSED = 0.16;
const UNHOVERED = 0.42;
const UNSELECTED = 0.3;
// The wash and the border of a country in use: as usual, picked out, and behind a pick.
const CAP = ['rgba(96, 150, 255, 0.17)', 'rgba(120, 170, 255, 0.42)', 'rgba(96, 150, 255, 0.07)'];
const BORDER = ['rgba(150, 195, 255, 0.85)', 'rgba(205, 228, 255, 1)', 'rgba(150, 195, 255, 0.32)'];
const ADDITIVE = 2; // THREE.AdditiveBlending: overlapping arcs add up to a glow

const radians = (deg) => (deg * Math.PI) / 180;
// Great-circle angle between two { lat, lng } points, in radians (haversine).
function angle(a, b) {
  const h = Math.sin(radians(b.lat - a.lat) / 2) ** 2
    + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lng - a.lng) / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// A marker with a name. The name starts hidden and shows once it is known to fit.
function pin(className) {
  const node = el('div', `pin bare ${className}`);
  node.append(el('i'), el('span'));
  return node;
}

// Returns null when the browser cannot draw it; the caller then runs without a globe.
// onPick(placeKey): an arc or dot was clicked. onCountry(code): a lit country was.
// onSetHome({ lat, lon }): the bare globe was, while a click sets your position.
// frame(): { x, y, size } in pixels: how far to shift the globe's centre so the panels
// do not cover it, and how wide to draw it. obstacles(): the elements that lie over the
// globe; no place name may run under one.
export function createGlobe(container, { onPick, onCountry, onSetHome, frame, obstacles }) {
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
  let pinned = [];      // the markers on the globe, most important first
  let countries = null; // country code -> outline, once loaded
  let codes = [];       // codes of the countries in use
  let top = 1;          // the busiest lane's rate, eased down so levels do not flap
  let byCount = false;
  let pulses = [];
  let home = null;
  let selectedKey = null;
  let last = [];          // the connections of the last snapshot
  let focusTest = null;   // (connection) => it is in the focus; null when there is no focus
  let hoverTest = null;   // the same, for the line the pointer is on in the panels
  let hovering = false;   // a place on the globe passes hoverTest
  let picked = new Set(); // codes of the countries the hover, or else the focus, reaches
  let hoverTimer;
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

  // "Slack, Mail, zoom.us +2"
  const some = (set) => { const all = [...set]; return `${all.slice(0, 3).join(', ')}${all.length > 3 ? ` +${all.length - 3}` : ''}`; };
  const tip = (p) => {
    const node = el('div', 'tip');
    node.append(
      el('strong', '', [p.city, p.country].filter(Boolean).join(', ') || 'Unknown place'),
      el('span', '', `${p.count} ${p.count === 1 ? 'connection' : 'connections'} · ${some(p.apps)}`),
      p.orgs.size ? el('span', '', `on ${some(p.orgs)}`) : '',
      el('span', 'rates', p.rateIn == null && p.rateOut == null ? 'No traffic volume from this system'
        : `↓ ${human(p.rateIn ?? 0)}/s   ↑ ${human(p.rateOut ?? 0)}/s`),
    );
    return node;
  };
  // A lit country's tip. The outlines carry no names: the connections there give it.
  const countryTip = ({ code }) => {
    const there = last.filter((c) => c.geo?.countryCode === code);
    const node = el('div', 'tip');
    node.append(
      el('strong', '', there[0]?.geo.country || code),
      el('span', '', `${there.length} ${there.length === 1 ? 'connection' : 'connections'}`),
      el('span', '', 'Click to narrow to it, again to undo'),
    );
    return node;
  };

  globe
    .backgroundColor('#03050b')
    .backgroundImageUrl('vendor/night-sky.png')
    .globeImageUrl('vendor/earth-night.jpg')
    .atmosphereColor('#5b9bff').atmosphereAltitude(0.24)
    // The sphere stays hoverable so it hides what is behind it; it is clickable only
    // while a click can set your position, and then nothing else is. Dots and arcs lie
    // above the countries, so they take the click where they overlap one.
    .pointerEventsFilter((obj) => (canSetHome ? ['globe'] : ['arc', 'point', 'polygon', 'globe']).includes(obj.__globeObjType))
    .showPointerCursor((type) => type !== 'globe' || canSetHome)
    .onGlobeClick(({ lat, lng }) => canSetHome && onSetHome({ lat, lon: lng }))
    .onArcClick((lane) => onPick(lane.place.key))
    .onPointClick((dot) => dot.place && onPick(dot.place.key))
    .onPolygonClick((country) => onCountry(country.code)).polygonLabel(countryTip)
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
    .pointsTransitionDuration(0).pointAltitude(0.008)
    // Countries in use: a faint wash and a bright border, lying just above the surface.
    .polygonsTransitionDuration(0).polygonAltitude(0.003)
    .polygonSideColor(() => null)
    .polygonCapColor((country) => CAP[picked.size ? (picked.has(country.code) ? 1 : 2) : 0])
    .polygonStrokeColor((country) => BORDER[picked.size ? (picked.has(country.code) ? 1 : 2) : 0])
    .pointColor((dot) => dot.color).pointRadius((dot) => dot.radius)
    .ringColor((ring) => (t) => rgba(ring.rgb, 0.9 * (1 - t)))
    .ringMaxRadius((ring) => ring.max).ringPropagationSpeed((ring) => ring.speed).ringRepeatPeriod((ring) => ring.repeat)
    .htmlTransitionDuration(0).htmlElement((d) => d.el);

  const controls = globe.controls();
  controls.autoRotateSpeed = 0.35;
  const rotate = () => { controls.autoRotate = !reducedMotion.matches && !selectedKey && !focusTest && !dragging; };
  // Auto-rotation stops while you drag or zoom and picks up again a few seconds later.
  controls.addEventListener('start', () => { clearTimeout(resumeTimer); dragging = true; rotate(); });
  controls.addEventListener('end', () => { resumeTimer = setTimeout(() => { dragging = false; rotate(); }, 4000); });

  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    const { x, y, size } = frame();
    // The camera height at which the globe is `size` pixels across.
    const half = radians(globe.camera().fov / 2);
    // Never closer than 0.9: a measurement taken mid-layout must not leave the view inside the arcs.
    const altitude = Math.max(0.9, 1 / Math.sin(Math.atan((size / height) * Math.tan(half))) - 1);
    globe.width(width).height(height).globeOffset([x, y]).pointOfView({ altitude });
  }
  new ResizeObserver(resize).observe(container);
  addEventListener('resize', resize); // the panels can move without the container changing size

  // Hands a layer its data only when what it draws has changed: every hand-over makes the
  // library walk each object in the layer, and in most seconds nothing has changed.
  const sent = {};
  function send(layer, data, signature) {
    if (sent[layer] === signature) return false;
    sent[layer] = signature;
    globe[layer](data);
    return true;
  }

  // Names are placed in order of importance: home, the selected place, then the busiest.
  // A name shows only where it fits: inside the globe's area, clear of the panels and of
  // every name and marker placed before it. It moves to the left of its marker when the
  // right is taken.
  const overlaps = (a) => (b) => a.left < b.right + 4 && a.right > b.left - 4 && a.top < b.bottom + 2 && a.bottom > b.top - 2;
  function placeLabels() {
    const bounds = container.getBoundingClientRect();
    const taken = obstacles().map((node) => node.getBoundingClientRect());
    const named = new Set(); // two places can share a name (two parts of one city): it shows once
    // Read every position first and change classes after, so the page is laid out once.
    const found = pinned.map((p) => (p.el.isConnected && p.el.style.display !== 'none' // the library hides markers behind the globe
      ? { p, at: p.el.getBoundingClientRect(), width: p.el.lastChild.offsetWidth + 16 } : { p }));
    for (const { p, at, width } of found) {
      let box = null;
      if (at) {
        const fits = (left) => {
          const b = { left, right: left + width, top: at.y - 10, bottom: at.y + 10 };
          return b.left > bounds.left && b.right < bounds.right && b.top > bounds.top && b.bottom < bounds.bottom && !taken.some(overlaps(b)) ? b : null;
        };
        const sides = [fits(at.x + 6), fits(at.x - 6 - width)];
        if (p.el.classList.contains('flip')) sides.reverse(); // stay on the side it is on, if that still fits
        box = named.has(p.name) ? null : sides[0] ?? sides[1];
        if (box) named.add(p.name);
        p.el.classList.toggle('flip', !!box && box.right < at.x);
        taken.push(box ?? { left: at.x - 6, right: at.x + 6, top: at.y - 6, bottom: at.y + 6 });
      }
      p.el.classList.toggle('bare', !box);
    }
  }
  // The globe turns all the time, so names are re-placed a few times a second, not per frame.
  let labelTimer;
  const relabel = () => { labelTimer ??= setTimeout(() => { labelTimer = null; placeLabels(); }, 120); };
  globe.controls().addEventListener('change', relabel);
  addEventListener('resize', relabel);

  // The outlines are an extra: without them the globe is only a little plainer.
  fetch('vendor/countries.json').then((res) => res.json()).then((list) => {
    countries = new Map(list.map((country) => [country.code, country]));
    draw();
  }).catch(() => {});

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
      const lit = selected || (hovering && p.hot);
      const fade = p.closedAt ? Math.max(0, 1 - (now - p.closedAt) / FADE_MS) : 1;
      if (fade > 0 && fade < 1) fading = true;
      // Only colours change here, so a focus or a hover never rebuilds a lane's shape.
      p.back = lit ? 1 : Math.min(focusTest && !p.focused ? UNFOCUSED : 1, hovering ? UNHOVERED : 1);
      const dim = Math.min(p.back, !lit && selectedKey ? UNSELECTED : 1) * fade;
      for (const lane of p.lanes) {
        const flow = (lane.up ? p.rateOut : p.rateIn) ?? 0;
        // A place with nothing moving keeps one soft, still lane.
        if (!flow && (lane.up || p.moving)) continue;
        // An idle lane is a steady line you can plainly see; with no byte counts, the
        // number of connections sets how strong it is.
        const level = flow ? levelOf(lane.up ? p.smoothOut : p.smoothIn, top) : byCount ? p.level : 0;
        const alpha = (lit ? 1 : ALPHA[level]) * dim;
        const rgb = flow ? (lane.up ? UP : DOWN) : IDLE;
        // Dim where the data comes from, bright where it is going.
        lane.colors = flow ? [rgba(rgb, alpha * 0.2), rgba(rgb, alpha)] : rgba(rgb, alpha);
        lane.stroke = STROKE[level] * (selected ? 1.8 : 1);
        lane.dashMs = flow && !still ? DASH_MS[level] : 0;
        (lane.up === p.up ? lanes : second).push(lane);
      }
      const rgb = p.moving ? (p.up ? UP : DOWN) : IDLE;
      Object.assign(dot, { lat: p.lat, lng: p.lng, color: rgba(rgb, fade * Math.min(1, p.back * 1.6)), radius: dotRadius(p.count || 1) * (selected ? 1.6 : 1) });
    });

    lanes.push(...second.slice(0, MAX_ARCS - lanes.length));

    // Markers: home, the selected place, the places in focus and the busiest few. Their
    // names are placed after.
    const selected = places.get(selectedKey);
    const marked = [...new Set([selected, ...(focusTest ? shown.filter((p) => p.focused) : []), ...shown])].filter((p) => p?.count).slice(0, MAX_LABELS);
    for (const p of marked) {
      p.el ??= pin('place');
      p.el.classList.toggle('selected', p === selected);
      p.el.classList.toggle('up', p.moving && p.up);
      p.el.classList.toggle('idle', !p.moving);
      p.el.classList.toggle('back', p.back < 1);
      p.name = shortCity(p.city) || p.country || 'Unknown place';
      p.el.lastChild.textContent = p === selected ? `${p.name} · ${p.count}` : p.name;
    }
    if (home) {
      Object.assign(homePin, home, { name: home.city || 'You' });
      Object.assign(homeRing, home);
      homePin.el.lastChild.textContent = homePin.name;
    }
    pinned = home ? [homePin, ...marked] : marked;

    // Rings: a slow beacon at home, a faster one on the busiest places, one pulse per new
    // connection. None with reduced motion.
    const busy = shown.filter((p) => p.level >= 3 && !p.closedAt).slice(0, 4);
    for (const p of busy) {
      p.ring ??= { lat: p.lat, lng: p.lng, max: 3.2, speed: 2.2, repeat: 1100 };
      p.ring.rgb = p.up ? UP : DOWN;
    }
    const rings = still ? [] : [...(home ? [homeRing] : []), ...busy.map((p) => p.ring), ...pulses].slice(0, MAX_RINGS);

    const drawn = home ? lanes : [];
    const at = home ? `${home.lat},${home.lng}` : '';
    // Arc materials are made by the library a moment later; switch new ones to additive
    // blending so arcs glow where they overlap and never hide the earth.
    if (send('arcsData', drawn, at + drawn.map((lane) => `${lane.place.key}${lane.up}${lane.stroke}/${lane.dashMs}/${lane.colors}`).join())) {
      setTimeout(() => {
        for (const lane of drawn) {
          const material = lane.__threeObjArc?.children[0]?.material;
          if (material && material.blending !== ADDITIVE) Object.assign(material, { blending: ADDITIVE, depthWrite: false });
        }
      }, 30);
    }
    send('pointsData', dots, dots.map((dot) => (dot.color ? `${dot.lat},${dot.lng},${dot.radius},${dot.color}` : '')).join());
    send('ringsData', rings, rings.map((ring) => `${ring.lat},${ring.lng},${ring.rgb},${ring.at}`).join());
    send('htmlElementsData', pinned, at + pinned.map((p) => p.key).join());
    if (countries) send('polygonsData', codes.map((code) => countries.get(code)).filter(Boolean), `${codes}|${[...picked].sort()}`);
    rotate();
    relabel();

    // The library has no per-arc fade, so closing arcs are re-coloured a few times a second.
    clearTimeout(fadeTimer);
    if (fading && !still) fadeTimer = setTimeout(draw, 100);
  }
  reducedMotion.addEventListener('change', draw);

  // Works out which places, and which countries, the focus and the hover pick out.
  function mark() {
    for (const p of places.values()) p.focused = p.hot = false;
    const reached = [new Set(), new Set()]; // country codes: by the focus, by the hover
    [focusTest, hoverTest].forEach((test, i) => {
      if (!test) return;
      for (const c of last) {
        const p = places.get(placeKey(c.geo));
        if (!p || !test(c)) continue;
        p[i ? 'hot' : 'focused'] = true;
        if (c.geo.countryCode) reached[i].add(c.geo.countryCode);
      }
    });
    // A line with nothing on the globe (a local app, say) leaves the globe as it is.
    hovering = reached[1].size > 0 || [...places.values()].some((p) => p.hot);
    picked = hovering ? reached[1] : reached[0];
  }

  return {
    // connections: a snapshot's list. newHome: { lat, lon, city } or null.
    // noBytes: there are no byte counts, so rank places and weigh lanes by connection count.
    // mayPickHome: a click on the globe sets your position.
    update(connections, newHome, { noBytes, mayPickHome }) {
      const now = Date.now();
      last = connections;
      canSetHome = mayPickHome;
      byCount = noBytes;
      if (newHome && (!home || home.lat !== newHome.lat || home.lng !== newHome.lon)) {
        const moved = !!home;
        home = { lat: newHome.lat, lng: newHome.lon, city: newHome.city };
        globe.pointOfView({ lat: home.lat, lng: home.lng }, moved && !reducedMotion.matches ? 900 : 0);
      } else if (!newHome) {
        home = null;
      }

      for (const p of places.values()) { p.count = 0; p.rateIn = p.rateOut = null; p.apps.clear(); p.orgs.clear(); }
      const inUse = new Set();
      const ids = new Set();
      const pulsed = new Set();
      for (const c of connections) {
        const key = placeKey(c.geo);
        if (!key) continue;
        ids.add(c.id);
        let p = places.get(key);
        if (!p) {
          p = { key, lat: c.geo.lat, lng: c.geo.lon, city: c.geo.city, country: c.geo.country, count: 0, heat: 0, level: 0, apps: new Set(), orgs: new Set() };
          p.lanes = [{ place: p, up: false }, { place: p, up: true }];
          places.set(key, p);
        }
        p.count++;
        p.closedAt = null;
        p.apps.add(c.process || 'Unknown process');
        if (c.org) p.orgs.add(shortOrg(c.org));
        if (c.geo.countryCode) inUse.add(c.geo.countryCode);
        if (c.rateIn != null) p.rateIn = (p.rateIn ?? 0) + c.rateIn;
        if (c.rateOut != null) p.rateOut = (p.rateOut ?? 0) + c.rateOut;
        // A new connection pulses once where it lands (not on the first snapshot).
        if (seenIds && !seenIds.has(c.id) && !pulsed.has(key)) {
          pulsed.add(key);
          pulses.push({ lat: p.lat, lng: p.lng, rgb: HOME, max: 5, speed: 4, repeat: 0, at: now });
        }
      }
      seenIds = ids;
      codes = [...inUse].sort();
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
      const busiest = Math.max(1, ...shown.map((p) => Math.max(p.smoothIn ?? 0, p.smoothOut ?? 0)));
      top = Math.max(busiest, top * 0.9);
      for (const p of shown) p.level = byCount ? Math.min(4, 1 + Math.floor(Math.log2(p.count || 1))) : levelOf(Math.max(p.smoothIn, p.smoothOut), top);
      mark();
      draw();
    },

    // The panels moved: fit the globe to the gap again.
    resize,

    // Highlights a place and flies to it. null clears the selection.
    select(key) {
      selectedKey = key;
      const p = places.get(key);
      if (p) globe.pointOfView({ lat: p.lat, lng: p.lng }, reducedMotion.matches ? 0 : 900);
      draw();
    },

    // Narrows the globe to the connections that pass test, and flies to the busiest place
    // among them: everything else is dimmed. null shows all again.
    focus(test) {
      focusTest = test;
      mark();
      const p = shown.find((place) => place.focused && place.count);
      if (p) globe.pointOfView({ lat: p.lat, lng: p.lng }, reducedMotion.matches ? 0 : 900);
      draw();
    },

    // Brightens the connections that pass test (what the pointer is on in the panels) and
    // dims the rest a little; null ends it. Pointers move fast, so the globe follows once
    // one has rested for a moment.
    hover(test) {
      if (!test && !hoverTest) return;
      hoverTest = test;
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => { mark(); draw(); }, 70);
    },

    // Great-circle distance from home to a location, in km, or null when either is unknown.
    distanceKm(geo) {
      return home && placeKey(geo) ? angle(home, { lat: geo.lat, lng: geo.lon }) * 6371 : null;
    },
  };
}
