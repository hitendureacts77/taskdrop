/* The preview itself. Every map layer here is a standard MapLibre layer, so the phone app can draw the same ones. */
{
const $ = id => document.getElementById(id), root = document.documentElement;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, wide = matchMedia('(min-width: 900px)');
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), svg = n => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[n]}"/></svg>`;
const rupees = n => '₹' + n.toLocaleString('en-IN'), plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const fc = features => ({ type: 'FeatureCollection', features }), feat = (type, coordinates, properties = {}) => ({ type: 'Feature', properties, geometry: { type, coordinates } });

/* You start just in front of an area's tower. */
const beside = k => ({ lat: AREAS[k][1] - .0125, lng: AREAS[k][2] });
const S = { mode: location.hash === '#hire' ? 'hire' : 'earn', ride: 'bike', limit: 20, at: beside(1), area: null, pick: null, flat: false, sort: 'near' };
S.look = root.dataset.theme ? (root.dataset.theme === 'dark' ? 'night' : 'day') : matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day';

/* ---------- colours: nearest first, one step for every five minutes ---------- */
const RAMP = {
  earn: { night: ['#EEF3FF', '#BFD0FF', '#8EABFF', '#6284FA', '#4663D8', '#3349A6'], day: ['#16308A', '#1E40AF', '#2F5BEA', '#5F83F5', '#8FA9FA', '#B7C8FB'] },
  hire: { night: ['#EAFFF6', '#B0F5DC', '#6FE3BE', '#34C79E', '#1F9676', '#176E57'], day: ['#064A3B', '#0A6F58', '#0E8F72', '#43AE91', '#7FCAB4', '#AEDFCF'] }
};
const LAND = {
  earn: { night: { land: '#0B0F18', park: '#0F1A1D', water: '#142A4A', road: '#232B3A', edge: '#0B0F18', street: '#1A2130', metro: '#3A4560', build: '#2A3448', off: '#2B3344', text: '#F2F3F1', soft: '#8FA3C4', halo: '#0B0F18', sky: '#070A11', path: '#FFFFFF' }, day: { land: '#F0F0EC', park: '#DCE8D3', water: '#BCD5E8', road: '#FFFFFF', edge: '#D9DBD5', street: '#FFFFFF', metro: '#B9BDC4', build: '#DEE0E4', off: '#C9CCD2', text: '#121417', soft: '#4B5F78', halo: '#F7F7F4', sky: '#DCE6F6', path: '#121417' } },
  hire: { night: { land: '#0A1110', park: '#10201A', water: '#12343A', road: '#22302D', edge: '#0A1110', street: '#182422', metro: '#37504A', build: '#28393A', off: '#2A3735', text: '#F2F3F1', soft: '#8DB5AC', halo: '#0A1110', sky: '#060B0A', path: '#FFFFFF' }, day: { land: '#F0F1EC', park: '#D9E8D0', water: '#B9D8DC', road: '#FFFFFF', edge: '#D8DCD4', street: '#FFFFFF', metro: '#B9BFBB', build: '#DDE2DE', off: '#C8CECA', text: '#121417', soft: '#476661', halo: '#F7F8F4', sky: '#DCEFEA', path: '#121417' } }
};
const ramp = () => RAMP[S.mode][S.look], tone = () => LAND[S.mode][S.look], BANDS = [0, 1, 2, 3, 4, 5];

/* ---------- map style ---------- */
const zoomed = (...s) => ['interpolate', ['exponential', 1.5], ['zoom'], ...s], byClass = (...w) => ['match', ['get', 'c'], 0, w[0], 1, w[1], 2, w[2], 3, w[3], w[4]];
const FONT = ['Bold', 'Plus Jakarta Sans'];
function layers() {
  const T = tone(), R = ramp(), night = S.look === 'night', round = { 'line-cap': 'round', 'line-join': 'round' };
  const line = (id, source, color, width, more = {}) => ({ id, type: 'line', source, layout: round, ...more, paint: { 'line-color': color, 'line-width': width, ...more.paint } });
  const width = k => zoomed(9, byClass(1.4 * k, 1.3 * k, 1.1 * k, .8 * k, .5 * k), 13, byClass(5 * k, 4.6 * k, 4 * k, 3.2 * k, 2.4 * k), 16, byClass(15 * k, 14 * k, 12 * k, 10 * k, 8 * k));
  const fade = { 'line-opacity-transition': { duration: 450, delay: 0 } };
  return [
    { id: 'land', type: 'background', paint: { 'background-color': T.land } },
    { id: 'park', type: 'fill', source: 'land', filter: ['==', ['get', 'k'], 'p'], paint: { 'fill-color': T.park } },
    { id: 'water', type: 'fill', source: 'land', filter: ['==', ['get', 'k'], 'w'], paint: { 'fill-color': T.water } },
    line('street', 'streets', T.street, zoomed(12.5, .5, 14, 2, 16, 6), { minzoom: 12.5 }),
    line('road-edge', 'roads', T.edge, width(1.45)), line('road', 'roads', T.road, width(1)),
    line('metro', 'metro', T.metro, zoomed(9, 1, 14, 3), { paint: { 'line-dasharray': [2, 2] } }),
    ...BANDS.map(b => line('glow' + b, 'lit', R[night ? Math.min(b + 1, 5) : b], width(night ? 6.5 : 3), { filter: ['==', ['get', 'b'], b], paint: { 'line-blur': zoomed(9, 5, 13, 15, 16, 36), 'line-opacity': 0, ...fade } })).reverse(),
    ...BANDS.map(b => line('lit' + b, 'lit', R[b], width(1.25), { filter: ['==', ['get', 'b'], b], paint: { 'line-opacity': 0, ...fade } })).reverse(),
    { id: 'spot', type: 'fill', source: 'spot', paint: { 'fill-color': R[2], 'fill-opacity': .2 } }, line('spot-edge', 'spot', R[1], 2),
    line('path-edge', 'path', T.land, zoomed(10, 7, 16, 16)), line('path', 'path', T.path, zoomed(10, 3.5, 16, 9)),
    { id: 'dots', type: 'circle', source: 'dots', minzoom: 11.8, paint: { 'circle-color': ['match', ['get', 'b'], 0, R[0], 1, R[1], 2, R[2], 3, R[3], 4, R[4], R[5]], 'circle-radius': zoomed(11.8, 2, 14, 5), 'circle-stroke-width': 1.5, 'circle-stroke-color': T.land, 'circle-opacity': ['interpolate', ['linear'], ['zoom'], 11.8, 0, 12.6, 1], 'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 11.8, 0, 12.6, 1] } },
    { id: 'building', type: 'fill-extrusion', source: 'buildings', minzoom: 13.5, paint: { 'fill-extrusion-color': T.build, 'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 14.3, ['*', ['get', 'f'], 3.3]], 'fill-extrusion-opacity': night ? .8 : .75 } },
    { id: 'tower', type: 'fill-extrusion', source: 'towers', maxzoom: 12.8, paint: { 'fill-extrusion-color': ['match', ['get', 'b'], 0, R[0], 1, R[1], 2, R[2], 3, R[3], 4, R[4], 5, R[5], T.off], 'fill-extrusion-base': ['get', 'z'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 12.3, 1, 12.75, 0], 'fill-extrusion-vertical-gradient': false } },
    { id: 'name', type: 'symbol', source: 'names', maxzoom: 12.7, layout: { 'text-field': ['format', ['get', 'n'], {}, '\n', {}, ['get', 't'], { 'font-scale': .88 }], 'text-font': FONT, 'text-size': 13, 'text-anchor': 'top', 'text-offset': [0, .9], 'text-max-width': 9, 'text-padding': 3, 'symbol-sort-key': ['get', 's'] }, paint: { 'text-color': T.text, 'text-halo-color': T.halo, 'text-halo-width': 2 } }
  ];
}
const LIGHT = () => ({ anchor: 'viewport', position: [1.3, 215, 38], intensity: S.look === 'night' ? .38 : .3, color: '#ffffff' });
const SKY = () => ({ 'sky-color': tone().sky, 'horizon-color': tone().land, 'fog-color': tone().land, 'sky-horizon-blend': .6, 'horizon-fog-blend': .6, 'fog-ground-blend': .7, 'atmosphere-blend': 0 });

/* ---------- state worked out from the choices ---------- */
let map, reach, you, pins = [], timer, minutes = new Map(), byArea = [];
const items = () => SAMPLE[S.mode], one = () => items().find(i => i.id === S.pick);
const inReach = () => items().filter(i => minutes.get(i.id).min <= S.limit && (S.area === null || i.area === S.area)).sort((a, b) => S.sort === 'near' ? minutes.get(a.id).min - minutes.get(b.id).min : S.mode === 'earn' ? b.price - a.price : a.price - b.price);
const band = min => Math.min(5, Math.floor(min / 5)), words = n => S.mode === 'earn' ? plural(n, 'task', 'tasks') : plural(n, 'helper', 'helpers');

function measure() {
  reach.from(S.at.lat, S.at.lng, S.ride, S.mode === 'hire');
  minutes = new Map(items().map(i => { const r = reach.to(i.near); return [i.id, { ...r, min: Math.max(1, r.min) }]; }));
  byArea = AREAS.map((a, k) => ({ k, min: reach.to(a.near).min}));
}

/* ---------- drawing ---------- */
const src = id => map.getSource(id);
function streets(animate) {
  const lit = []; for (const e of reach.edges) { const t = (reach.time[e.a] + reach.time[e.b]) / 120; if (t < 30) lit.push(feat('LineString', e.line, { b: band(t), c: e.c })); }
  BANDS.forEach(b => ['glow', 'lit'].forEach(l => { map.setPaintProperty(l + b, 'line-opacity-transition', { duration: 0, delay: 0 }); map.setPaintProperty(l + b, 'line-opacity', 0); }));
  src('lit').setData(fc(lit)); clearTimeout(timer); timer = setTimeout(() => light(animate && !calm), 320);
}
function light(wave) { // the light runs outwards, one five-minute step after another
  BANDS.forEach(b => { const on = (b + 1) * 5 <= S.limit, t = { duration: wave ? 550 : 200, delay: wave ? b * 210 : 0 };
    [['glow', S.look === 'night' ? .62 : .32], ['lit', 1]].forEach(([l, o]) => { map.setPaintProperty(l + b, 'line-opacity-transition', t); map.setPaintProperty(l + b, 'line-opacity', on ? o : 0); }); });
}
const SIDE = 330, FLOOR = 170; // half the width of a tower and the height of one floor, in metres
function tower(a, grow) {
  const [, lat, lng] = AREAS[a.k], on = a.n > 0, b = on ? band(Math.min(a.min, S.limit - 1)) : 9, turn = .42, out = [], floors = Math.max(1, Math.round(a.n / 2));
  const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([x, y]) => { const X = (x * Math.cos(turn) - y * Math.sin(turn)) * SIDE, Y = (x * Math.sin(turn) + y * Math.cos(turn)) * SIDE; return [lng + X / 106200, lat + Y / 110650]; });
  const tall = on ? floors * grow : Math.min(1, grow * 2) * .7;
  for (let f = 0; f < tall; f++) out.push(feat('Polygon', [ring], { b, k: a.k, z: f * FLOOR, h: (f + Math.min(1, tall - f) * .8) * FLOOR }));
  return out;
}
let growing;
function towers(animate) {
  byArea.forEach(a => { a.n = items().filter(i => i.area === a.k && minutes.get(i.id).min <= S.limit).length; }); // only what is in reach, as in the list
  cancelAnimationFrame(growing); const t0 = performance.now(), far = Math.max(1, S.limit);
  const draw = now => { const t = now - t0; let busy = false;
    src('towers').setData(fc(byArea.flatMap(a => { const g = animate && !calm ? Math.min(1, Math.max(0, (t - 320 - Math.min(a.min, far) / 5 * 210) / 650)) : 1; if (g < 1) busy = true; return g ? tower(a, 1 - (1 - g) ** 3) : []; })));
    if (busy) growing = requestAnimationFrame(draw); };
  draw(t0);
  src('names').setData(fc(byArea.filter(a => reach.metres(S.at.lat, S.at.lng, AREAS[a.k][1], AREAS[a.k][2]) > 1500).map(a => { const on = a.n > 0; // the You tag stands in for the name of your own area
     return feat('Point', [AREAS[a.k][2], AREAS[a.k][1]], { k: a.k, n: AREAS[a.k][0], t: on ? words(a.n) : '', s: (on ? 0 : 100) - a.n }); })));
  src('dots').setData(fc(items().filter(i => minutes.get(i.id).min <= S.limit).map(i => feat('Point', [i.lng, i.lat], { b: band(minutes.get(i.id).min), id: i.id }))));
}
function placePins() { // price pins appear once the towers fade; the best offer goes first and none may overlap
  pins.forEach(p => p.remove()); pins = []; if (map.getZoom() < 12.7) return;
  const box = map.getContainer().getBoundingClientRect(), taken = [], u = map.project([S.at.lng, S.at.lat]); taken.push([u.x - 18, u.y - 18, u.x + 58, u.y + 18]);
  for (const id of ['tools', 'top', 'sheet']) { const q = $(id).getBoundingClientRect(); taken.push([q.left, q.top, q.right, q.bottom]); }
  const list = items().filter(i => minutes.get(i.id).min <= S.limit).sort((a, b) => (b.id === S.pick) - (a.id === S.pick) || (S.mode === 'earn' ? b.price - a.price : (b.live - a.live) || a.price - b.price));
  let first = true;
  for (const i of list) {
    const p = map.project([i.lng, i.lat]), text = S.mode === 'earn' ? rupees(i.price) : 'from ' + rupees(i.price), w = 26 + text.length * 4.6;
    if (p.x < w || p.y < 40 || p.x > box.width - w || p.y > box.height - 20) continue;
    const r = [p.x - w - 4, p.y - 24, p.x + w + 4, p.y + 24]; if (taken.some(q => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) continue;
    taken.push(r); const el = document.createElement('button'); el.className = 'pin' + (i.id === S.pick ? ' sel' : first && !S.pick ? ' top' : ''); first = false;
    el.innerHTML = `<span class="f${i.live ? ' on' : ''}">${svg(i.icon)}</span>${text}`; el.setAttribute('aria-label', `${i.title}, ${text}`);
    el.addEventListener('click', e => { e.stopPropagation(); choose(i.id); });
    pins.push(new maplibregl.Marker({ element: el }).setLngLat([i.lng, i.lat]).addTo(map)); if (pins.length > 28) break;
  }
}
function marked() { // the chosen one: its approximate area and the road there
  const i = one(); if (!i) { src('spot').setData(fc([])); src('path').setData(fc([])); return; }
  const c = []; for (let k = 0; k <= 48; k++) c.push([i.lng + 500 * Math.cos(k / 48 * 6.2832) / 106200, i.lat + 500 * Math.sin(k / 48 * 6.2832) / 110650]);
  src('spot').setData(fc([feat('Polygon', [c])])); src('path').setData(fc([feat('LineString', reach.path(minutes.get(i.id).at))]));
}

/* ---------- panel ---------- */
const row = i => { const m = Math.round(minutes.get(i.id).min); return `<button class="item" data-id="${i.id}"><span class="ico${i.live ? ' on' : ''}">${svg(i.icon)}</span><div><b>${esc(i.title)}</b><span>${esc(AREAS[i.area][0])} · ${m} min</span></div><span class="cost" style="color:var(--ink)">${S.mode === 'earn' ? '' : 'from '}${rupees(i.price)}</span></button>`; };
function panel() {
  const i = one(), sheet = $('sheet'), body = $('body'); sheet.classList.toggle('fit', !!i); body.scrollTop = 0;
  $('title').textContent = S.mode === 'earn' ? 'Find work' : 'Find help'; $('minsOut').textContent = S.limit + ' min'; $('mins').value = S.limit; key();
  if (i) {
    const m = Math.round(minutes.get(i.id).min), earn = S.mode === 'earn', first = earn ? '' : i.name.split(' ')[0];
    body.innerHTML = `<div class="one"><div class="head"><span class="ico${i.live ? ' on' : ''}">${svg(i.icon)}</span><h2>${esc(earn ? i.title : i.name)}</h2><button class="pill" id="shut" aria-label="Close">${svg('close')}</button></div>
      <div class="big">${earn ? '' : 'From '}${rupees(i.price)}</div>
      <dl class="facts"><div><dt>${earn ? 'You get there in' : 'Reaches you in'}</dt><dd>${m} min</dd></div><div><dt>Area</dt><dd>${esc(AREAS[i.area][0])}</dd></div>${earn ? `<div><dt>Offers so far</dt><dd>${i.offers || 'None yet'}</dd></div>` : `<div><dt>${esc(i.title)}</dt><dd>★ ${i.stars} (${i.done})</dd></div>`}</dl>
      <button class="go" id="go">${earn ? 'Send an offer' : `Send ${esc(first)} a task`}</button>
      <p class="note">${earn ? 'The circle shows the area only. You get the address after your offer is accepted.' : 'The circle shows the area only, never the exact spot.'}</p></div>`;
    $('shut').onclick = () => choose(null); $('go').onclick = () => toast('This is a preview. Nothing was sent.'); return;
  }
  const list = inReach(), more = S.limit < 30 ? `<button class="pill" id="wider">Show within ${S.limit + 5} min</button>` : '';
  body.innerHTML = `<div class="head">${S.area === null ? `<h2>${words(list.length)} ${S.mode === 'earn' ? 'you can reach' : 'can reach you'}</h2><button class="pill" id="sort">${S.sort === 'near' ? 'Nearest' : S.mode === 'earn' ? 'Best pay' : 'Lowest price'}</button>` : `<button class="pill" id="all" aria-label="Back to all areas">${svg('back')}</button><h2>${esc(AREAS[S.area][0])}: ${words(list.length)}</h2>`}</div>` + (list.length ? list.slice(0, 40).map(row).join('') : `<p class="none">Nothing in reach yet. ${S.limit < 30 ? 'Try a few more minutes.' : 'Try another area or a faster way to travel.'}</p>${more}`);
  body.querySelectorAll('.item').forEach(b => { b.onclick = () => choose(b.dataset.id); });
  if ($('sort')) $('sort').onclick = () => { S.sort = S.sort === 'near' ? 'price' : 'near'; panel(); };
  if ($('all')) $('all').onclick = () => { S.area = null; panel(); overview(); };
  if ($('wider')) $('wider').onclick = () => { S.limit += 5; limitChanged(); };
}
function lift(up) { $('sheet').classList.toggle('up', up); $('grip').setAttribute('aria-expanded', up); $('grip').setAttribute('aria-label', up ? 'Show the map' : 'Show the full list'); }
let toastTimer; function toast(t) { $('toast').textContent = t; $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2200); }

/* ---------- moving around ---------- */
const pad = () => wide.matches ? { left: 430, right: 70, top: 30, bottom: 30 } : innerHeight < 620 ? { left: 0, right: 0, top: 150, bottom: 150 } : { left: 10, right: 10, top: 170, bottom: S.pick ? 390 : 240 };
const fly = o => map.easeTo({ padding: pad(), duration: calm ? 0 : 900, ...o }), tilt = () => S.flat ? 0 : 54;
const overview = (duration = 900) => fly({ center: [S.at.lng, S.at.lat], zoom: wide.matches ? 11.9 : 11.3, pitch: tilt(), bearing: S.flat ? 0 : -16, duration: calm ? 0 : duration });
function choose(id) {
  S.pick = id; lift(false); panel(); marked(); const i = one();
  if (i) { const b = new maplibregl.LngLatBounds(); reach.path(minutes.get(id).at).forEach(p => b.extend(p)); b.extend([i.lng, i.lat]);
    const cam = map.cameraForBounds(b, { padding: wide.matches ? 90 : 56, bearing: S.flat ? 0 : -16, maxZoom: 14.6 }); if (cam) fly({ center: cam.center, zoom: Math.max(12.85, Math.min(14.6, cam.zoom)), pitch: tilt() }); }
  placePins();
}
function openArea(k) { S.area = k; S.pick = null; marked(); panel(); fly({ center: [AREAS[k][2], AREAS[k][1]], zoom: 13.9, pitch: tilt() }); }
function limitChanged() { light(false); towers(false); panel(); placePins(); }
function refresh(animate = true) { S.pick = null; S.area = null; measure(); streets(animate); towers(animate); marked(); panel(); placePins(); }
function moveYou(lat, lng) { S.at = { lat, lng }; you.setLngLat([lng, lat]); refresh(); }

const key = () => root.style.setProperty('--ramp', `linear-gradient(90deg,${ramp().map((c, i) => `${i * 5 < S.limit ? c : 'var(--surface2)'} ${i / 6 * 100}% ${(i + 1) / 6 * 100}%`).join(',')})`);
function paint() { // recolour every layer for the mode and the time of day
  root.dataset.mode = S.mode; root.dataset.look = S.look;
  key();
  document.querySelectorAll('.seg').forEach(s => { const v = s.id === 'modes' ? S.mode : S.ride; s.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v)); });
  $('look').innerHTML = svg(S.look === 'night' ? 'sun' : 'moon');
  $('tabs').innerHTML = [['home', 'Home'], ['map', S.mode === 'earn' ? 'Find work' : 'Explore'], ['work', S.mode === 'earn' ? 'My Work' : 'My Tasks'], ['wallet', 'Money'], ['person', 'Profile']].map(([i, t], k) => `<span${k === 1 ? ' class="here" aria-current="page"' : ''}>${svg(i)}${t}</span>`).join('');
  if (!map) return; map.setLight(LIGHT()); map.setSky(SKY());
  for (const l of layers()) for (const p in l.paint) if (!(p.startsWith('line-opacity') && /^(glow|lit)/.test(l.id))) map.setPaintProperty(l.id, p, l.paint[p]);
}
function opening() {
  S.pick = null; S.area = null; lift(false); marked(); panel(); pins.forEach(p => p.remove()); pins = [];
  map.jumpTo({ center: [S.at.lng + .02, S.at.lat - .01], zoom: 9.7, pitch: 0, bearing: 0, padding: pad() }); src('towers').setData(fc([]));
  BANDS.forEach(b => ['glow', 'lit'].forEach(l => { map.setPaintProperty(l + b, 'line-opacity-transition', { duration: 0, delay: 0 }); map.setPaintProperty(l + b, 'line-opacity', 0); }));
  overview(2300); setTimeout(() => { streets(true); towers(true); }, calm ? 0 : 1300);
}

/* ---------- start ---------- */
paint();
$('replay').innerHTML = svg('play'); $('home').innerHTML = svg('locate');
$('place').innerHTML = AREAS.map((a, k) => `<option value="${k}"${k === 1 ? ' selected' : ''}>${a[0]}</option>`).join('') + '<option value="own" hidden>Dropped pin</option>';
const get = f => fetch('data/' + f).then(r => { if (!r.ok) throw Error(f + ' ' + r.status); return r.json(); });
const undo = r => { const o = []; let x = 0, y = 0; for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; o.push([78 + x / 1e5, 17 + y / 1e5]); } return o; };

(async () => {
  const [roads, streetRows, land, buildings] = await Promise.all([get('roads.json'), get('streets.json'), get('land.json'), get('buildings.json'), document.fonts.load('800 16px "Plus Jakarta Sans"', 'A₹').catch(() => 0)]);
  reach = new Reach(roads); AREAS.forEach(a => { a.near = reach.near(a[1], a[2], 3); }); for (const m of ['earn', 'hire']) for (const i of SAMPLE[m]) i.near = reach.near(i.lat, i.lng, 3);
  measure(); panel(); performance.mark('list'); // the list is ready before the map is
  const data = { // handed over after the map starts: inside the style, the library would first check every point
    land: fc(land.filter(r => r[0] !== 'm').map(r => feat('Polygon', [undo(r.slice(1))], { k: r[0] }))), metro: fc(land.filter(r => r[0] === 'm').map(r => feat('LineString', undo(r.slice(1))))),
    streets: fc(streetRows.map(r => feat('LineString', undo(r)))), roads: fc(reach.edges.map(e => feat('LineString', e.line, { c: e.c }))),
    buildings: fc(buildings.map(r => feat('Polygon', [undo(r.slice(1))], { f: r[0] }))), lit: null, towers: null, names: null, dots: null, spot: null, path: null };
  map = new maplibregl.Map({ container: 'map', attributionControl: false, center: [S.at.lng, S.at.lat], zoom: 9.7, minZoom: 9.5, maxZoom: 16.4, maxPitch: 62, maxBounds: [[77.9, 17.0], [79.0, 17.9]], fadeDuration: 200,
    canvasContextAttributes: { antialias: true }, style: { version: 8, light: LIGHT(), sky: SKY(), layers: layers(), sources: Object.fromEntries(Object.keys(data).map(k => [k, { type: 'geojson', data: fc([]) }])) } });
  window.preview = { map, S, reach }; // for checking the page
  await new Promise(done => map.once('style.load', done)); $('wait').classList.add('gone'); performance.mark('map');
  for (const k in data) if (data[k]) src(k).setData(data[k]);
  map.once('load', () => performance.mark('full'));
  const el = document.createElement('div'); el.className = 'you'; el.innerHTML = '<i></i><b>You</b>';
  you = new maplibregl.Marker({ element: el, draggable: true, anchor: 'left', offset: [-13, 0] }).setLngLat([S.at.lng, S.at.lat]).addTo(map);
  you.on('dragend', () => { const p = you.getLngLat(); $('place').value = 'own'; moveYou(p.lat, p.lng); });
  opening();

  map.on('moveend', placePins); map.on('zoomstart', () => { if (map.getZoom() < 12.7) placePins(); });
  map.on('click', e => { const hit = map.queryRenderedFeatures([[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]], { layers: ['tower', 'name', 'dots'] })[0]; if (hit && hit.properties.k !== undefined) openArea(hit.properties.k); else if (hit && hit.properties.id) choose(hit.properties.id); else if (S.pick) choose(null); else lift(false); });
  map.on('mousemove', e => { map.getCanvas().style.cursor = map.queryRenderedFeatures(e.point, { layers: ['tower', 'name', 'dots'] }).length ? 'pointer' : ''; });
  $('modes').onclick = e => { const v = e.target.dataset.v; if (!v || v === S.mode) return; S.mode = v; history.replaceState(null, '', '#' + v); paint(); lift(false); refresh(); overview(); };
  $('rides').onclick = e => { const v = e.target.dataset.v; if (!v || v === S.ride) return; S.ride = v; paint(); refresh(); };
  $('mins').oninput = e => { S.limit = Math.max(5, +e.target.value); limitChanged(); };
  $('place').onchange = e => { if (AREAS[+e.target.value]) { const p = beside(+e.target.value); moveYou(p.lat, p.lng); overview(); } };
  $('tilt').onclick = () => { S.flat = !S.flat; $('tilt').textContent = S.flat ? '3D' : '2D'; map.easeTo({ pitch: tilt(), bearing: S.flat ? 0 : -16, duration: calm ? 0 : 700 }); };
  $('look').onclick = () => { S.look = S.look === 'night' ? 'day' : 'night'; paint(); light(false); };
  $('replay').onclick = opening; $('home').onclick = () => { S.area = null; choose(null); overview(); };
  let y0 = null; $('grip').onpointerdown = e => { y0 = e.clientY; $('grip').setPointerCapture(e.pointerId); };
  $('grip').onpointerup = e => { if (y0 === null) return; const d = e.clientY - y0; y0 = null; if (S.pick) { if (d > 20) choose(null); return; } lift(Math.abs(d) < 8 ? !$('sheet').classList.contains('up') : d < 0); };
  $('grip').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); lift(!$('sheet').classList.contains('up')); } };
  let size = ''; const fit = () => { // some viewers open the page before its frame has a size, so follow the size ourselves
    const now = $('map').clientWidth + 'x' + $('map').clientHeight, c = map.getCanvas(), off = Math.abs(c.clientWidth - $('map').clientWidth) > 1 || Math.abs(c.clientHeight - $('map').clientHeight) > 1;
    if (now === size && !off) return; const moved = size || off; size = now; if (!$('map').clientWidth) return; map.resize(); if (moved && !S.pick && S.area === null) overview(0);
  };
  const frame = new ResizeObserver(fit); frame.observe($('map')); addEventListener('resize', fit); fit();
})().catch(e => { console.error(e); $('wait').textContent = 'The map could not load. Reload the page to try again.'; $('wait').classList.remove('gone'); });
}
