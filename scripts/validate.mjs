// Checks every data file: unique ids, required fields, and that pinyin
// syllables line up one-to-one with Chinese characters.
// Run: node scripts/validate.mjs
import { readFileSync } from "node:fs";
const dir = new URL("../data/", import.meta.url);
const topics = JSON.parse(readFileSync(new URL("topics.json", dir)));
const HAN = /\p{Script=Han}/gu;
const ids = new Set();
let errors = 0, total = 0, replies = 0;
const err = (id, msg) => { errors++; console.log(`✗ ${id}: ${msg}`); };
const check = (id, zh, py, where) => {
  const n = (zh.match(HAN) || []).length, m = py.trim().split(/\s+/).length;
  if (n !== m) err(id, `${where} "${zh}" has ${n} characters but ${m} pinyin syllables (${py})`);
};
const inline = (id, s, where) => {
  for (const [, zh, py] of s.matchAll(/\{([^|{}]+)\|([^{}]+)\}/g)) check(id, zh, py, where);
};
for (const t of topics) {
  const threads = JSON.parse(readFileSync(new URL(t.file, dir)));
  for (const th of threads) {
    total++;
    if (ids.has(th.id)) err(th.id, "duplicate id"); ids.add(th.id);
    if (!th.text && !th.poem && !th.idiom) err(th.id, "no text, poem or idiom");
    if (!Array.isArray(th.replies) || !th.replies.length) err(th.id, "no replies");
    if (th.poem) {
      const p = th.poem;
      check(th.id, p.title, p.titlePy, "title"); check(th.id, p.author, p.authorPy, "author");
      p.lines.forEach(([zh, py], i) => check(th.id, zh, py, `line ${i + 1}`));
    }
    if (th.idiom) check(th.id, th.idiom.zh, th.idiom.py, "idiom");
    if (th.text) inline(th.id, th.text, "text");
    (th.replies || []).forEach((r, i) => { replies++; inline(th.id, r, `reply ${i + 1}`); });
  }
  console.log(`${t.id}: ${threads.length} threads`);
}
console.log(`\n${total} threads, ${replies} replies, ${errors} problem(s)`);
process.exit(errors ? 1 : 0);
