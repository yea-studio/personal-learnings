# Snippets

A thread-style reader for bite-sized learning, made for iPhone Safari (add it to the Home Screen and it opens full-screen like an app).

Eight "accounts" post short threads. Tap a post to open the thread, where each reply adds a bit more detail.

| Account | Topic |
|---|---|
| Ave Historia | European history, Romans to now |
| Silk & Monsoon | Asian history: India, SE Asia, China, Japan |
| 唐风宋韵 | Chinese poems, with pinyin |
| 成语一日 | 成语, with pinyin |
| 史记小札 | Chinese history, in Chinese |
| 外滩旧事 Bund Tales | Shanghai |
| Mind the Past | London |
| Sigma Snacks | Statistics and probability |

## How it works

- Plain static site with no build step: `index.html`, `styles.css`, `app.js`.
- All content is in `data/`: one JSON file per topic, listed in `data/topics.json`.
- **The mix:** each topic is shuffled, then topics are interleaved by weighted random choice, never twice in a row. The order stays the same all day and changes the next day, or when you tap shuffle.
- Bookmarks, pinyin on/off and day/night mode are saved on the phone (localStorage). Night mode follows the phone's setting until you tap the moon/sun button.
- **Read threads disappear:** a thread counts as read once you scroll past it or open it, and it won't show in the feed again. When a topic runs out you can bring them back.
- **Countries game** (globe button): tap where each country is, 10 per round, by region. Closer taps score more; countries you miss come back more often. The map (Natural Earth, via the `world-atlas` package) and d3 load from jsDelivr the first time, then are cached. Country names and regions are in `data/countries.json`.
- **Scroll memory:** the app remembers which post was at the top of the screen (and the thread you had open). Reopening it takes you back there, as long as the mix hasn't changed (same day, no shuffle).

## Run locally

```bash
python3 -m http.server 8123
```

Then open http://localhost:8123.

## Adding content

Add an object to the right `data/*.json` file:

```json
{
  "id": "eu-unique-id",
  "era": "1666",
  "text": "Short post, 2–4 lines.\n\nBlank line = new paragraph.",
  "replies": ["First reply…", "Second reply…"]
}
```

Use `"poem": { title, titlePy, author, authorPy, dynasty, lines: [[zh, pinyin], …] }` or `"idiom": { zh, py, en }` instead of (or alongside) `text`.

Markup you can use inside text and replies:

- `**bold**`
- `*italic*`
- `==highlight==`
- `{汉字|hàn zì}` shows pinyin above the characters

Then check it:

```bash
node scripts/validate.mjs
```

This checks for unique ids and that every pinyin string has one syllable per character.

If you change `styles.css` or `app.js`, bump the `?v=` number on their links in `index.html` so phones pick up the new version.
