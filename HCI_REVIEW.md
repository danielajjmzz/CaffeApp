# HCI review: Nielsen's 10 heuristics + project findings (Dec 4, 2026)

> Note (Dec 5): café names in this record (Fern & Fig, Moss & Mortar…) are the invented cafés used before the switch to 12 real Chicago cafés. The findings and fixes still apply.

This review covers the core flow of the P4 prototype. Every issue below is now **fixed**. Each fix has an automated check in `tests/smoke_test.py`, tagged with the issue's ID (53/53 checks pass).

**Severity:** 4 = blocks the task · 3 = major · 2 = minor · 1 = cosmetic.
**Findings** (from our P1–P3 research):
- (F1) Ranking costs seconds, not a review.
- (F2) The question always names the purpose.
- (F3) Don't ask one-way users the purpose every time.
- (F4) Hidden scores must not feel broken.
- (F5) Friends' disagreement is info, not an error.
- (F6) Never show data the app doesn't have.

## Already passing before the review
- **F2:** every question names the purpose: "Which was better for studying / for hanging out / for grab-and-go?", "How was it for studying?", the other café's label ("Your #2 for studying") and the result.
- **Comparisons:** only against cafés in the same purpose list and the same feeling group.
- **F3:** the purpose question is skipped after 3 same-purpose visits, with a visible "Change".
- **F4:** the lock banner shows 5 progress dots and "Rank N more…".
- **F5:** disagreement is a dashed "Friends split" tag. No red.

## Issues and fixes

| ID | Sev | Breaks | Screen | Issue (before) | Fix (after) | Check |
|---|---|---|---|---|---|---|
| A | 3 | F1 · H7 Flexibility & efficiency | Rank flow | A full visit took **6–8 taps**: Rank → café → purpose → feeling → 1–3 comparisons → **Done**. | No result screen. Ranking returns straight to the list, with a **"just placed" banner** ("Fern & Fig is #1 for studying · Scores unlocked") and the café's row highlighted. The picker puts cafés you've been to first. **A typical visit is now 5–6 taps** (the test measured 5 with 1 comparison). A one-way user saves one more tap. | `[A]` |
| B | 3 | H3 User control & freedom · F3 | Lists, Café profile | No undo. You couldn't remove a café or move it to another list once saved, so a wrong auto-filed purpose was permanent. | **Undo** on the banner. On the café profile, **"Move or remove a ranking…"** opens a menu: *Move to Social / Grab-and-go* (re-ranks it there with the same quick comparisons) or *Remove from Study*. Removing shows a toast with **Undo**. Moves and removals don't count as visits. | `[B]` ×5 |
| C | 3 | F6 · H2 Match with the real world | Café profile: busy bar | "**Typical Friday**" (today's real weekday) and "**(now)**" made one made-up curve look live and day-specific. | "A typical day. The real app would build this from check-ins." + **Sample data** label. No weekday, no "now". The default hour is the busiest one. | `[C]` |
| D | 3 | F6 | Café profile: floor plan | "Layout set by the café owner, **updated Nov 12**" credited a fake layout to a real owner. | "**Sample layout.** In the real app, the café owner keeps this up to date…" + **Sample layout** label. The made-up dates are deleted from `data.json`. | `[D]` |
| E | 3 | F6 | Café profile, Explore, Me | Nothing on screen said the data was demo data. Friends' names with scores, and tags stated as fact, read as real. | A calm **"Sample data / Sample friends / Sample layout"** label (info icon, no border) on Friends' Take, tags ("What friends noted"), busy bar, floor plan, Explore and the Friends card on Me. | `[E]` |
| F | 3 | F6 | Café profile, picker | "**0.4 mi**" and "**Open until 9pm**" with no location or hours source. | Removed from the screens **and from `data.json`**. Cafés show only their neighborhood. | `[F]` ×2 |
| G | 2 | H2 · H4 (hi-fi wireframe) | Compare | "**Skip**" was unclear: skip this café, or the whole ranking? | Purpose-specific wording from our hi-fi: **"Haven't studied there" / "Haven't hung out there" / "Haven't grabbed one there"**. | `[G]` |
| H | 2 | F4 · H4 Consistency | Café profile: score cards | When locked, the big number was a **rank ("#1")** in the score's place, and it said "no score yet" without how many to go. | Locked card leads with "**2 more to unlock**", with "#1 of 3" underneath. | `[H]` |
| I | 2 | F4 · H10 Help | Lists banner | It said how many to go but not **why**. | Added: "**Scores need 5 cafés to compare against, so they mean something.**" | `[I]` |
| J | 2 | H2 · F4 | Lists rows | A **padlock** reads as private or paid, not "coming soon". | Dashed empty circle (no padlock). Screen readers hear "score after 5 cafés". | `[J]` |
| K | 2 | F5 | Friends' Take, Explore | When friends split, the big number was the **average (6.0)**, which hides the disagreement. | When split, the **range is the headline ("4.2–7.9")**, with "Friends split · avg 6.0" and "**Maya loves it (7.9) · Jordan doesn't (4.2)**". Explore shows the range too. Still no red. | `[K]` ×2 |
| L | 2 | H4 Consistency | Explore | "**Hang out**" on Explore vs. "**Social**" everywhere else. | "Social" everywhere. Explore's label is now "Show me the best for…". | `[L]` |
| M | 2 | H6 Recognition · H9 Error recovery | Picker | Seed order, no recent cafés, and a dead-end "No cafés match." | Grouped **"You've been"** (most recently ranked first) then **"New to you"** (A–Z). A no-match search says "*No café called "…". This demo has 12 cafés. In the real app you could add a new one here.*" with **Clear search**. | `[M]` ×2 |
| N | 2 | H1 Visibility · H3 Control · F3 | Rank flow, Me | Auto-filing switched on and off **silently**, and you couldn't turn it off. | The banner says when it switches on ("…so next time we'll skip the 'what for' question") or off ("Back to asking what each visit was for"). The Me screen has an **"Always ask what a visit was for"** switch (a real `role="switch"`). | `[N]` ×3 |
| O | 1 | F6 · H2 | Lists | The moment scores unlocked, your #1 always showed **10.0**, which reads like a perfect review. | The top score is capped at **9.5** ("your favorite so far"). | `[O]` |
| P | 1 | H8 Minimal design | Café profile | The profile was long: every friend's name and score repeated under every purpose. | Only split purposes show who's high and low. Everyone's scores are under "**See each friend's score**" (a native `<details>` disclosure). | `[P]` |
| Q | 1 | H10 Help | Lists (first use) | The core idea was only in the footer line. | A one-time tip: "**One café, three rankings.** Rank a café for studying, hanging out or a quick stop. Each list keeps its own order." **Got it** hides it for good (the demo presets bring it back). | `[Q]` ×2 |

## Re-checks after the fixes
- **Smoke test:** 53/53 checks pass. It covers the original core flow plus every fix above.
- **`tests/check_tokens.py`:** 0 problems. All new styles use the `:root` tokens, and there's no dead CSS.
- **Accessibility re-audit** of the new parts (the banner, the move/remove menu, the switch, the friends disclosure, the toast Undo):
  - axe-core (WCAG 2.1 AA): 0 violations on 12 screens/states.
  - 0 tap targets under 44 px. The banner's Undo link was 42 px wide; link buttons now have a 44 px minimum width.
  - Keyboard: focus never escapes the sheet, and every focus stop shows a ring.
  - Placing a café is announced in one sentence.
- **Contrast of the new parts:**
  - "Sample data" label: olive text 6.16:1, Moss icon 4.30:1.
  - Switch: Moss outline 4.30:1; when on, matcha track 7.58:1.
  - Banner: white on matcha 7.58:1, ink on lavender 5.00:1, ink on butter 10.85:1.
  - Toast Undo: white on ink 15.2:1.
