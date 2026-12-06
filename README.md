# Café rankings: P4 prototype (Team One Piece)

A mobile-first web app. Rank cafés Beli-style, with **three separate rankings per café**: Study, Social and Grab-and-go. Plain HTML/CSS/JS, no backend, no build step.

**What's real and what's sample:** café names, addresses and map locations are real Chicago cafés from Google Maps (Dec 2026). Friends, scores, busyness, floor plans, café facts and events are sample data, labelled "Sample" on screen.

## Files
| File | Job |
|------|-----|
| `index.html` | App shell: fonts, tab bar, empty slots that `app.js` fills |
| `vendor/leaflet/` | [Leaflet](https://leafletjs.com) 1.9.4 (BSD-2-Clause), kept in the repo so there's no CDN dependency. See "Map" below |
| `styles.css` | All styling. Design tokens (colors, fonts, type scale, spacing, sizes) live only in `:root` |
| `app.js` | All behavior: boot, ranking engine + localStorage, Leaflet map setup, screens (Lists, Saved, Explore, Events, café page, Me), rank flow, event handlers |
| `data.json` | 12 **real** Chicago cafés (name, area, address, location, Google place ID) + **sample** usage data: tags, noise, wait, friends' scores, busyness, floor plans, 10 events, demo presets (all labelled "Sample" on screen) |
| `tests/smoke_test.py` | Walks the core flow and every feature in a headless phone-sized browser (107 checks) |
| `tests/check_tokens.py` | Fails on hard-coded colors/sizes outside `:root`, console logs, or dead CSS |
| `DUCT_TAPE_AND_INVESTMENTS.md` | What's faked vs. where the effort went |
| `HCI_REVIEW.md` | Nielsen + project-findings review: 17 issues, severity, fix and test for each |
| `ACCESSIBILITY.md` | WCAG 2.1 AA pass: before/after table of every fix + contrast report |

## Features
- **Three rankings per café:** Study, Social and Grab-and-go. Ranking takes 5–6 taps: Beli-style "Which was better for studying?" comparisons, only against cafés in the same purpose list.
- **Scores unlock at 5 cafés** per list. Until then you see your order, how many more to go and why. The top score is capped at 9.5.
- **Auto-filing:** after 3 visits for the same purpose, the "what for" question is skipped (with a Change link). The Me screen has an "Always ask" switch.
- **Undo, move, remove:** the just-placed banner has Undo, and each café page has "Move or remove a ranking". Removals and un-saves offer Undo.
- **Friends' take:** friends' scores per purpose. When friends disagree, the range is the headline, with a dashed tag, never red.
- **Busy bar with advice:** a typical day, colored and iconed by why people are there, with advice for each hour ("Good focus energy, but seats and outlets go fast").
- **Floor plan + facts:** outlets, seats and noise ("At a glance"), with a deciding fact on each comparison card.
- **Map:** an interactive Leaflet + OpenStreetMap map of the real café locations on Explore (follows the search) and on each café page. Tap a pin to see the café; zoom and pan by touch, mouse or keyboard. No API key, account or billing.
- **Explore search** by café name or area.
- **Drink + would return:** optional, folded inside the banner. Saved on the visit and shown on Me.
- **Saved:** save cafés from Explore or a café page; they appear in a Saved tab on Lists.
- **Events:** sample pop-ups, music, meetups, workshops and study sessions, with filters, "Coming up" on Explore and "Events here" on café pages.
- **Accessible:** WCAG 2.1 AA pass, 44 px targets, keyboard and screen-reader paths, reduced motion. See `ACCESSIBILITY.md`.

## Design
- **Type:** Geist (400 / 500 / 600) for all text. Geist Mono (400 / 500, with even-width digits) for every number: scores, ranks, counts, times and percentages.
- **Color and hierarchy** come from the P2 mood board: matcha `#405952` (Study), lavender `#A882DD` fills / plum `#7E52C9` marks (Social), butter `#FFD393` fills / honey `#B07A12` marks (Grab-and-go), ink `#23271F` text, on white.
- **Tokens:** every color, font, size and spacing value lives in `:root` in `styles.css`. `tests/check_tokens.py` fails if one leaks out.

## Run locally
`app.js` loads `data.json`, so serve the folder (opening `index.html` by double-click won't work):
```bash
cd CaffeApp
python3 -m http.server 8000
# open http://localhost:8000 (or http://<your-laptop-ip>:8000 on your phone, same Wi-Fi)
```

## Map (Leaflet + OpenStreetMap)
The maps use **[Leaflet](https://leafletjs.com)** (free, open source) with **[OpenStreetMap](https://www.openstreetmap.org/copyright)** tiles. There's **no API key, no account and no billing**, so nothing needs setting up. Leaflet is vendored in `vendor/leaflet/`.

- **Explore** shows every café that matches the search. **Each café page** shows its own pin. Tapping a pin opens a popup with the café's name and area and an **Open café** link (or the address, on a café page).
- **No mapping service is called besides the tiles.** Café locations are stored in `data.json`, so there's no geocoding or search API.
- **If tiles can't load** (offline, blocked network), the map hides and says "The map did not load here…". The café list, the address and the **Open in Google Maps** link still work. That link is a plain web link: no API, no key, no cost.

**OpenStreetMap tile usage policy.** OSM's tile servers are run by volunteers on donated money. The app follows the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/):
- the attribution "© OpenStreetMap contributors" stays visible on every map, linking to the copyright page
- the standard `https://tile.openstreetmap.org/{z}/{x}/{y}.png` URL, with the browser's normal Referer
- no prefetching, no bulk or offline downloads, and no retina tile doubling
- each map is kept and reused when a screen redraws, instead of being rebuilt and re-downloading its tiles
- the smoke test answers tile requests itself, so running tests never loads OSM's servers

That's fine for a class prototype and demo. If CaffeApp ever got real traffic, the policy asks heavy users to move off the public servers: self-host tiles or use another tile host. Check that host's free-tier limits first, so there are no surprise charges.

## Deploy to GitHub Pages
1. This folder is already the `CaffeApp` repo. Commit and push to `main`:
   ```bash
   git add -A && git commit -m "Update prototype"
   git push origin main
   ```
2. On GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch → `main` / `(root)` → Save**.
3. After a minute it's live at `https://danielajjmzz.github.io/CaffeApp/`. "Add to Home Screen" on your phone makes it full-screen.

## Demo controls
- **Reset demo:** on **Me**, tap the avatar **5 times quickly** (or open `…/#demo`).
  - *Standard demo*: Study list at 4 cafés, so the next study ranking unlocks scores.
  - *Habit demo*: last 3 visits were grab-and-go, so the "why did you go?" question is skipped.
  - *Brand-new user*: everything empty.
- Rankings are saved in the phone's `localStorage` under the key `cafeRank.v2` until you reset. Saves from before the real-café update (`cafeRank.v1`) are ignored.

## Tests
```bash
pip install playwright && python -m playwright install chromium
python3 -m http.server 8000 &
python3 tests/check_tokens.py
python3 tests/smoke_test.py http://localhost:8000/
```
Expected: `0 problems` from the token check and **107/107** smoke checks. The smoke test serves the map tiles itself (a 1×1 image) and checks pins, popups, attribution, 44 px zoom buttons, map reuse, and the fallback when tiles fail. It never loads OpenStreetMap's servers.
