// Where in the world? — a tap-the-country map game.
// A round is 10 countries. Tap where you think each one is; closer taps score more.
// Countries you miss come back more often; ones you know well come back less.
// The map (Natural Earth via world-atlas) and d3 load from jsDelivr the first time
// and are then cached by the service worker.

const D3_URL = "https://cdn.jsdelivr.net/npm/d3@7/+esm";
const TOPO_URL = "https://cdn.jsdelivr.net/npm/topojson-client@3/+esm";
const ATLAS_URL = "https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json";
const ROUND = 10;
const EARTH_KM = 6371;

// Rough view boxes per region: [west, south, east, north] in degrees.
const REGIONS = {
  World: [-170, -56, 180, 75],
  Europe: [-25, 34, 45, 71],
  Asia: [25, -11, 150, 55],
  Africa: [-20, -36, 52, 38],
  Americas: [-130, -56, -30, 72],
  Oceania: [110, -48, 180, 8],
};

let d3, features, byId, countries, tiny; // loaded once
let ctx; // { store, toast, esc }
let view;
let ui = {}; // svg, g, proj, path, zoom, W, H
let game = null;
let region = "World";

const fmtKm = (km) => `${Math.round(km).toLocaleString("en-GB")} km`;

async function load() {
  if (features) return;
  const [d3m, topo, atlas, list] = await Promise.all([
    import(D3_URL),
    import(TOPO_URL),
    fetch(ATLAS_URL).then((r) => r.json()),
    fetch("data/countries.json", { cache: "no-cache" }).then((r) => r.json()),
  ]);
  d3 = d3m;
  features = topo.feature(atlas, atlas.objects.countries).features
    .filter((f) => f.id !== "010"); // drop Antarctica
  byId = new Map(features.map((f) => [f.id, f]));
  countries = list.filter((c) => byId.has(c.id)); // only ones the map can draw
  tiny = new Set(countries.filter((c) => d3.geoArea(byId.get(c.id)) < 2e-5).map((c) => c.id)); // ≈ under 800 km²
}

/* ---------------- stats ---------------- */
const stats = () => ctx.store.get("geo", {});
function record(id, right) {
  const s = stats();
  const c = s[id] || { seen: 0, right: 0, streak: 0 };
  c.seen++;
  if (right) { c.right++; c.streak++; } else c.streak = 0;
  c.last = right ? 1 : 0;
  s[id] = c;
  ctx.store.set("geo", s);
}
function pickRound(pool) {
  const s = stats();
  const weight = (c) => {
    const st = s[c.id];
    if (!st) return tiny.has(c.id) ? 0.6 : 3; // never asked (microstates less often at first)
    if (!st.last) return 5;       // missed last time
    if (st.streak >= 2) return 0.4; // known well
    return 1.2;
  };
  const items = pool.map((c) => ({ c, w: weight(c) }));
  const out = [];
  while (out.length < Math.min(ROUND, items.length)) {
    const total = items.reduce((a, b) => a + b.w, 0);
    let r = Math.random() * total;
    const i = items.findIndex((it) => (r -= it.w) < 0);
    out.push(items.splice(i < 0 ? items.length - 1 : i, 1)[0].c);
  }
  return out;
}

/* ---------------- map drawing ---------------- */
function buildMap(wrap) {
  wrap.innerHTML = "";
  const W = wrap.clientWidth, H = wrap.clientHeight;
  // fit the whole globe to the width and centre it; regions are shown by zooming in
  const proj = d3.geoNaturalEarth1().fitWidth(W, { type: "Sphere" });
  const [[, sy0], [, sy1]] = d3.geoPath(proj).bounds({ type: "Sphere" });
  proj.translate([proj.translate()[0], proj.translate()[1] + (H - (sy1 - sy0)) / 2 - sy0]);
  const path = d3.geoPath(proj);
  const svg = d3.select(wrap).append("svg")
    .attr("viewBox", [0, 0, W, H]).attr("class", "geo");
  const g = svg.append("g");
  g.append("path").datum({ type: "Sphere" }).attr("class", "ocean").attr("d", path);
  g.append("g").attr("class", "lands").selectAll("path")
    .data(features).join("path")
    .attr("class", (f) => `land ${landClass(f.id)}`)
    .attr("data-id", (f) => f.id)
    .attr("d", path);
  const marks = g.append("g").attr("class", "marks");
  const zoom = d3.zoom().scaleExtent([1, 60]).clickDistance(8)
    .on("zoom", (e) => {
      g.attr("transform", e.transform);
      ui.k = e.transform.k;
      marks.selectAll("circle").attr("r", function () { return (this.classList.contains("ring") ? 16 : 6) / ui.k; })
        .attr("stroke-width", 2 / ui.k);
      marks.selectAll("text").attr("font-size", 14 / ui.k).attr("stroke-width", 3 / ui.k);
      marks.selectAll("line").attr("stroke-width", 2 / ui.k).attr("stroke-dasharray", `${5 / ui.k} ${4 / ui.k}`);
    });
  svg.call(zoom).on("dblclick.zoom", null);
  svg.on("click", onTap);
  ui = { svg, g, marks, proj, path, zoom, W, H, k: 1 };
}
function landClass(id) {
  if (game) return "";
  const s = stats()[id];
  if (!s) return "";
  return s.last ? "known" : "missed";
}
function boundsOf(box) {
  const [w, s, e, n] = box;
  const pts = [];
  for (let i = 0; i <= 8; i++) {
    const lon = w + ((e - w) * i) / 8, lat = s + ((n - s) * i) / 8;
    pts.push([lon, s], [lon, n], [w, lat], [e, lat]);
  }
  const xy = pts.map((p) => ui.proj(p));
  return [[d3.min(xy, (p) => p[0]), d3.min(xy, (p) => p[1])], [d3.max(xy, (p) => p[0]), d3.max(xy, (p) => p[1])]];
}
function zoomTo([[x0, y0], [x1, y1]], { pad = 0.9, max = 40, ms = 650, fill = false } = {}) {
  const { W, H } = ui;
  const contain = 1 / Math.max((x1 - x0) / W, (y1 - y0) / H);
  const cover = 1 / Math.min((x1 - x0) / W, (y1 - y0) / H);
  const k = Math.max(1, Math.min(max, pad * (fill ? Math.sqrt(contain * cover) : contain)));
  const t = d3.zoomIdentity.translate(W / 2, H / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
  ui.svg.transition().duration(ms).ease(d3.easeCubicOut).call(ui.zoom.transform, t);
}
const fitRegion = (ms = 650) => zoomTo(boundsOf(REGIONS[region]), { pad: region === "World" ? 1.35 : 0.95, fill: region !== "World", ms });
function zoomBy(f) { ui.svg.transition().duration(250).call(ui.zoom.scaleBy, f); }

/* ---------------- game ---------------- */
function start() {
  const pool = region === "World" ? countries : countries.filter((c) => c.region === region);
  game = { queue: pickRound(pool), i: 0, score: 0, results: [], answered: false };
  renderGame();
}
function current() { return game.queue[game.i]; }

function renderShell(inner) {
  view.innerHTML = inner;
  // size the map to fill the screen under the bar and the prompt
  const wrap = view.querySelector(".geo-wrap");
  const barH = document.querySelector("#bar").getBoundingClientRect().height;
  const above = wrap.getBoundingClientRect().top - (view.getBoundingClientRect().top);
  const below = view.querySelector(".geo-sheet")?.offsetHeight || 0;
  wrap.style.height = `${Math.max(280, window.innerHeight - barH - above - below)}px`;
  buildMap(wrap);
  return wrap;
}

function renderHome() {
  game = null;
  const s = stats();
  const pool = region === "World" ? countries : countries.filter((c) => c.region === region);
  const known = pool.filter((c) => s[c.id]?.last).length;
  const missed = pool.filter((c) => s[c.id] && !s[c.id].last).length;
  const best = ctx.store.get("geoBest", {})[region];
  renderShell(`
    <div class="geo-top">
      <div class="geo-chips">${Object.keys(REGIONS).map((r) =>
        `<button class="chip" data-region="${r}" aria-current="${r === region}">${r}</button>`).join("")}</div>
      <div class="geo-home">
        <div>
          <div class="geo-title">Where in the world?</div>
          <div class="geo-sub">${known} of ${pool.length} known${missed ? ` · ${missed} to practise` : ""}${best != null ? ` · best ${best}/${ROUND * 100}` : ""}</div>
        </div>
        <button class="pill" data-geo-start>Play ${ROUND} <span class="arrow">→</span></button>
      </div>
    </div>
    <div class="geo-wrap"></div>
    ${zoomButtons()}
    <div class="geo-legend"><span class="sw known"></span>known <span class="sw missed"></span>missed last time</div>`);
  fitRegion(0);
}

function renderGame() {
  const c = current();
  renderShell(`
    <div class="geo-top">
      <div class="geo-prompt">
        <div><span class="geo-q">Where is</span> <strong class="geo-name">${ctx.esc(c.name)}</strong>?</div>
        <div class="geo-progress">${game.i + 1}/${game.queue.length} · ${game.score} pts</div>
      </div>
    </div>
    <div class="geo-wrap"></div>
    ${zoomButtons()}
    <div class="geo-sheet" hidden></div>`);
  fitRegion(0);
}
const zoomButtons = () => `<div class="geo-zoom">
  <button class="icon-btn" data-zoom="in" aria-label="Zoom in">+</button>
  <button class="icon-btn" data-zoom="out" aria-label="Zoom out">−</button>
  <button class="icon-btn" data-zoom="fit" aria-label="Show whole region">⤢</button></div>`;

function flatCoords(geom) {
  const out = [];
  const walk = (a) => (typeof a[0] === "number" ? out.push(a) : a.forEach(walk));
  walk(geom.coordinates);
  return out;
}
function onTap(event) {
  if (!game || game.answered) return;
  const [x, y] = d3.pointer(event, ui.g.node());
  const ll = ui.proj.invert([x, y]);
  if (!ll || Number.isNaN(ll[0])) return;
  const c = current();
  const target = byId.get(c.id);
  const tapped = features.find((f) => d3.geoContains(f, ll));

  // distance from the tap to the nearest edge of the right country (0 if inside)
  let dist = 0, nearest = null;
  if (!d3.geoContains(target, ll)) {
    dist = Infinity;
    for (const p of flatCoords(target.geometry)) {
      const d = d3.geoDistance(ll, p);
      if (d < dist) { dist = d; nearest = p; }
    }
    dist *= EARTH_KM;
  }
  // fat-finger allowance: about 14 screen pixels at the current zoom
  const ll2 = ui.proj.invert([x + 14 / ui.k, y]);
  const tolerance = Math.min(150, Math.max(25, d3.geoDistance(ll, ll2) * EARTH_KM)); // zoom in for tiny countries
  const right = dist <= tolerance;
  const pts = right ? 100 : Math.max(0, Math.round(100 - dist / 20));

  game.answered = true;
  game.score += pts;
  game.results.push({ c, right, dist, pts, tapped: tapped && tapped.id !== c.id ? tapped.id : null });
  record(c.id, right);

  // draw the answer
  ui.g.selectAll(".land").classed("target", (f) => f.id === c.id)
    .classed("right", (f) => right && f.id === c.id)
    .classed("wrong", (f) => !right && tapped && f.id === tapped.id && f.id !== c.id);
  const m = ui.marks;
  const tp = [x, y];
  if (!right && nearest) {
    const np = ui.proj(nearest);
    m.append("line").attr("x1", tp[0]).attr("y1", tp[1]).attr("x2", np[0]).attr("y2", np[1]);
  }
  m.append("circle").attr("cx", tp[0]).attr("cy", tp[1]).attr("class", right ? "hit" : "miss");
  const [cx, cy] = ui.path.centroid(target);
  m.append("text").attr("x", cx).attr("y", cy).attr("text-anchor", "middle").attr("dy", "-0.6em").text(c.name);
  // tiny countries get a ring so you can actually see where they are
  if (tiny.has(c.id)) m.insert("circle", ":first-child").attr("class", "ring").attr("cx", cx).attr("cy", cy);
  m.selectAll("*").attr("r", function () { return (this.classList.contains("ring") ? 16 : 6) / ui.k; }).attr("font-size", 14 / ui.k)
    .attr("stroke-width", function () { return (this.tagName === "text" ? 3 : 2) / ui.k; })
    .attr("stroke-dasharray", function () { return this.tagName === "line" ? `${5 / ui.k} ${4 / ui.k}` : null; });

  // frame the target (and the tap) unless the country is enormous
  const [[a, b], [cc, d]] = ui.path.bounds(target);
  const box = [[Math.min(a, x), Math.min(b, y)], [Math.max(cc, x), Math.max(d, y)]];
  if (box[1][0] - box[0][0] < ui.W * 0.9) zoomTo(box, { pad: 0.6, max: 14 });

  const tappedName = tapped && tapped.id !== c.id
    ? (countries.find((k) => k.id === tapped.id)?.name || tapped.properties.name) : null;
  const sheet = view.querySelector(".geo-sheet");
  sheet.hidden = false;
  sheet.innerHTML = `
    <div class="geo-result ${right ? "ok" : "no"}">
      <div class="geo-verdict">${right ? "Spot on" : tappedName ? `That's ${ctx.esc(tappedName)}` : "Not quite"}
        <span class="geo-pts">+${pts}</span></div>
      <div class="geo-detail">${right ? `${ctx.esc(c.name)} — you got it.` : `${ctx.esc(c.name)} is ${fmtKm(dist)} away.`}</div>
    </div>
    <button class="pill" data-geo-next>${game.i + 1 < game.queue.length ? "Next" : "See score"} <span class="arrow">→</span></button>`;
  view.querySelector(".geo-progress").textContent = `${game.i + 1}/${game.queue.length} · ${game.score} pts`;
}

function next() {
  game.i++;
  game.answered = false;
  if (game.i >= game.queue.length) return renderEnd();
  ui.marks.selectAll("*").remove();
  ui.g.selectAll(".land").classed("target right wrong", false);
  view.querySelector(".geo-sheet").hidden = true;
  view.querySelector(".geo-name").textContent = current().name;
  view.querySelector(".geo-progress").textContent = `${game.i + 1}/${game.queue.length} · ${game.score} pts`;
  fitRegion();
}

function renderEnd() {
  const best = ctx.store.get("geoBest", {});
  const isBest = best[region] == null || game.score > best[region];
  if (isBest) { best[region] = game.score; ctx.store.set("geoBest", best); }
  const max = game.queue.length * 100;
  view.innerHTML = `<div class="geo-end">
    <div class="geo-score">${game.score}<span>/${max}</span></div>
    <div class="geo-sub">${isBest ? "New best for " + region + "!" : `${region} best: ${best[region]}`}</div>
    <ol class="geo-list">${game.results.map((r) => `<li class="${r.right ? "ok" : "no"}">
      <span>${ctx.esc(r.c.name)}</span>
      <span>${r.right ? "✓" : fmtKm(r.dist)} · +${r.pts}</span></li>`).join("")}</ol>
    <div class="nav-pair">
      <button class="pill ghost" data-geo-home>Map</button>
      <button class="pill" data-geo-start>Play again <span class="arrow">→</span></button>
    </div></div>`;
  game = null;
}

/* ---------------- entry ---------------- */
let wired = false;
export async function openMap(el, context) {
  ctx = context; view = el;
  if (!features) view.innerHTML = `<div class="empty"><strong>Loading the map…</strong>First time only.</div>`;
  try { await load(); } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="empty"><strong>Couldn't load the map</strong>It needs a connection the first time.</div>`;
    return;
  }
  if (game) renderGame(); else renderHome();
  if (wired) return;
  wired = true;
  view.addEventListener("click", (e) => {
    const r = e.target.closest("[data-region]");
    if (r) { region = r.dataset.region; return renderHome(); }
    if (e.target.closest("[data-geo-start]")) return start();
    if (e.target.closest("[data-geo-next]")) return next();
    if (e.target.closest("[data-geo-home]")) return renderHome();
    const z = e.target.closest("[data-zoom]");
    if (z) {
      if (z.dataset.zoom === "in") zoomBy(1.8);
      else if (z.dataset.zoom === "out") zoomBy(1 / 1.8);
      else fitRegion();
    }
  });
  let rt;
  window.addEventListener("resize", () => {
    clearTimeout(rt);
    rt = setTimeout(() => { if (!view.hidden && !game) renderHome(); }, 200);
  });
}
