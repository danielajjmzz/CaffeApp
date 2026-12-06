# Café rankings: P4 prototype (Team One Piece)

A mobile-first web app. Rank cafés Beli-style, with **three separate rankings per café**: Study, Social and Grab-and-go. Plain HTML/CSS/JS, no backend, no build step.

**What's real and what's sample:** café names, addresses and map locations are real Chicago cafés from Google Maps (Dec 2026). Other people (friends and everyone you can search for) are **demo accounts**, and their scores, photos, busyness, floor plans, café facts and events are sample data, labelled "Sample" or "Demo account" on screen. **Your own data is real and saved on this device:** rankings, visits, saved cafés, your friends list and requests, journal notes and photos.

**No backend:** there are no accounts or server. Everything you do is kept in this browser's `localStorage`, so it stays on one device and is cleared by Reset demo.

## Files
| File | Job |
|------|-----|
| `index.html` | App shell: fonts, bottom nav (Explore / My spots / Me), the floating + Rank pill, empty slots that `app.js` fills |
| `vendor/leaflet/` | [Leaflet](https://leafletjs.com) 1.9.4 (BSD-2-Clause), kept in the repo so there's no CDN dependency. See "Map" below |
| `styles.css` | All styling. Design tokens (colors, fonts, type scale, spacing, sizes) live only in `:root` |
| `app.js` | All behavior: boot, ranking engine + localStorage, Leaflet map setup, screens (Explore, My spots + Saved, Events, café page, Me + Game mode, Friends, profiles), rank flow, photos, journal, event handlers |
| `data.json` | 12 **real** Chicago cafés (name, area, address, location, Google place ID) + **sample** data: 7 demo accounts (`users`), their scores, their drink photos (`friendPhotos`), tags, noise, wait, busyness, floor plans, 10 events, demo presets |
| `assets/sample-drinks/` | 13 illustrations (drinks, a croissant, café interiors, a storefront) used as friends' sample photos. Replace a file (same name) to use a real photo |
| `tests/smoke_test.py` | Walks the core flow and every feature in a headless phone-sized browser (167 checks) |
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
- **Map:** an interactive Leaflet + OpenStreetMap map of the real café locations on Explore (follows the search) and on each café page. On Explore, tap a dot to open the café; zoom and pan by touch, mouse or keyboard. No API key, account or billing.
- **Explore search** by café name or area.
- **Drink + would return:** optional, folded inside the banner. Saved on the visit and shown on Me.
- **Saved:** save cafés with the bookmark on any Explore row or café page; they appear in a Saved tab on My spots.
- **Events:** sample pop-ups, music, meetups, workshops and study sessions, with filters, "Coming up" on Explore and "Events here" on café pages.
- **Friends:** search by username (`@` optional), send, cancel, accept and decline requests, a friends list, and a profile for each person. Only your friends' scores count in Explore averages and café pages, so adding or removing a friend changes them. Removing a friend asks first.
- **Your journal & photos:** one timeline per café, grouped by visit day, newest first, with filters (All / Notes / Drinks / Atmosphere). Add several photos at once from a café page, right after ranking a visit, or from the Drink diary. Each photo must be labelled **Drink & food** (Coffee, Matcha, Tea, Pastry, Food, Other drink) or **Café atmosphere** (Interior, Seating, Workspace, Decor, Exterior), with optional extra labels. Photos are shrunk to a 640 px JPEG and kept on this device; tap one to view it, step through the rest, edit its details or delete it (asks first).
- **Drink diary sync:** drink photos appear in the Game mode Drink diary on their visit date, with the café and drink label. Atmosphere photos never do. Diary and café page read the same photo store, so nothing is stored twice; adding the same picture again for the same day is skipped.
- **Friends' experiences:** friends' public photos of drinks, food and the space (filter, expand, step through), friends' public notes with their premade labels (counted, tap one to filter), their ranking for the café and visit dates, and Friends' rankings. Friends who ranked it without a photo get a line of text, and a photo that fails to load shows its caption.
- **Journal entries:** several per café, each with an optional visit date, premade labels ("Great for studying", "Lots of outlets"…), and photos from that visit attached. Write, edit and delete (delete asks first; its photos stay). Your latest notes are listed on Me.
- **Privacy:** every note and photo is **Private** (only you) or **Public** (your friends). New ones start private. Change one from its card or the photo viewer, or tap **Select** to change many at once. Me → "See your profile as friends see it" shows exactly what's public. All screens go through one privacy check in `app.js` (`Visible`), and the sample data includes private items from demo friends that tests confirm never appear. **There is no server**, so this can't be enforced on a backend here; a real backend must apply the same rule in its API.
- **Re-rank:** a café page's "Change" menu can re-rank a café, move it to another list or remove it. Re-ranking doesn't log a new visit, and the banner says where it was ("was #3").
- **Game mode (optional, off by default):** a switch on Me. See "Game mode" below.
- **Moving between screens:** Back and Forward (the browser's or the in-app arrow) return you to where you were on the previous screen; a new screen starts at the top. Leaving a screen closes anything open on top of it (the rank sheet, menus, the photo viewer, the upload sheet). Opened from a shared link, the Back arrow goes up a level. Unknown links land on Explore.
- **Accessible:** WCAG 2.1 AA pass, 44 px targets, keyboard and screen-reader paths, reduced motion. See `ACCESSIBILITY.md`.

## Screens
- **Explore (home):** search, All / Study / Social / Grab-and-go chips, grayscale map with black dots, **Study spots** (top 3 by friends' Study score, with outlets · seats · noise), **Gatherings & events** (next 3, with a date column) and **All cafés** (friends' scores, each row with a Save bookmark).
- **My spots:** Study / Social / Grab-and-go tabs plus Saved. Each list is grouped Liked / Fine / Not for me, with rank, a small "usually quiet at 3 pm" busy line (sample) and the score once 5 cafés are ranked.
- **Rank flow** (from the + Rank pill or a café page): "Which café?" → what for (skipped by habit) → how was it → head-to-head comparisons → back on the list with the just-placed banner and Undo.
- **Café profile:** name and address with **Rank a visit** and **Save** right under it, then three parts (with "On this page" links):
  1. **Your experience:** your rankings (with Change), your journal & photos.
  2. **Friends' experiences:** friends' photos, friends' notes and labels, friends' rankings.
  3. **Café details & discovery:** at a glance (address, sample hours and price, phone and website via Google Maps, amenities), upcoming events (past ones folded away and marked Ended), the map, how busy and why (a light Full / Half / Empty bar chart from 7 AM to 9 PM with arrows, a one-line description per hour and a three-colour legend: people studying, friends catching up, quick pickups; sample data, not live), and where to sit (a seating guide plus the floor plan).
  Ranking from the café page comes back to it.
- **Friends** (from Me or Explore): username search, requests, your friends, and demo accounts to try.
- **Profile:** a person's bio, your relationship with Add / Accept / Cancel / Remove, and, once you're friends, their top spots next to yours, their photos and recent activity.
- **Events:** all sample events with filters.
- **Me:** my stats, the three lists, friends and requests, your latest journal notes, recent visits, settings (Game mode, Always ask, Advanced → reset demo) and, when on, Game mode.

## Design
- **Look:** a warm off-white page `#FAFAF8`; white for inputs, chips, day cells and tiles; ink `#23271F` text; muted text `#61645C` (5.8:1); 1px hairlines `#E7E7E3`. Rows are hairline-divided, at least 72 px. No cards, no shadows, no big color fills.
- **Purpose colors are only small marks** (dots, 2 px underlines, thin bars, rings): Study `#405952`, Social `#7E52C9`, Grab-and-go `#B07A12`.
- **Type:** Geist (400 / 500 / 600) for text: ~40 px semibold page titles with a muted one-line description, ~22 px section titles with a muted subtitle and a text link on the right, small uppercase muted labels ("MY STATS"). Geist Mono with even-width digits for every number: scores, ranks, counts, dates and times.
- **Components:** 12 px corners on inputs, chips, buttons and the map; 10 px on day cells and tiles; 44 px tap targets. Chips are white with a dot + label (selected = 1.5 px ink border). Primary buttons are solid ink; secondary buttons are white with a 1.5 px ink outline. Line icons (1.5 px stroke), always with a label. The active nav item is ink with a 2 px ink line on top.
- **Sections:** every section starts with a hairline divider, a 22 px title and a muted subtitle (with its Sample tag), so it's clear where a new section begins. Lists inside a section are hairline-divided, and the last line is left open for the next divider.
- **States:** one rule each, used everywhere. Hover (pointer only): rows turn white, outlines go ink, primary buttons darken slightly. Selected: 1.5 px ink border (chips, day cells) or a 2 px underline (tabs, nav). Disabled: hairline border and muted text. Errors: ink text with an alert icon and a 1.5 px border on the field, never color alone.
- **Tokens:** every color, font, size and spacing value lives in `:root` in `styles.css`. `tests/check_tokens.py` fails if one leaks out.

## Game mode
An optional layer on **Me** (off by default): a **drink diary** calendar (a dot per café visit, your drink photo fills the day; photos are shrunk to 640 px JPEG and kept on this device under `cafeRank.photos.v1`), a **Café Passport** (a stamp for every café you rank), **badges**, **score-unlock rings**, **drink collections** (Matcha Tour, Latte Loop, Cold Brew Circuit) and a **weekly rhythm** (weeks start Monday; the current week never breaks the run). No leaderboards and no guilt wording. Everything is worked out from your rankings and visits, so turning it off hides it but keeps your progress.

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
- **Reset demo:** on **Me**, open **Advanced → Reset demo…** (or open `…/#demo`). Resetting also clears your photos, notes and friend changes.
  - *Standard demo*: Study list at 4 cafés, so the next study ranking unlocks scores.
  - *Habit demo*: last 3 visits were grab-and-go, so the "why did you go?" question is skipped.
  - *Brand-new user*: everything empty, no friends yet (so Explore shows "No friends yet").
  - Every preset has a pending request from **@nia.brews** to try Accept / Decline. To test adding a friend, search **sam.sips**: that demo account accepts after about a second. **@theo.tea** leaves your request pending so you can cancel it.
  - The standard and habit presets include dated visits with drinks across November and December 2026, so the diary and collections have something to show.
- Rankings are saved in the phone's `localStorage` under the key `cafeRank.v2` until you reset. Saves from before the real-café update (`cafeRank.v1`) are ignored.

## Tests
```bash
pip install playwright && python -m playwright install chromium
python3 -m http.server 8000 &
python3 tests/check_tokens.py
python3 tests/smoke_test.py http://localhost:8000/
```
Expected: `0 problems` from the token check and **167/167** smoke checks. The smoke test serves the map tiles itself (a 1×1 image) and checks pins, popups, attribution, 44 px zoom buttons, map reuse, and the fallback when tiles fail. It never loads OpenStreetMap's servers.
