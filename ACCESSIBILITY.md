# Accessibility pass: WCAG 2.1 AA (Dec 4, 2026)

> Note (Dec 5): café names in this record (Fern & Fig, Moss & Mortar…) are the invented cafés used before the switch to 12 real Chicago cafés. The findings and fixes still apply.

**Scope:** every screen and state of the P4 prototype (Lists, rank flow, café profile, Explore, Me and the demo menu) at phone size (390 × 844).
**Rules:** text 4.5:1. Bars, icons, outlines and focus rings 3:1. Mood-board rule: lavender and butter only as large fills behind ink text; plum, honey and Moss for small marks.
**Constraint:** no change to functionality or the mood-board look. Only failures were fixed.

## How it was measured
- **Contrast:** WCAG relative-luminance formula, run on every color pair the app draws. Where an element used opacity, the blended color was measured.
- **axe-core 4.10** (WCAG 2.0/2.1 A + AA rules) on 9 screens/states. It reported 0 violations both before and after. axe can't judge most of the items below (colored fills, focus handling, live announcements), so those were checked separately:
- **A Playwright audit** that:
  - measures every tappable element's size
  - presses Tab through each screen and records where focus goes and whether a ring is visible
  - checks whether focus can escape an open sheet
  - records what the live region announces
  - turns on `prefers-reduced-motion`
- **Screenshots** before and after, to confirm the look is unchanged apart from the fixes listed here.

---

## Before / after: every fix

| # | WCAG | Where | Before (failed) | After (fixed) | How |
|---|------|-------|-----------------|---------------|-----|
| 1 | 1.4.11 Non-text contrast | Search field outline (rank flow) | Sage `#BCCCAB` on white = **1.70:1**. You couldn't see where to type. | Moss `#6F7F61` = **4.30:1** | New role token `--color-control-border: var(--moss)` |
| 2 | 1.4.11 | Outlines of tappable controls: unselected purpose tabs, ghost buttons (Too close to call, Skip, Done, Cancel), icon buttons, feel buttons, compare cards, purpose pill, "Rank for…" chips, demo presets | Sage **1.70:1** | Moss **4.30:1** | Same token. Decorative containers (cards, list frames, tags) keep sage, since they aren't controls. |
| 3 | 1.4.11 + 1.4.1 Use of color | Selected **Grab-and-go** tab | Butter fill vs white **1.40:1**, pebble border **2.93:1**. Selection shown by color only. | Honey border **3.72:1** + **check-mark icon** | `border-color: var(--grab-mark)` + `ICON.check` |
| 4 | 1.4.1 | Selected tab/toggle state (all purposes: Lists tabs, Explore "I'm going to…", rank-flow purpose picker) | Fill color only. Lavender fill vs white just **3.04:1**. | Check-mark icon on the selected option, in every purpose color | `purposeTabs()` and `flowVisit()` |
| 5 | 1.4.3 Contrast (text) | Social tab's "3 cafés" count | Ink at 85% opacity on lavender = **3.99:1** | Full ink on lavender = **5.00:1** | Removed `opacity: .85` |
| 6 | 1.4.3 | Search placeholder "Search cafés" | Browser default gray `#A9A9A9` = **2.35:1** | Olive `#5E644F` = **6.16:1** | `::placeholder { color: var(--color-text-muted) }` |
| 7 | 1.4.11 | Unselected busy bars (honey) | Honey at 82% opacity = **2.85:1** | Full honey **3.72:1** | Removed `opacity: .82`. Selection is still shown by the dark outline and the text box. |
| 8 | 1.4.11 | Bars on mist tracks: Friends' Take grab-and-go bar, rank progress bar | Honey on mist `#D9E2D2` = **2.79:1** | Honey on mist-light `#EEF2EA` = **3.29:1** (plum 4.70, matcha 6.69) | New token `--color-track: var(--mist-light)` |
| 9 | 1.4.1 Use of color | Busy bar: why people are there each hour | Bar color only (matcha / plum / honey) | **Purpose icon under every bar** (book = study, two people = social, cup = grab-and-go), icons in the legend, and the reason written in the hour detail | `ICON.purpose()` |
| 10 | 1.4.1 | Rank flow "Where did you go?": which lists a café is already in | Colored dots only, hidden from screen readers | Purpose icons + screen-reader text ", already in Study and Social" | `flowPick()` |
| 11 | 1.4.1 | Compare screen purpose pill | Colored dot + text | Purpose icon + text | `flowCompare()` |
| 12 | 2.4.7 Focus visible | Search field | `outline: none`: **no focus indicator at all** | 3px ink ring around the whole field | `.search:focus-within` |
| 13 | 2.4.7 / 1.4.11 | Focus ring on matcha-filled things (selected Study tab, Study score card, "Change" link inside the green habit banner) | Matcha ring on matcha fill = **1.00:1** (invisible) | Ink ring drawn outside the element (**15.2:1** on white). White ring inside green fills (**7.58:1**). | `--color-focus: var(--ink)`, `--focus-offset`, `--color-focus-on-dark` |
| 14 | 2.4.7 | Focus on list rows | Ring drawn outside each row was cut off by the rounded list frame | Ring drawn inside the row | `.rows .row:focus-visible` negative offset |
| 15 | 2.1.1 Keyboard / 4.1.2 | Tab bar **Rank** | `<a href="#">` acting as a button | Real `<button type="button">` | `index.html` |
| 16 | 2.4.3 Focus order / 2.1.2 | Rank sheet and demo menu | Tab moved **behind the open sheet** into the list rows, tabs and tab bar (11 background controls reachable) | Background made `inert` while a sheet or menu is open. 0 background controls reachable. | `setBackgroundInert()` |
| 17 | 2.4.3 | Opening / moving through the rank flow | Focus stayed on the "Rank a visit" button behind the sheet. After each step focus was lost (`document.body`). | Focus moves to the new step's heading ("Where did you go?", "Which was better for studying?"…), and to the next question after each comparison | `renderFlow()` + `focusHeading()` |
| 18 | 2.4.3 | Closing the sheet / menu | Focus lost | Returns to the button that opened it (or the screen title after "See my list") | `closeFlow()`, `closeDemoMenu()` |
| 19 | 2.4.3 | Moving to a new screen (open a café, switch screens) | Focus lost on every re-render | Focus goes to the new screen's h1. Re-drawing the same screen keeps focus on the same control. | `render()` + `refocus()` |
| 20 | 2.1.1 / 4.1.2 | Lists tabs | Each tab was its own Tab stop. Arrow keys did nothing. Tab panel had no label. | One Tab stop for the tab list. ← → Home End move between tabs. Panel `aria-labelledby` the selected tab. `aria-selected` kept. | WAI-ARIA tabs pattern |
| 21 | 1.3.1 Info & relationships | Explore "I'm going to…", rank-flow purpose and "How was it?" choices | Loose buttons with a nearby label | `role="group"` named by its label; `aria-pressed` kept | |
| 22 | 4.1.3 Status messages | Café placed / scores unlocked | The whole screen was one live region, so after placing a café a screen reader re-read **the entire Lists screen**. The result itself wasn't announced. | Dedicated polite live region announces exactly: *"Fern & Fig placed number 1 for studying, out of 5. Scores unlocked for Study."* | `#announcer` + `announce()` |
| 23 | 4.1.3 | Busy bar hour change | Not announced | The new hour's summary is announced ("8pm · Packed, mostly hanging out…") | `busyAnnouncement()` |
| 24 | 2.5.5 Target size (44×44) | Busy bars | 15 buttons, each **17 × 78 px**, and the only way to change hours | Bars stay as a tap shortcut but are taken out of the keyboard and reader path. New **Earlier / Later hour** buttons (**44 × 44**) do the same thing for everyone. | Equivalent-control exception, plus the full-size buttons |
| 25 | 2.5.5 | Compare screen purpose pill ("Study ⌄") | **98 × 36 px** | **103 × 44 px** | `height: var(--tap)` |
| 26 | 2.5.5 | Search field tap area | Input itself **300 × 22 px** inside a 48px box | Input fills the box: **300 × 46 px** | `align-self: stretch` |
| 27 | 1.1.1 Text alternatives | Busy bar | 15 tiny buttons each with a long label, no overall summary | Visual bars hidden from readers. A text summary replaces them: *"Busiest at 12pm, mostly studying. Hour by hour: 7am: A few people, mostly grab-and-go (20% studying, 5% hanging out, 75% grab-and-go)…"* | `[data-busy-summary]` |
| 28 | 1.1.1 | Floor plan | Name only ("…22 seats, 4 outlets, one restroom") | Name + description of where things are: *"Entry at the front. Outlets (4): back left, back center, middle left, front center. Restroom: front right. Order counter: middle right. Windows: back center. About 22 seats."* | `aria-describedby` → `planText` |
| 29 | 1.1.1 / 4.1.2 | Friends' Take rows | `aria-label` on a plain `<div>` (ignored by screen readers) | Real screen-reader text: *"Social: friends average 6.0 out of 10, friends disagree."* | `.sr-only` |
| 30 | 1.1.1 | Locked / unlocked score in list rows | `aria-label` on a `<span>` (ignored); a row read as just "Little Lark, Bronzeville, Liked" | Row reads "…Liked, score locked" or "…score 9.0" | `.sr-only` |
| 31 | 2.5.3 Label in name | Purpose pill; avatar | Spoken "Purpose: Study. Change" / "Profile photo" didn't match visible "Study" / "DJ" | "Study, change purpose" / "DJ, your profile picture" | |
| 32 | 2.4.2 Page titled | Every screen | One fixed title | "My lists · Café rankings", "Moss & Mortar · Café rankings"… | `TITLES` in `render()` |
| 33 | 2.3.3 / user setting | All animation | Screen fade, sheet slide, row flash and smooth scroll ran regardless of settings | With `prefers-reduced-motion: reduce`: animation `none / 0s`, instant scroll | `@media (prefers-reduced-motion)` + `reducedMotion()` |

### Checked and already passing (no change)
- **One h1 per screen:** Lists, Explore, Café profile, Me, and each rank step (pick, visit, compare, result). The demo menu is a dialog titled by an h2.
- **Landmarks:** `<main>`, `<nav aria-label="Main">`, and the sheet/menu as `role="dialog" aria-modal="true"`.
- **`aria-current="page"`** on the active tab-bar item. **`aria-selected`** on the Lists tabs.
- **All actions are real `<button>`s.** After fix #15 there are none left as links. The dimmed backdrop behind the demo menu also closes it on tap, but Cancel and Esc do the same for keyboard users.
- **Comparison buttons:** the two café cards are **169 × 221 px**. Too close to call / Skip are **171 × 50 px**.
- **Other targets ≥ 44 px:** tab bar, list rows (72 px tall), feel buttons (58 px), "Change" link, all icon buttons.
- **Icons:** decorative SVGs are `aria-hidden`. Icon-only buttons have labels (Back, Close, Earlier hour, Later hour).

## Contrast report: every color the app draws

**Text (needs 4.5:1)**

| Pair | Ratio | Result |
|---|---|---|
| Ink `#23271F` on white | 15.20 | ✅ |
| Olive `#5E644F` (muted text) on white | 6.16 | ✅ |
| Olive on mist-light (busy detail box) | 5.43 | ✅ |
| Olive on mist (café monograms, "Order" on the floor plan) | 4.62 | ✅ |
| White on matcha `#405952` (Study fills) | 7.58 | ✅ |
| Ink on lavender `#A882DD` (Social fills) | 5.00 | ✅ |
| Ink on butter `#FFD393` (Grab fills) | 10.85 | ✅ |
| Ink on 88% white over matcha ("Scores unlocked" badge) | 12.68 | ✅ |
| Placeholder: olive on white | 6.16 | ✅ (was 2.35 ❌, fix #6) |
| Social tab count: ink on lavender | 5.00 | ✅ (was 3.99 ❌, fix #5) |

**Small marks, outlines, focus (needs 3:1)**

| Pair | Ratio | Result |
|---|---|---|
| Matcha mark on white | 7.58 | ✅ |
| Plum `#7E52C9` on white | 5.33 | ✅ |
| Honey `#B07A12` on white | 3.72 | ✅ |
| Moss `#6F7F61` on white (icons, dashed outlines, floor plan, control outlines) | 4.30 | ✅ |
| Moss on mist (lock icon while a row flashes) | 3.23 | ✅ |
| Honey / plum / matcha on mist-light track | 3.29 / 4.70 / 6.69 | ✅ (honey was 2.79 ❌ on mist, fix #8) |
| Lavender fill vs white (selected Social tab) | 3.04 | ✅ (plus check icon) |
| Focus ring: ink on white / white on matcha | 15.20 / 7.58 | ✅ (was 1.00 ❌, fix #13) |
| Outlets and restroom: ink on white | 15.20 | ✅ |

**Colors that fail and how the app avoids them**

| Color | As | Ratio | Status |
|---|---|---|---|
| Honey as text on white | text | 3.72 | ❌, so **never used for text**. Marks only. |
| Moss as text on white | text | 4.30 | ❌, so **never used for text**. Icons/outlines only. |
| Sage `#BCCCAB` on white | outline | 1.70 | ❌, so now **only on decorative containers**, never on controls (fixes #1–2) |
| Pebble `#8C9C7D` on white | outline | 2.93 | ❌, so **no longer used as an outline** (fix #3) |
| Butter fill vs white | shape | 1.40 | ❌ as a shape, so **only used as a large fill behind ink text** (10.85:1). The selected Grab tab gets a honey border + check (fix #3). Priya's butter avatar is decorative; her initials are 10.85:1. |
| Lavender fill vs white | shape | 3.04 | Passes, barely, so it also gets the check icon |

## Test results after the pass
- `tests/smoke_test.py`: **30 / 30 checks pass** (53 / 53 after the HCI review below). It walks the whole core flow: rank → compare (same purpose list only) → café lands in the right list → scores unlock at 5 → one-way auto-filing after 3 visits. One test line changed: it now reads only the visible score number, because each score also carries hidden screen-reader text.
- `tests/check_tokens.py`: **0 problems.** All new colors and sizes are tokens in `:root`.
- axe-core (WCAG 2.1 A/AA) on 9 screens/states: **0 violations** (before and after).
- Playwright audit after the fixes:
  - **Targets:** 0 targets under 44 px on the keyboard/reader path.
  - **Focus:** 0 focus stops without a visible ring, and 0 background controls reachable while a sheet is open.
  - **Announcements:** placing a café announces exactly one sentence.
  - **Motion:** animations off with reduced motion.

## Known limits (honest notes for the write-up)
- **Busy bars:** the bars themselves are still narrow tap targets for pointer users. They're kept as a shortcut, and the 44 px Earlier/Later buttons are the full-size equivalent.
- **Testing:** done with automated checks and keyboard runs in Chromium. No real screen-reader session (VoiceOver/TalkBack) and no testing with disabled users. That's the next step before calling it accessible.
- **Zoom:** text sizes are in px, so browser zoom works but the phone's "larger text" setting won't scale them. Moving the type scale to `rem` is a follow-up.

---

## Follow-up: after the HCI review fixes (same day)
New UI was added: the just-placed banner, the move/remove menu, the "Always ask" switch, the friends disclosure, the toast Undo and "Sample data" labels. It was re-audited the same way:
- **axe-core (WCAG 2.1 AA):** 0 violations on 12 screens/states.
- **Targets:** 0 under 44 px. One new issue was found and fixed: the banner's **Undo** link was 42 px wide, so all link buttons now have a 44 px minimum width.
- **Focus and announcements:** 0 focus stops without a visible ring, and 0 background controls reachable while a sheet or menu is open. Placing a café still announces one sentence, now including the auto-filing note when it switches on or off.
- **New contrast pairs, all passing:**
  - "Sample data" label: olive 6.16:1, Moss icon 4.30:1.
  - Switch: Moss outline 4.30:1, matcha track 7.58:1.
  - Banner text: 7.58 / 5.00 / 10.85:1.
  - Toast Undo: 15.2:1.
- **Semantics:** the switch is a real `role="switch"` with `aria-checked`. The disclosure is a native `<details>`. The banner is a labelled region whose heading gets focus after ranking.

---

## Follow-up: Dec 5 build round
- **Fonts:** Geist / Geist Mono. Sizes, weights and colors are unchanged, so no contrast ratios changed. `--weight-bold` now maps to 600, the heaviest weight loaded.
- **Maps:** each map is a labelled `role="region"` ("Map of 12 cafés. Use the list below to open a café." / "Map showing Paper Tiger Cafe"). Pins are a pointer shortcut only; the café list and the "Open in Google Maps" link are the keyboard and screen-reader path. The map's keyboard shortcuts are turned off so they don't trap Tab.
  - **Pins:** ink `#23271F` circles with a white edge, on a grayscale map, so they aren't shown by hue. Ink on white is 15.2:1; on the map's light grays it's over 10:1.
- **When the map fails:** it hides and plain text explains why; there's never an empty box.
- **"Open in Google Maps":** a real link with a 44 px target. Screen readers also hear "(opens in a new tab)".
- **New color pairs:**
  - Facts strip labels: olive on mist-light, 5.43:1.
  - Comparison-card fact line: ink on white, 15.2:1.
- **New screens and parts:**
  - Saved tab: a 4th tab in the same WAI-ARIA tab pattern, with arrow keys over all 4. Its selected state is a 2 px ink outline + check, 15.2:1.
  - Save buttons: real toggles with `aria-pressed` and named "Save <café>". They sit beside each row, not inside it.
  - Explore search: labelled, keeps focus and caret, and makes one announcement after typing pauses.
  - Drink section: a native `<details>`. The field has a visible label, and the quick picks and Would return? are `aria-pressed` toggles.
  - Events: kind = icon + text. The café name is a link. Filter chips are toggles.
- **Re-audit after Phase 9:**
  - axe-core: 0 violations on 17 screens/states.
  - Targets: two were under 44 px and are fixed. The "All" chip was 42 px and a short café link ("Froth") was 38 px wide, so chips and event café links now have a 44 px minimum width.
  - Focus: 0 focus stops without a visible ring, and 0 background controls reachable while a sheet is open.

---

## Follow-up: maps switched to Leaflet + OpenStreetMap (Dec 5)
- **Map regions:** each map is still a labelled `role="region"`. Leaflet makes the map container focusable, so keyboard users can **Tab to the map, pan with the arrow keys and zoom with + / −**. It shows the app's 3 px focus ring.
- **Scrolling:** scroll-wheel zoom is off, so scrolling the page never gets stuck inside the map.
- **Controls:** zoom buttons are restyled to **44 × 44** with the Moss outline (4.30:1). The popup close button is 44 × 44. The popup's **Open café** link has a 44 px target.
- **Attribution:** ink on 88 % white, 12.68:1 or better. It's an inline credit line, so its two links are text-height (about 15 px). They're inline links, which WCAG 2.5.8 exempts, and making them 44 px would cover the map.
- **Pins:** ink circles with a white edge on grayscale tiles, so they aren't shown by hue. They're about 21 px across, smaller than 44 px; like before, pins are a **pointer shortcut**, and the café list is the keyboard and screen-reader path.
- **Reduced motion:** Leaflet's zoom and fade animations are turned off, and the global reduced-motion rule sets any remaining transitions to 0 s.
- **axe-core** on the live Explore map and the café map with its popup open: 0 violations.
