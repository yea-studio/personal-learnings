// Snippets — a thread-style reader for bite-sized learning.
// All content lives in /data; this file loads it, mixes it, and renders the feed.

const $ = (s, el = document) => el.querySelector(s);
const BATCH = 20;

const state = {
  topics: [],          // from data/topics.json
  topicById: {},
  threads: [],         // every thread, with .topic attached
  byId: {},
  list: [],            // current feed order (used for "next thread")
  feedKey: null,       // which feed is rendered in #feedView
  scroll: {},          // feedKey -> scrollY
  rendered: 0,
  inApp: false,        // whether we've navigated within the app (for Back)
};

/* ---------------- storage ---------------- */
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
let saved = store.get("saved", []);       // array of ids, newest first
const isSaved = (id) => saved.includes(id);
function toggleSaved(id) {
  saved = isSaved(id) ? saved.filter((x) => x !== id) : [id, ...saved];
  store.set("saved", saved);
  toast(isSaved(id) ? "Saved" : "Removed from saved");
  return isSaved(id);
}

/* ---------------- mixing algorithm ----------------
   1. Each topic's threads are shuffled with a seeded RNG (stable for the day,
      new when you tap shuffle).
   2. Topics are interleaved by weighted random choice (weight = threads left
      in that topic), never picking the same topic twice in a row when another
      is available. Result: a varied feed where every thread appears once. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function mix(threads, seed) {
  const rand = rng(seed);
  const queues = new Map();
  for (const t of threads) {
    if (!queues.has(t.topic)) queues.set(t.topic, []);
    queues.get(t.topic).push(t);
  }
  for (const [k, q] of queues) queues.set(k, shuffle(q, rand));
  const out = [];
  let last = null;
  while (out.length < threads.length) {
    let pool = [...queues].filter(([, q]) => q.length);
    if (pool.length > 1) pool = pool.filter(([k]) => k !== last);
    const total = pool.reduce((s, [, q]) => s + q.length, 0);
    let r = rand() * total;
    let pick = pool[pool.length - 1];
    for (const p of pool) { r -= p[1].length; if (r < 0) { pick = p; break; } }
    out.push(pick[1].shift());
    last = pick[0];
  }
  return out;
}
function currentSeed(fresh = false) {
  const today = new Date().toISOString().slice(0, 10);
  let m = store.get("mix", null);
  if (fresh || !m || m.day !== today) {
    m = { day: today, seed: Math.floor(Math.random() * 2 ** 31) };
    store.set("mix", m);
  }
  return m.seed;
}

/* ---------------- text formatting ----------------
   Mini-markup used in the data files:
     **bold**          ==highlight==
     {汉字|hàn zì}      characters with pinyin above (ruby)
     blank line        new paragraph; single newline = line break */
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const HAN = /\p{Script=Han}/u;

export function ruby(zh, py) {
  const syl = py.trim().split(/\s+/);
  let i = 0, out = "";
  for (const ch of zh) {
    if (HAN.test(ch) && i < syl.length) out += `<ruby>${esc(ch)}<rt>${esc(syl[i++])}</rt></ruby>`;
    else out += esc(ch);
  }
  return out;
}
function fmt(src) {
  return src.trim().split(/\n{2,}/).map((para) => {
    let h = esc(para);
    h = h.replace(/\{([^|{}]+)\|([^{}]+)\}/g, (_, zh, py) => `<span class="zh">${ruby(zh, py)}</span>`);
    h = h.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    h = h.replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, "$1<i>$2</i>");
    h = h.replace(/==(.+?)==/g, "<em>$1</em>");
    h = h.replace(/\n/g, "<br>");
    return `<p>${h}</p>`;
  }).join("");
}

/* ---------------- rendering ---------------- */
const ICON = {
  reply: '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg>',
  save: '<svg viewBox="0 0 24 24"><path d="M6 4h12v16l-6-4.5L6 20z"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M12 15V4M8 8l4-4 4 4M5 13v6h14v-6"/></svg>',
};

function avatar(topic) {
  return `<div class="avatar av-${topic.color}" aria-hidden="true">${esc(topic.avatar)}</div>`;
}
function meta(topic, era) {
  return `<div class="meta"><span class="name">${esc(topic.name)}</span>
    <span class="handle">@${esc(topic.handle)}</span>${era ? `<span class="dot">·</span><span class="era">${esc(era)}</span>` : ""}</div>`;
}
function leadBody(t) {
  let h = "";
  if (t.poem) {
    const p = t.poem;
    h += `<div class="poem" lang="zh">
      <div class="poem-title">${ruby(p.title, p.titlePy)}</div>
      <div class="poem-author">${esc(p.dynasty)} · ${ruby(p.author, p.authorPy)}</div>
      ${p.lines.map(([zh, py]) => `<div class="poem-line">${ruby(zh, py)}</div>`).join("")}
    </div>`;
  }
  if (t.idiom) {
    const d = t.idiom;
    h += `<div class="idiom" lang="zh"><div class="idiom-zh">${ruby(d.zh, d.py)}</div>
      ${d.en ? `<div class="idiom-en">${esc(d.en)}</div>` : ""}</div>`;
  }
  if (t.text) h = fmt(t.text) + h;
  return h;
}
function actions(t) {
  const on = isSaved(t.id);
  return `<div class="actions">
    <span class="act" aria-label="${t.replies.length} replies">${ICON.reply}${t.replies.length}</span>
    <button class="act save${on ? " saved" : ""}" data-save="${t.id}" aria-pressed="${on}" aria-label="Save">${ICON.save}</button>
    <button class="act share" data-share="${t.id}" aria-label="Share">${ICON.share}</button>
  </div>`;
}
function postCard(t) {
  const topic = state.topicById[t.topic];
  return `<article class="post" data-open="${t.id}">
    ${avatar(topic)}
    <div>${meta(topic, t.era)}<div class="body">${leadBody(t)}</div>${actions(t)}</div>
  </article>`;
}

/* feed */
/* ---------------- seen threads ----------------
   A thread counts as seen once you've scrolled past it in the feed or opened it.
   Seen threads are left out of the feed until you choose to bring them back. */
let seen = new Set(store.get("seen", []));
function markSeen(ids) {
  let changed = false;
  for (const id of ids) if (!seen.has(id)) { seen.add(id); changed = true; }
  if (changed) store.set("seen", [...seen]);
}
function markScrolledPast() {
  if ($("#feedView").hidden) return;
  const top = barH();
  const past = [...document.querySelectorAll("#feedItems .post")]
    .filter((p) => p.getBoundingClientRect().bottom < top)
    .map((p) => p.dataset.open);
  markSeen(past);
}
const inScope = (key) => (key === "all" ? state.threads : state.threads.filter((t) => t.topic === key));
function feedList(key) {
  // mix everything first, then drop read threads, so the order stays stable as you read
  return mix(inScope(key), currentSeed()).filter((t) => !seen.has(t.id));
}
function resetSeen(key) {
  const ids = new Set(inScope(key).map((t) => t.id));
  seen = new Set([...seen].filter((id) => !ids.has(id)));
  store.set("seen", [...seen]);
  store.set("pos", null);
  renderFeed(key, { force: true });
  toast("Read threads are back");
}
function renderFeed(key, { force = false } = {}) {
  const view = $("#feedView");
  showView("feed");
  if (state.feedKey === key && !force) {
    requestAnimationFrame(() => window.scrollTo(0, state.scroll[key] || 0));
    return;
  }
  state.feedKey = key;
  state.list = feedList(key);
  state.rendered = 0;
  view.className = "view feed";
  view.innerHTML = `<div id="feedItems"></div><div class="sentinel" id="sentinel"></div>`;
  appendBatch();
  window.scrollTo(0, 0);
}
function appendBatch() {
  const items = $("#feedItems");
  if (!items) return;
  const next = state.list.slice(state.rendered, state.rendered + BATCH);
  items.insertAdjacentHTML("beforeend", next.map(postCard).join(""));
  state.rendered += next.length;
  if (state.rendered >= state.list.length) {
    $("#sentinel")?.remove();
    const total = inScope(state.feedKey).length;
    const unread = inScope(state.feedKey).filter((t) => !seen.has(t.id)).length;
    const leftAfter = unread - state.list.filter((t) => !seen.has(t.id)).length;
    items.insertAdjacentHTML("afterend", state.list.length ? `<div class="end">
      <h3>You're all caught up</h3>
      <div>That's every unread thread here. ${total - unread} of ${total} read so far.</div>
      ${leftAfter > 0 ? `<button class="pill" data-shuffle>Load ${leftAfter} more <span class="arrow">→</span></button>` : ""}
    </div>` : `<div class="end">
      <h3>You've read all ${total} threads</h3>
      <div>New threads will appear here as they're added.</div>
      <button class="pill ghost" data-reset-seen>Read them again <span class="arrow">↻</span></button>
    </div>`);
  }
}
const io = new IntersectionObserver((entries) => {
  if (entries.some((e) => e.isIntersecting)) appendBatch();
}, { rootMargin: "800px" });
const mo = new MutationObserver(() => { const s = $("#sentinel"); if (s) io.observe(s); });
mo.observe($("#feedView"), { childList: true });

/* thread */
function renderThread(id) {
  const t = state.byId[id];
  if (t) markSeen([id]);
  const view = $("#threadView");
  showView("thread");
  if (!t) {
    view.innerHTML = `<div class="empty"><strong>Thread not found</strong>It may have been renamed or removed.</div>`;
    return;
  }
  const topic = state.topicById[t.topic];
  const n = t.replies.length;
  const list = state.list.length ? state.list : mix(state.threads, currentSeed());
  const idx = list.findIndex((x) => x.id === id);
  const next = idx >= 0 ? list[idx + 1] : null;
  view.className = "view thread";
  view.innerHTML = `
    <article class="post lead">
      ${avatar(topic)}
      <div>${meta(topic, t.era)}<div class="body">${leadBody(t)}</div>${actions(t)}</div>
    </article>
    ${t.replies.map((r, i) => `
      <article class="post reply">
        ${avatar(topic)}
        <div>${meta(topic, `${i + 1}/${n}`)}<div class="body">${fmt(r)}</div></div>
      </article>`).join("")}
    <div class="thread-end">
      End of thread
      <div class="nav-pair">
        <button class="pill ghost" data-back>← Back</button>
        ${next ? `<a class="pill" href="#/t/${next.id}">Next thread <span class="arrow">→</span></a>` : ""}
      </div>
    </div>`;
  window.scrollTo(0, 0);
}

/* map game (loaded on demand) */
async function renderMap() {
  showView("map");
  window.scrollTo(0, 0);
  const m = await import("./map.js?v=12");
  m.openMap($("#mapView"), { store, toast, esc });
}

/* saved */
function renderSaved() {
  const view = $("#savedView");
  showView("saved");
  const items = saved.map((id) => state.byId[id]).filter(Boolean);
  state.list = items;
  view.className = "view feed";
  view.innerHTML = items.length
    ? items.map(postCard).join("")
    : `<div class="empty"><strong>Nothing saved yet</strong>Tap the bookmark on any thread to keep it here.</div>`;
  window.scrollTo(0, 0);
}

/* ---------------- chrome: bar, chips, views ---------------- */
function renderChips() {
  const chips = [{ id: "all", label: "For you" }, ...state.topics.map((t) => ({ id: t.id, label: t.label }))];
  $("#chips").innerHTML = chips.map((c) =>
    `<a class="chip" data-chip="${c.id}" href="${c.id === "all" ? "#/" : `#/topic/${c.id}`}">${esc(c.label)}</a>`).join("");
}
function setChip(id) {
  document.querySelectorAll(".chip").forEach((c) => {
    const on = c.dataset.chip === id;
    c.setAttribute("aria-current", on);
    if (on) c.scrollIntoView({ inline: "nearest", block: "nearest" });
  });
}
function showView(name) {
  for (const v of ["feed", "thread", "saved", "map"]) $(`#${v}View`).hidden = v !== name;
  const sub = name !== "feed";
  $("#backBtn").hidden = !sub;
  $("#brand").hidden = sub;
  $("#barTitle").hidden = !sub;
  $("#barTitle").textContent = { thread: "Thread", saved: "Saved", map: "Countries" }[name] || "";
  $("#chips").hidden = sub;
  $("#shuffleBtn").hidden = sub;
  $("#savedBtn").classList.toggle("on", name === "saved");
  $("#mapBtn").classList.toggle("on", name === "map");
  $("#pinyinBtn").hidden = name === "map";
}

function route() {
  const h = location.hash.replace(/^#\/?/, "");
  const [kind, arg] = h.split("/");
  if (kind === "t" && arg) return renderThread(decodeURIComponent(arg));
  if (kind === "saved") return renderSaved();
  if (kind === "map") return renderMap();
  const key = kind === "topic" && state.topicById[arg] ? arg : "all";
  setChip(key);
  renderFeed(key);
}

/* ---------------- scroll memory ----------------
   In-session: state.scroll keeps the pixel offset per feed.
   Across reopening the app: we save the post at the top of the screen
   (its id + offset) plus the route, and restore them on the next launch.
   Only restored if the mix is unchanged (same day, no reshuffle). */
const barH = () => $("#bar").getBoundingClientRect().height;
function saveAnchor() {
  if ($("#feedView").hidden || !state.feedKey) return;
  const top = barH();
  const post = [...document.querySelectorAll("#feedItems .post")]
    .find((p) => p.getBoundingClientRect().bottom > top + 8);
  if (!post) return;
  store.set("pos", {
    key: state.feedKey,
    seed: currentSeed(),
    id: post.dataset.open,
    offset: Math.round(post.getBoundingClientRect().top - top),
    y: window.scrollY,
  });
}
function restoreAnchor() {
  const pos = store.get("pos", null);
  if (!pos || pos.key !== state.feedKey || pos.seed !== currentSeed()) return false;
  const idx = state.list.findIndex((t) => t.id === pos.id);
  if (idx < 0) return false;
  while (state.rendered <= idx) appendBatch();
  const el = document.querySelector(`#feedItems [data-open="${CSS.escape(pos.id)}"]`);
  if (!el) return false;
  const y = window.scrollY + el.getBoundingClientRect().top - barH() - pos.offset;
  window.scrollTo(0, Math.max(0, y));
  return true;
}
let saveTimer;
window.addEventListener("scroll", () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { markScrolledPast(); saveAnchor(); }, 250);
}, { passive: true });
window.addEventListener("pagehide", () => { markScrolledPast(); saveAnchor(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) { markScrolledPast(); saveAnchor(); } });

if ("scrollRestoration" in history) history.scrollRestoration = "manual";
let lastHash = location.hash;
window.addEventListener("hashchange", () => {
  // remember where we were in the feed before leaving it
  const prev = lastHash.replace(/^#\/?/, "").split("/")[0];
  if (prev !== "t" && prev !== "saved" && state.feedKey) {
    state.scroll[state.feedKey] = window.scrollY;
    markScrolledPast();
    saveAnchor();
  }
  lastHash = location.hash;
  store.set("route", location.hash);
  state.inApp = true;
  route();
});
window.__snippets = state; // handy for debugging in devtools

/* ---------------- events ---------------- */
document.addEventListener("click", async (e) => {
  const save = e.target.closest("[data-save]");
  if (save) {
    const on = toggleSaved(save.dataset.save);
    document.querySelectorAll(`[data-save="${save.dataset.save}"]`).forEach((b) => {
      b.classList.toggle("saved", on); b.setAttribute("aria-pressed", on);
    });
    return;
  }
  const share = e.target.closest("[data-share]");
  if (share) {
    const t = state.byId[share.dataset.share];
    const url = `${location.origin}${location.pathname}#/t/${t.id}`;
    const title = `${state.topicById[t.topic].name}`;
    try {
      if (navigator.share) await navigator.share({ title, url });
      else { await navigator.clipboard.writeText(url); toast("Link copied"); }
    } catch {}
    return;
  }
  if (e.target.closest("[data-shuffle]")) return reshuffle();
  if (e.target.closest("[data-reset-seen]")) return resetSeen(state.feedKey || "all");
  if (e.target.closest("[data-back]")) return goBack();
  const open = e.target.closest("[data-open]");
  if (open && !e.target.closest("a, button")) location.hash = `#/t/${open.dataset.open}`;
});
$("#backBtn").addEventListener("click", goBack);
$("#shuffleBtn").addEventListener("click", reshuffle);
$("#themeBtn").addEventListener("click", () => {
  const dark = document.documentElement.dataset.theme !== "dark" &&
    !(document.documentElement.dataset.theme !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  setTheme(dark ? "dark" : "light");
  toast(dark ? "Night mode" : "Day mode");
});
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  store.set("theme", t);
  syncThemeColor();
}
function syncThemeColor() {
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  document.querySelector('meta[name="theme-color"]').setAttribute("content", bg);
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncThemeColor);
syncThemeColor();
$("#pinyinBtn").addEventListener("click", () => {
  const on = document.body.classList.toggle("no-pinyin") === false;
  $("#pinyinBtn").setAttribute("aria-pressed", on);
  store.set("pinyin", on);
  toast(on ? "Pinyin on" : "Pinyin off");
});

function goBack() {
  if (state.inApp && history.length > 1) history.back();
  else location.hash = "#/";
}
function reshuffle() {
  currentSeed(true);
  state.scroll = {};
  store.set("pos", null);
  renderFeed(state.feedKey || "all", { force: true });
  toast("Fresh mix");
}
let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 1600);
}

/* ---------------- boot ---------------- */
async function boot() {
  if (store.get("pinyin", true) === false) {
    document.body.classList.add("no-pinyin");
    $("#pinyinBtn").setAttribute("aria-pressed", "false");
  }
  const topics = await fetch("data/topics.json", { cache: "no-cache" }).then((r) => r.json());
  const files = await Promise.all(topics.map((t) =>
    fetch(`data/${t.file}`, { cache: "no-cache" }).then((r) => r.json()).catch(() => [])));
  state.topics = topics;
  topics.forEach((t, i) => {
    state.topicById[t.id] = t;
    for (const th of files[i]) {
      th.topic = t.id;
      th.replies ||= [];
      state.threads.push(th);
      state.byId[th.id] = th;
    }
  });
  renderChips();
  // Reopening the app: go back to where you were.
  const lastRoute = store.get("route", "");
  const pos = store.get("pos", null);
  let reopenThread = null;
  if (!location.hash && lastRoute) {
    if (lastRoute.startsWith("#/t/")) {
      reopenThread = lastRoute;
      history.replaceState(null, "", pos && pos.key !== "all" ? `#/topic/${pos.key}` : "#/");
    } else history.replaceState(null, "", lastRoute);
  }
  lastHash = location.hash;
  route();
  if (!$("#feedView").hidden) restoreAnchor();
  store.set("route", location.hash);
  if (reopenThread) location.hash = reopenThread; // Back then returns to the feed, in place
}
boot().catch((err) => {
  console.error(err);
  $("#feedView").innerHTML = `<div class="empty"><strong>Couldn't load threads</strong>Check your connection and pull to refresh.</div>`;
});

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
