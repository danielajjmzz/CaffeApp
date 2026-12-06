# Duct tape & investments: P4 "Build It" (Team One Piece)

A running log of (a) everything faked or hard-coded in the prototype and (b) where the real build effort went. File references point into this repo.

---

## (a) Duct tape: what's faked or hard-coded

| # | What | Where | How it's faked | What the real version needs |
|---|------|-------|----------------|-----------------------------|
| 1 | **Cafés** | `data.json` → `cafes` | **Real since Dec 5:** names, addresses, lat/lng and Google place IDs of 12 real Chicago cafés, taken from Google Maps (Dec 2026). What's still invented: each café's `tags` (labelled Sample) and its `layout`. No distances or opening hours: the prototype has no real source for them. | Places API (or owner sign-up) to keep names and addresses current. |
| 2 | **Café photos** | `thumb()` in `app.js` | Sage tiles with the café's initials (the hi-fi wireframes also used "Photo" placeholders). | Photos uploaded by owners or users. |
| 3 | **Friends** | `data.json` → `friends` | Four fake friends (Maya, Jordan, Priya, Leo). No accounts, no adding or removing friends. | Accounts, a friend graph and invites. |
| 4 | **Friends' rankings** | `data.json` → `friendScores` | Each friend's 0–10 score per café per purpose is typed in directly. | Compute each friend's scores from their own ranked lists with the same logic as yours (`Store.scored` in `app.js`). |
| 5 | **Busyness** | `data.json` → `busyness` | 15 hourly values per café (level + % study/social/grab). They were generated once from four hand-made daily curves (study / social / grab / mixed) with a small seeded wobble, then frozen into the JSON. On screen it's labelled "A typical day" + "Sample data", with no weekday or "now". | Aggregate real check-ins / rankings by hour and purpose, per day of the week. |
| 6 | **Floor plans** | `data.json` → `floorPlans` | Three hard-coded layouts (long, square, kiosk) shared across cafés, labelled "Sample layout" on screen. (The made-up "owner updated Nov 12" dates were deleted in the HCI review.) | An owner-side editor to place tables, outlets and restroom, stored per café. |
| 7 | **Database** | `app.js` §2 Store → `load()` / `save()` | `localStorage` (key `cafeRank.v1`). Data lives on one phone/browser only. Falls back to memory if storage is blocked. | Backend + sync. |
| 8 | **Login** | none | No login. The user is hard-coded as "Daniela J." on the Me screen. | Auth. |
| 9 | **Maps / location** | `mountMap()` in `app.js`, `vendor/leaflet/` | Real café locations on a grayscale **Leaflet + OpenStreetMap** map (Explore: every café matching the search; café page: one pin). Free: no key, account or billing. Tiles come from OSM's volunteer servers under their usage policy, which is fine for a demo but not for heavy traffic. If tiles fail: fallback text + address + **Open in Google Maps** (a plain link, no API). No GPS, no "near me", no distances. | Self-hosted tiles (or a tile host with known free limits) if usage grows; location permission + distance sorting. |
| 10 | **Starting state** | `data.json` → `presets` | The app opens with pre-ranked lists so the demo starts mid-use (Study list at 4/5 to show the score unlock). | A real user starts empty (the *Brand-new user* preset shows this). |
| 11 | **Hidden demo menu** | `openDemoMenu()` in `app.js` | Tap the avatar on **Me** 5× (or open `…/#demo`) → reset to *Standard demo*, *Habit demo* or *Brand-new user*. Used for re-recording the walkthrough. | Removed in a real app. |
| 12 | **Feed tab** | `index.html` tab bar | Left out (the hi-fi has Feed). Not part of the graded core flow. | Friends' activity feed. |
| 13 | **Explore** | `renderExplore()` in `app.js` | A purpose toggle, a search by café name or area (kept in memory, not the URL), an optional map of the matching cafés, and a list sorted by friends' sample average (split cafés show their range). No filters (outlets, Wi-Fi, noise) yet. | Filters, sorting by distance. |
| 14 | **Not built from mood board / hi-fi** | — | Drink log, want-to-visit list, private notes/tags, café events, "if you liked this…" recommendations, Save button. | Future iterations. |
| 15 | **Skip edge case** | `pickPivot()` in `app.js` | If you skip every café you could be compared with, the new café goes to the top of its "liked / fine / didn't like" group instead of asking more. | Possibly a "rank later" queue. |
| 16 | **Fonts** | `index.html` | Loaded from Google Fonts at runtime. Offline, the app falls back to Georgia / system sans. | Self-host the font files. |
| 17 | **Data loading** | `app.js` §1 Boot | All demo data is one static `data.json` fetched at start. The app must be served over http (GitHub Pages or `python3 -m http.server`); double-clicking `index.html` no longer works. | API calls per screen. |
| 18 | **Tests** | `tests/` | The smoke test drives the real UI in a headless browser but depends on the seeded demo data (e.g. "Study starts with 4 cafés"). 107 checks after the Dec 5 round. Map tiles are served by the test itself. | Test fixtures kept separate from demo data. |
| 19 | **"Sample data" labels** | `sampleTag()` in `app.js` | Every screen that shows `data.json` content says so (Sample data / friends / layout). | Remove once the data is real. |
| 20 | **Add a café** | picker, no-match state | Not built: the empty search says "In the real app you could add a new one here." | An add-café form. |
| 21 | **Café facts** | `data.json` → `noise`, `wait`; `planCounts()` | Noise level and typical wait are made up per café (Sample). Outlets and seats are counted from the sample floor plan by `planCounts()`, so the facts strip, comparison cards and plan legend always agree. | Owner-entered facts or check-in reports. |
| 22 | **Events** | `data.json` → `events` | 10 made-up events at the real cafés (pop-ups, music, meetups, workshops, study sessions), labelled "Sample events". Dates are `inDays` from today, so the demo never runs out of upcoming events. | Owner-posted events. |

---

## (b) Investments: where the real effort went

### 1. The ranking engine is real, not scripted (`app.js` §2 Store)
- **Comparisons stay inside one purpose list.** `startSession()` only pulls cafés from the list you're ranking for, so your study ranking never mixes with social. This is the core idea from P1–P2 ("the same café is a different place depending on why you're there").
- **Binary search** (`answer()` / `pickPivot()`). Each answer halves the possible range, so a list of 4 needs about 2 taps and a list of 12 about 3–4. That matches the "about 3 taps" goal from our earlier feedback. The progress label shows "1 of ~2" from `estimate = ceil(log2(n+1))`.
- **"I liked it / It was fine / I didn't like it" first, Beli-style.** Your answer puts the café in a group, and you're only compared within that group. Liked cafés always outrank fine ones, and fine always outrank disliked. This also cuts down taps.
- **Too close to call** puts the café right after the one you were comparing it with. **Skip** sets that café aside and picks the next-closest one in range.
- **Re-ranking**: ranking a café that's already in the list replaces its old position instead of duplicating it.
- **Scores** (`scored()`): each group has a score band (liked 7.0–10, fine 4.0–6.9, didn't like 1.0–3.9). Cafés are spaced evenly by rank inside their band, so scores always agree with your order.

### 2. Scores stay hidden until a list has 5 cafés (requirement 5)
- `UNLOCK_AT = 5`. Under 5, the list shows rank order only, a lock icon where the score would be, and a dashed banner with 5 progress dots: "Rank **1 more** study café to unlock scores."
- The rank result screen shows "Rank N more to see scores". When the 5th café is added it says **"Scores unlocked for Study"**, and scores appear right away on the list.
- Why: with only 1–4 cafés, a "10.0" means nothing. This came out of our earlier discussion of Beli's cold-start problem.

### 3. Habit detection (requirement 6)
- **Visits are records** (Dec 5): `{ id, cafeId, purpose, at, drink, wouldReturn }`, oldest first. Saves from before that stored only the purpose string; those upgrade automatically on load.
- `habitPurpose()`: if your last 3 visits were all for one purpose, the "What was this visit for?" question is replaced by a colored note: **"Adding to Grab-and-go. Your last 3 visits were all grab-and-go, so we skipped the question." [Change]**.
- **Change** brings the three-option picker back with your usual purpose pre-selected. You can also change purpose mid-comparison with the purpose pill at the top of the compare screen.
- Ranking a café for a second purpose doesn't count as a new visit (`commit(s, countsAsVisit=false)`), so it can't create a false habit.

### 4. The optional second purpose (requirement 4)
- After the result, a dashed "Also use it for something else? *Optional*" card offers only the purposes you haven't ranked yet on this visit. **Done** and **See my list** are always one tap away, so it's never required.

### 5. Friends' Take (second priority, requirement 7)
- One row per purpose: a bar in that purpose's mark color, the friends' average, and avatars with each friend's own score.
- **Disagreement**: when friends' scores are 3+ points apart, the row shows a **dashed** "Friends split · 4.2–7.9" tag and a dashed range box over the bar. No red anywhere. Example: Moss & Mortar for social (Jordan 4.2 vs. Maya 7.9).

### 6. Busy bar (requirement 8)
- 15 bars (7am–9pm). Height shows how busy it is, and color shows the **main reason people are there at that hour** (matcha / plum / honey, the small-mark colors). The current hour has a dot. Tap any bar for a breakdown ("12pm · Packed, mostly studying. 45% studying · 20% hanging out · 35% grab-and-go").
- Every bar is a real `<button>` with a spoken label, so the chart works with a screen reader.

### 7. Floor plan (requirement 9)
- A hand-drawn SVG plan of tables, chairs, sofas, counter seats, the order counter, windows and the entry. All the furniture is thin Moss outlines. **Outlets (bolt) and the restroom (WC) are the only solid ink shapes**, so they stand out without using a fourth strong color. The legend counts outlets and the card estimates seats.
- An owner note: "Layout set by the café owner, updated Nov 12. Owners can move tables and outlets when they rearrange."

### 8. Design system faithfulness
- All tokens are in `:root` in `styles.css`, from the mood board: **Geist** (400/500/600) for all text and **Geist Mono** (400/500, even-width digits) for every number (switched from Fraunces / DM Sans in the Dec 5 build round); matcha `#405952`; lavender `#A882DD` fills with plum `#7E52C9` marks; butter `#FFD393` fills with honey `#B07A12` marks; white, ink `#23271F`, Pebble `#8C9C7D`, Moss `#6F7F61` (icons, dashed outlines, floor plan), plus the hi-fi's sage `#BCCCAB` borders, mist `#D9E2D2` fills and olive `#5E644F` secondary text.
- Only the three purpose colors are strong. No red, no blue.
- Contrast: honey and Moss are used only for marks and icons, never small text (they're under 4.5:1 on white). Text uses ink or olive.
- Touch targets are at least 44px. Purpose tabs use real `role="tab"` and `aria-selected`; toggles use `aria-pressed`.

### 9. Code cleanup (Dec 4)
- **Four clear files**, each starting with a comment that says its job: `index.html` (shell + tab bar), `styles.css` (all styling), `app.js` (all behavior, in 7 labeled sections: boot, store/ranking engine, helpers, router + screens, profile extras, rank flow, events) and `data.json` (all demo data, opening with `"_about": "DEMO DATA…"` and a note before each block).
- **Design values only in `:root`**: every color, font, font size, spacing step, radius, line width and component size is a named variable (`--study`, `--social-mark`, `--on-grab`, `--color-text-muted`, `--space-md`, `--tap`…). No hex, rgb or px values appear anywhere else in the CSS, JS or HTML. Values that change with the data (bar heights, progress, the friends-split range) are passed as variables (`style="--level:62%"`). The floor plan's colors and line widths moved from SVG attributes to `.plan-*` classes.
- **One type scale**: `--fs-h1` 28 (one per screen), `--fs-h2` 20, `--fs-h3` 16, `--fs-body` 15, `--fs-small` 13, `--fs-label` 12, plus `--fs-display` 52 for the single big number (your rank on the result screen, and the café monogram). Before the cleanup there were 21 different font sizes (8–54px).
- **Dead code removed**: the busyness generator (its output is now frozen data), unused fields (`vibe`, `seed`), the `ProfileExtras` / `window.App` plumbing between files, an unused autofocus hook, unused styles (`.sr-only`, `.chip.fill-*`) and duplicate wording. There were no console logs.
- **Checks**: `tests/check_tokens.py` fails on any hex/px/font name outside `:root`, inline font sizes, console calls, unused CSS classes or classes with no style. `tests/smoke_test.py` walks the core flow in a phone-sized headless browser (30 checks at the time; 53 after the HCI review, all passing).

### 10. Accessibility pass, WCAG 2.1 AA (Dec 4)
33 fixes, each with a before/after measurement, are in **`ACCESSIBILITY.md`**. Highlights:
- **Contrast:**
  - Tappable outlines moved from sage (1.70:1) to Moss (4.30:1).
  - The selected Grab-and-go tab gets a honey border (3.72:1).
  - Bar tracks are lighter so honey bars reach 3.29:1.
  - Dimmed bars and the faded tab count are now full strength.
  - The focus ring is ink drawn outside the element (15.2:1), or white inside green fills.
- **No color-only meaning:** check icon on selected tabs/toggles; purpose icons (book / people / cup) under each busy bar, in legends and on the "already in" markers.
- **Keyboard:**
  - The background is inert while the rank sheet or demo menu is open.
  - Focus moves to each new step's heading and returns to the opener on close.
  - Arrow keys work on the Lists tabs, and the Rank tab is a real button.
- **Screen readers:**
  - One polite live region announces "Fern & Fig placed number 1 for studying, out of 5. Scores unlocked for Study." Before, it re-read the whole screen.
  - The busy bar has an hour-by-hour text summary, and the floor plan has a description of where outlets and the restroom are.
  - Friends' Take rows and locked scores now have real hidden text.
- **Targets:** 44 × 44 Earlier/Later hour buttons; the purpose pill and search field are full height.
- **Motion:** `prefers-reduced-motion` turns off every animation and smooth scroll.
- Limits: the bars themselves stay narrow (with the 44 px buttons as the equivalent), there was no real VoiceOver/TalkBack session, and the type is in px, so the phone's text-size setting doesn't scale it.

### 10b. Smarter comparisons and busy advice (Dec 5)
- **Deciding fact on each comparison card**, chosen by purpose: Study "4 outlets · quiet", Social "About 22 seats · lively", Grab-and-go "About 4 min wait". It helps the head-to-head without adding a tap.
- **Busy advice:** the selected hour is banded quiet / steady / busy and turned into advice for the main crowd ("Good focus energy, but seats and outlets go fast"). The screen-reader hour list includes it too.
- **One source of truth for counts:** `planCounts(layout)` is used by the plan, the facts strip and the comparison cards.

### 10c. Drink + would return (Dec 5)
- After a real visit (not a move or the optional second purpose), the banner offers a **folded** "Add your drink (optional)" section. It has a text field (60 characters), quick picks and a **Would return?** Yes / Maybe / No choice. Ranking still takes 5–6 taps, because none of this is required.
- It saves onto the visit record as you type or tap. Banner **Undo** restores the snapshot, which removes the visit along with its drink. Me → Recent visits shows it ("Starbucks · Iced oat latte · would return").

### 10d. Saved cafés (Dec 5)
- **Save / Saved** on each café page (beside Rank this visit) and on every Explore row. The save button sits *beside* the row, because a button can't go inside a button. It's a real toggle (`aria-pressed`) with a bookmark icon that fills in when saved.
- A 4th **Saved** tab on Lists (`#lists-saved`), newest first. Arrow keys now cycle over 4 tabs. The selected Saved tab gets a dark outline and a check, not a fill, so only the purpose colors are strong.
- Un-saving from the Saved view shows a toast with **Undo**. Every save or un-save is announced.

### 10e. Café events (Dec 5)
- An **Events** screen (`#events`, filters as `#events-music` etc.) with filter chips. Each event shows its date and time, title, kind (icon + label, never color alone), the café (a link to its page) and a short blurb. Explore stays the active tab there.
- **Coming up** on Explore shows the next 3 events plus a link to all of them. Each café page has an **Events here** card ("Nothing announced here yet." when empty). All of it is labelled Sample.

### 10f. Maps switched to Leaflet + OpenStreetMap (Dec 5)
- **Why:** no API key, no Google Cloud account and no billing risk. Leaflet 1.9.4 is vendored and checked against its published integrity hashes. Tiles come from OpenStreetMap.
- **Tile usage policy:**
  - Attribution is always visible.
  - Standard tile URL, no prefetching or bulk downloads, no retina doubling.
  - **Maps are reused across re-renders:** saving a café or stepping through busy hours redraws the page but requests 0 new tiles (19 → 19 in the test).
  - Tests never hit OSM's servers.
- **Look:** grayscale tiles (like the old saturation −100 style), ink pins with a white edge, 44 px zoom buttons, popups in the app's fonts and borders. The map stays under the tab bar and the rank sheet.
- **Pin tap:** now opens a popup with the café's name, area and an **Open café** link, instead of jumping straight to the café, so you can see which café a pin is before leaving the map.

### 11. HCI review fixes (Dec 4)
17 issues from a review against Nielsen's heuristics and our findings, all fixed. The table is in **`HCI_REVIEW.md`**. Highlights:
- **Fewer taps (F1):** no result screen. Ranking ends on the list with a "just placed" banner (Undo, scores-unlocked note, optional second purpose). A typical visit went from 6–8 taps to 5–6.
- **Control (H3):** Undo after ranking. "Move or remove a ranking" on the café profile, with Undo.
- **Honesty (F6):** "Sample data" labels everywhere demo data shows. Distance, hours and owner dates removed. The busy bar is "a typical day" with no weekday or "now".
- **Hidden scores (F4):**
  - The banner explains why ("Scores need 5 cafés to compare against").
  - The padlock is replaced by an empty dashed circle.
  - Locked profile cards lead with "2 more to unlock".
  - The top score is capped at 9.5.
- **Disagreement (F5):** when friends split, the range is the headline, with who loves it and who doesn't.
- **One-way users (F3):** the banner tells you when auto-filing switches on or off, and the Me screen has an "Always ask" switch.
- **Smaller fixes:**
  - Purpose-specific skip ("Haven't studied there").
  - "Social" everywhere.
  - Picker shows "You've been" / "New to you", plus a no-match message with Clear search.
  - Friends' scores fold away.
  - A one-time "One café, three rankings" tip.

### 12. Demo-ability
- Three reset presets (see duct tape #11), so each video take starts from a known state. The Standard preset is set up so **one ranking unlocks scores** on camera, and the Habit preset shows requirement 6 on the first ranking.
- Mobile-first, max width 440px, safe-area insets for iPhone, no build step.

---

## Suggested walkthrough script (≈2 min, Standard demo)
1. **Lists** → the Study tab shows 4 cafés, hidden scores, "Rank 1 more…" and why.
2. **Rank** → *Good Ambler* (under "New to you") → **Study** → **I liked it** → 1–2 "Which was better for studying?" taps. Point out the deciding fact on each card ("4 outlets · quiet").
3. You land back on the list: "**Good Ambler is #1 for studying · Scores unlocked for Study**". Scores appear. Open **Add your drink (optional)** → *Matcha latte* → Would return? **Yes**.
4. In the banner tap **Social** (optional) → **It was fine** → **Too close to call** → you land on the Social list.
5. **Explore** → tap a pin on the map, then search "lincoln" → **Paper Tiger Cafe**. Show the map, the real address and Open in Google Maps, Events here, Friends' take (*Friends split* on Social), a busy hour with its advice, At a glance and the floor plan. Tap **Save**.
6. **Lists → Saved** shows it. Then Explore → **Coming up** → *See all events* → filter **Live music**.
7. **Me** → recent visits show the drink. Tap the avatar 5× → **Habit demo** → **Rank** → any café: the purpose question is skipped ("Adding to Grab-and-go… Change").
