"""
tests/smoke_test.py: walks the core flow in a real (headless) phone-sized
browser and checks every step, using the app's own buttons. Also checks
each fix from the HCI review (IDs A–Q in HCI_REVIEW.md).

Run (from the project folder):
    pip install playwright && python -m playwright install chromium
    python3 -m http.server 8000 &          # serve the app
    python3 tests/smoke_test.py http://localhost:8000/
"""
import base64
import re
import sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8000/'
STORAGE_KEY = 'cafeRank.v2'   # must match app.js
RED_PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==')   # a second, different picture
TILE_PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=')   # 1×1 gray PNG
results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))


def list_names(pg, purpose):
    pg.goto(URL + '#lists-' + purpose)
    pg.wait_for_selector('#list-panel')
    return [n.inner_text() for n in pg.query_selector_all('#list-panel .row-name')]


def visible_scores(pg):
    # the number only (each score also carries hidden screen-reader text)
    return [s.evaluate("e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim()")
            for s in pg.query_selector_all('#list-panel .row-score .score-line .num')]


class Taps:
    """Counts the user's taps during a ranking."""
    def __init__(self, pg): self.pg, self.n = pg, 0
    def __call__(self, sel): self.pg.click(sel); self.n += 1


def rank(pg, cafe_id, purpose=None, feel='liked', answers=('new',)):
    """Rank one visit from My spots, starting with the floating + Rank pill. Returns (cafés compared with, taps)."""
    pg.goto(URL + '#lists-study')
    tap = Taps(pg)
    tap('.rank-fab')
    tap(f'[data-act=pick-cafe][data-id={cafe_id}]')
    if purpose:
        tap(f'[data-act=pick-purpose][data-p={purpose}]')
    tap(f'[data-act=pick-feel][data-f={feel}]')
    shown, i = [], 0
    while pg.query_selector('.vcard:not(.mine)'):
        shown.append(pg.inner_text('.vcard:not(.mine) .vcard-name'))
        tap(f'[data-act=answer][data-a={answers[min(i, len(answers) - 1)]}]')
        i += 1
    pg.wait_for_selector('.sheet', state='detached')   # old banner may still sit behind the sheet
    pg.wait_for_selector('.placed')
    return shown, tap.n


with sync_playwright() as p:
    browser = p.chromium.launch()
    pg = browser.new_page(viewport={'width': 390, 'height': 844})
    # Answer OpenStreetMap tile requests locally: tests must not load OSM's
    # volunteer-run tile servers (tile usage policy), and must not need network.
    pg.route('https://tile.openstreetmap.org/**', lambda r: r.fulfill(status=200, content_type='image/png', body=TILE_PNG))
    requests = []
    pg.on('request', lambda r: requests.append(r.url))
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))

    # ---------- 0. Clean start through the hidden demo menu ----------
    pg.goto(URL + '#me')
    pg.wait_for_selector('.settings')
    pg.click('.settings .disclosure summary')
    pg.click('[data-act=open-demo]')
    check('Demo menu opens from Me → Advanced', pg.query_selector('.modal'))
    pg.click('[data-act=reset][data-k=standard]')

    # [P3] a save under the old v1 key (invented cafés) is ignored
    pg.evaluate("() => localStorage.setItem('cafeRank.v1', JSON.stringify({ v: 1, lists: { study: [{ cafeId: 'moss', feel: 'liked' }], social: [], grab: [] }, visits: [] }))")
    pg.reload(); pg.wait_for_selector('#list-panel')
    check('[P3] Old v1 saves are ignored (app uses cafeRank.v2)', 'Paper Tiger Cafe' in pg.inner_text('#list-panel') and 'moss' not in pg.content())

    # ---------- 1. Lists: Study starts at 4, scores hidden with why + how many ----------
    pg.wait_for_selector('#list-panel')
    check('[Q] First-run tip explains one café, three rankings', 'One café, three rankings' in pg.inner_text('.tip'))
    pg.click('[data-act=dismiss-tip]')
    check('[Q] Tip stays dismissed after reload', (pg.reload(), pg.wait_for_selector('#list-panel'), not pg.query_selector('.tip'))[2])
    study = list_names(pg, 'study')
    check('Study list starts with 4 cafés', len(study) == 4, ', '.join(study))
    check('Scores hidden under 5', len(pg.query_selector_all('#list-panel .row')) == 4 and not pg.query_selector('#list-panel .row-score'))
    check('[J] No padlock icon on hidden scores', not pg.query_selector('.lock svg.icon'))
    lock = pg.inner_text('.lock')
    check('Banner says how many to go (1 more)', '1 more' in lock)
    check('[I] Banner says why (5 cafés to compare against)', 'Scores need 5 cafés to compare against' in lock)

    # ---------- 2. Rank a visit: picker ----------
    pg.click('.rank-fab')
    groups = [h.inner_text() for h in pg.query_selector_all('.sheet h2.group-label')]
    check("[M] Picker groups cafés: \"You've been\" then \"New to you\"", groups == ["You've been", 'New to you'], str(groups))
    check('[F] No distance or opening hours in the picker', not re.search(r'\d mi\b|Open until', pg.inner_text('.sheet')))
    pg.fill('#cafe-q', 'zzz')
    check('[M] No-match search explains and offers a way out', 'This demo has 12 cafés' in pg.inner_text('.sheet') and pg.query_selector('[data-act=clear-search]'))
    pg.click('[data-act=clear-search]')
    pg.click('[data-act=pick-cafe][data-id=good-ambler]')
    check('Purpose picker shown when there is no habit', len(pg.query_selector_all('[data-act=pick-purpose]')) == 3)
    pg.click('[data-act=pick-purpose][data-p=study]')
    pg.click('[data-act=pick-feel][data-f=liked]')

    # ---------- 3. Compare: names the purpose, same list only ----------
    check('Compare question names the purpose', pg.inner_text('.question') == 'Which was better for studying?')
    facts = [f.inner_text() for f in pg.query_selector_all('.vcard-fact')]
    check('[P4] Study comparison cards show outlets + noise', len(facts) == 2 and all(re.fullmatch(r'\d+ outlets · (quiet|some chatter|lively)', f) for f in facts), str(facts))
    check("[G] Skip says what it means: \"Haven't studied there\"", pg.inner_text('[data-act=answer][data-a=skip]') == "Haven't studied there")
    shown = []
    while pg.query_selector('.vcard:not(.mine)'):
        shown.append(pg.inner_text('.vcard:not(.mine) .vcard-name'))
        pg.click('[data-act=answer][data-a=new]')
    check('Only compared with cafés already in Study', all(n in study for n in shown), ', '.join(shown))
    check('Took 3 comparisons or fewer', 1 <= len(shown) <= 3, f'{len(shown)} comparisons')

    # ---------- 4. Back on the list with the just-placed banner (no Done tap) ----------
    pg.wait_for_selector('.placed')
    banner = pg.inner_text('.placed')
    check('[A] Ranking ends on the list automatically (no result screen)', not pg.query_selector('.sheet') and pg.query_selector('#list-panel'))
    check('Banner: Good Ambler is #1 for studying', 'Good Ambler is #1 for studying' in banner)
    check('Banner: scores unlocked at the 5th café', 'Scores unlocked for Study' in banner)
    study = list_names(pg, 'study')
    check('Good Ambler is #1 in the Study list', study[:1] == ['Good Ambler'], ', '.join(study))
    scores = visible_scores(pg)
    check('Study now shows 5 numeric scores', len(scores) == 5 and all(re.fullmatch(r'\d+\.\d', s) for s in scores), ', '.join(scores))
    check('[O] Top score is capped at 9.5 (not a perfect 10)', max(float(s) for s in scores) <= 9.5, ', '.join(scores))
    check('Lock banner gone', not pg.query_selector('.lock'))

    # ---------- 5. Undo, then the optional second purpose ----------
    pg.goto(URL + '#lists-study')
    shown, taps = rank(pg, 'starbucks', 'study', 'fine', answers=('old',))
    check('[A] A full visit takes 6 taps or fewer', taps <= 6, f'{taps} taps incl. {len(shown)} comparisons')
    # [P7] optional drink + would return, saved on the visit; Undo removes it
    check('[P7] Drink section is offered but folded away (no extra required tap)', pg.query_selector('.drink-details') and not pg.eval_on_selector('.drink-details', 'd => d.open'))
    pg.click('.drink-details summary')
    pg.click('[data-act=drink-chip][data-k="Matcha latte"]')
    pg.click('[data-act=would-return][data-k=yes]')
    last = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).visits.slice(-1)[0]", STORAGE_KEY)
    check('[P7] Drink chip + Would return save onto the visit', last['cafeId'] == 'starbucks' and last['drink'] == 'Matcha latte' and last['wouldReturn'] == 'yes', str(last))
    check('[P7] Section stays open and shows the choices as pressed', pg.eval_on_selector('.drink-details', 'd => d.open')
          and pg.get_attribute('[data-act=drink-chip][data-k="Matcha latte"]', 'aria-pressed') == 'true')
    pg.fill('#drink-q', 'Iced oat latte')
    last = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).visits.slice(-1)[0]", STORAGE_KEY)
    check('[P7] Typing a drink saves it as you type', last['drink'] == 'Iced oat latte', str(last.get('drink')))
    pg.goto(URL + '#me'); pg.wait_for_selector('.stats')
    check('[P7] Me → Recent visits shows the drink', 'Starbucks · Iced oat latte · would return' in pg.inner_text('#view'))
    pg.goto(URL + '#lists-study'); pg.wait_for_selector('.placed')
    n_before = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).visits.length", STORAGE_KEY)
    pg.click('[data-act=undo-placed]')
    gone = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).visits.every(v => v.drink !== 'Iced oat latte')", STORAGE_KEY)
    check('[P7] Undo removes the visit and its drink', gone and pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).visits.length", STORAGE_KEY) == n_before - 1)
    check('[B] Undo on the banner takes the café back out', 'Starbucks' not in list_names(pg, 'study'))
    pg.goto(URL + '#lists-study')
    rank(pg, 'marshalls-landing', 'study', 'liked', answers=('skip', 'tie'))
    study = list_names(pg, 'study')
    check('Skip + Too close to call still files the café', "Marshall's Landing" in study and len(study) == 6, ', '.join(study))
    pg.click('[data-act=also][data-p=social]')
    pg.click('[data-act=pick-feel][data-f=fine]')
    sfacts = [f.inner_text() for f in pg.query_selector_all('.vcard-fact')]
    check('[P4] Social comparison cards show seats + noise', sfacts and all(re.fullmatch(r'About \d+ seats · (quiet|some chatter|lively)', f) for f in sfacts), str(sfacts))
    while pg.query_selector('[data-act=answer][data-a=tie]'):
        pg.click('[data-act=answer][data-a=tie]')
    pg.wait_for_selector('.placed.social')
    check('Optional second purpose ranked from the banner', 'for hanging out' in pg.inner_text('.placed'))
    check('[P7] No drink section for the optional second purpose (not a new visit)', not pg.query_selector('.drink-details'))
    check('…and Willow is now also in Social', "Marshall's Landing" in list_names(pg, 'social'))

    # ---------- 6. One-way auto-filing after 3 visits ----------
    # visits so far: grab, social, study, study (Fern), study (Willow) → habit = study
    pg.goto(URL + '#lists-study')
    pg.click('.rank-fab')
    pg.click('[data-act=pick-cafe][data-id=starbucks]')
    habit = pg.query_selector('.habit')
    check('After 3 study visits, the purpose question is skipped', habit and 'Adding to Study' in habit.inner_text())
    check('No purpose picker while auto-filing', not pg.query_selector('[data-act=pick-purpose]'))
    pg.click('[data-act=show-picker]')
    check('"Change" brings the picker back with Study selected', pg.get_attribute('[data-act=pick-purpose][data-p=study]', 'aria-pressed') == 'true')
    pg.keyboard.press('Escape')
    shown, _ = rank(pg, 'starbucks', None, 'fine', answers=('old',))
    check('Auto-filed visit only compares within Study', all(n in study for n in shown), ', '.join(shown))
    check('Starbucks filed straight into Study', 'Starbucks' in list_names(pg, 'study'))
    check('…and not into Social', 'Starbucks' not in list_names(pg, 'social'))

    # [N] habit is visible + can be switched off
    pg.goto(URL + '#me')
    pg.click('[data-act=toggle-ask]')
    check('[N] "Always ask" switch turns on', pg.get_attribute('[data-act=toggle-ask]', 'aria-checked') == 'true')
    pg.goto(URL + '#lists-study')
    pg.click('.rank-fab')
    pg.click('[data-act=pick-cafe][data-id=metric]')
    check('[N] With "Always ask" on, the purpose question comes back', not pg.query_selector('.habit') and pg.query_selector('[data-act=pick-purpose]'))
    pg.keyboard.press('Escape')
    pg.goto(URL + '#me')
    pg.click('[data-act=toggle-ask]')

    # ---------- 7. Habit preset + the "habit switched on" note ----------
    pg.goto(URL + '#demo')
    pg.click('[data-act=reset][data-k=habit]')
    pg.click('.rank-fab')
    pg.click('[data-act=pick-cafe][data-id=good-ambler]')
    check('Habit demo preset auto-files to Grab-and-go', 'Adding to Grab-and-go' in pg.inner_text('.habit'))
    pg.keyboard.press('Escape')
    pg.goto(URL + '#demo')
    pg.click('[data-act=reset][data-k=standard]')
    rank(pg, 'good-ambler', 'study', 'liked')
    rank(pg, 'marshalls-landing', 'study', 'liked')
    check('[N] Banner tells you when auto-filing switches on', "next time we'll skip" in pg.inner_text('.placed'))

    # [P2] an old save with plain-string visits still loads and still triggers the habit
    pg.evaluate("""(k) => localStorage.setItem(k, JSON.stringify({
      v: 1, preset: 'standard', lists: { study: [], social: [], grab: [] },
      visits: ['study', 'grab', 'grab', 'grab'], lastRanked: null }))""", STORAGE_KEY)
    pg.goto(URL + '#lists-study'); pg.reload(); pg.wait_for_selector('#list-panel')
    pg.click('.rank-fab')
    pg.click('[data-act=pick-cafe][data-id=good-ambler]')
    check('[P2] Old string visits upgrade and still trigger auto-filing', pg.query_selector('.habit') and 'Adding to Grab-and-go' in pg.inner_text('.habit'))
    pg.keyboard.press('Escape')
    pg.goto(URL + '#demo')
    pg.click('[data-act=reset][data-k=standard]')
    rank(pg, 'good-ambler', 'study', 'liked')
    v = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).visits.slice(-1)[0]", STORAGE_KEY)
    check('[P2] A ranked visit is saved as a record (café, purpose, time)',
          v and v.get('cafeId') == 'good-ambler' and v.get('purpose') == 'study' and isinstance(v.get('at'), (int, float)), str(v))
    pg.goto(URL + '#me')
    check('[P2] Me → Recent visits names the café', 'Study · Good Ambler' in pg.inner_text('#view'))

    # all three demo presets: Brand-new user starts empty everywhere
    pg.goto(URL + '#demo')
    pg.click('[data-act=reset][data-k=empty]')
    pg.wait_for_selector('#list-panel .empty')
    empty_ok = all('No ' in pg.inner_text('#list-panel') for _ in [0]) and all(len(list_names(pg, p)) == 0 for p in ('study', 'social', 'grab'))
    check('Brand-new user preset starts with all three lists empty', empty_ok)
    pg.goto(URL + '#demo')
    pg.click('[data-act=reset][data-k=standard]')
    rank(pg, 'good-ambler', 'study', 'liked')

    # ---------- 8. Café profile: move / remove (B), honesty (C–F), split (K), collapse (P) ----------
    pg.goto(URL + '#cafe-paper-tiger')
    pg.wait_for_selector('#ft-title')
    page = pg.inner_text('#view')
    check('[P3] Profile shows the real address', '628 W Webster Ave, Chicago, IL 60614' in page)
    link = pg.eval_on_selector('.maps-link', 'a => ({ href: a.href, target: a.target, rel: a.rel })')
    check('[P3] "Open in Google Maps" links to the place, in a new tab',
          link['href'].startswith('https://www.google.com/maps/search/?api=1&query=Paper%20Tiger%20Cafe')
          and 'query_place_id=ChIJawtiYUPTD4gR0_NQk_ma89M' in link['href'] and link['target'] == '_blank' and 'noreferrer' in link['rel'], str(link))
    check('[F] Profile shows no distance or opening hours', not re.search(r'\d mi\b|Open until', page))
    check('[C] Busy bar says "typical day" + sample, no weekday or "now"',
          'A typical day' in page and not re.search(r'Typical (Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|\(now\)', page))
    check('[D] Floor plan no longer claims an owner update date', 'updated' not in page.lower() and 'Sample layout' in page)
    facts_strip = pg.inner_text('.facts')
    legend = pg.text_content('.plan + .sr-only + .legend')
    outlets_strip = re.search(r'Outlets\s*(\d+)', facts_strip); outlets_legend = re.search(r'Outlet\s*·\s*(\d+)', legend)
    check('[P4] Facts strip shows outlets, seats and noise', all(k in facts_strip for k in ('Outlets', 'Seats', 'Noise')) and 'Quiet' in facts_strip, facts_strip.replace('\n', ' '))
    check('[P4] Facts strip and floor plan agree on outlets', outlets_strip and outlets_legend and outlets_strip.group(1) == outlets_legend.group(1),
          f'{outlets_strip and outlets_strip.group(1)} vs {outlets_legend and outlets_legend.group(1)}')
    detail = pg.inner_text('.busy-detail')
    check('[P4] Busy detail gives advice for the hour', any(a in detail for a in ('Easy to find a seat', 'Good for focus', 'Good focus energy', 'Relaxed for a chat', 'Better for meeting', 'In and out', 'Short line', 'Expect a line')), detail.replace('\n', ' '))
    check('[P4] Screen-reader hour list includes the advice', 'Good focus energy' in pg.inner_text('[data-busy-summary]') or 'Good for focus' in pg.inner_text('[data-busy-summary]'))
    check("[E] Friends' Take, tags, busy bar and plan are labelled as sample", pg.eval_on_selector_all('#view .sample-tag', 'els => els.length') >= 4)
    social_row = pg.inner_text('#ft-title >> xpath=../../..')   # the Friends' take section
    check('[K] Split friends: the range is the headline, with who is high and low',
          '4.2–7.9' in social_row and 'loves it' in social_row and "doesn't" in social_row)
    check("[P] Each friend's score is folded away by default", pg.eval_on_selector('.disclosure', 'd => !d.open'))
    pg.goto(URL + '#cafe-bueno-days')
    pg.wait_for_selector('.scores3')
    card = pg.inner_text('.score-card.on.social')
    check('[H] Locked score card leads with how many to go', 'more to unlock' in card and '#1 of' in card, card.replace('\n', ' / '))
    pg.click('[data-act=manage]')
    pg.click('[data-act=move][data-p=social][data-k=grab]')
    pg.click('[data-act=pick-feel][data-f=liked]')
    while pg.query_selector('[data-act=answer][data-a=new]'):
        pg.click('[data-act=answer][data-a=new]')
    pg.wait_for_selector('.placed.grab')
    check('[B] Move: Bueno Days now in Grab-and-go', 'Bueno Days' in list_names(pg, 'grab'))
    check('[B] …and no longer in Social', 'Bueno Days' not in list_names(pg, 'social'))
    pg.goto(URL + '#cafe-bueno-days')
    pg.wait_for_selector('.scores3')
    pg.click('[data-act=manage]')
    pg.click('[data-act=remove][data-p=grab]')
    pg.wait_for_selector('[data-act=undo-toast]')
    check('[B] Remove takes it out of the list (Grab-and-go card back to "Not ranked")', pg.query_selector('.score-card.unranked[data-p=grab]'))
    pg.click('[data-act=undo-toast]')
    check('[B] Undo in the toast puts it back', 'Bueno Days' in list_names(pg, 'grab'))

    # [P5] maps: Leaflet + OpenStreetMap, no key. Tiles are answered locally by
    # the test (see TILE_PNG), so the test never loads OpenStreetMap's servers.
    pg.goto(URL + '#cafe-paper-tiger'); pg.wait_for_selector('#map-cafe .leaflet-interactive')
    check('[P5] Café profile: Leaflet map with one pin, fallback hidden',
          len(pg.query_selector_all('#map-cafe .leaflet-interactive')) == 1 and not pg.is_visible('#map-cafe-fallback'))
    pg.click('#map-cafe .leaflet-interactive', force=True); pg.wait_for_selector('#map-cafe .map-popup')
    check('[P5] Tapping the café pin shows its name and address', '628 W Webster Ave' in pg.inner_text('#map-cafe .map-popup'))
    attribution = pg.inner_text('#map-cafe .leaflet-control-attribution')
    check('[P5] OpenStreetMap attribution is visible and links to the copyright page',
          'OpenStreetMap' in attribution and pg.get_attribute('#map-cafe .leaflet-control-attribution a[href*="openstreetmap.org/copyright"]', 'href') is not None, attribution)
    check('[P5] Café profile: address and outside map link still there', pg.is_visible('.maps-link') and 'Chicago, IL' in pg.inner_text('#view'))
    z = pg.eval_on_selector('#map-cafe .leaflet-control-zoom-in', 'a => { const r = a.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)] }')
    check('[P5] Zoom buttons are 44×44', z == [44, 44], str(z))
    pg.goto(URL + '#explore-study'); pg.wait_for_selector('#map-explore .leaflet-interactive')
    check('[P5] Explore map: one pin per café', len(pg.query_selector_all('#map-explore .leaflet-interactive')) == 12)
    check('[P5] Caption explains the dots', '12 cafés on the map. Tap a dot to open it.' in pg.inner_text('#map-explore-caption'))
    pg.locator('#map-explore .leaflet-interactive').first.dispatch_event('click')
    pg.wait_for_function("() => location.hash.startsWith('#cafe-') && document.querySelector('#ft-title')", timeout=5000)
    check('[P5] Tapping a dot opens that café', pg.evaluate("() => location.hash.startsWith('#cafe-')") and pg.query_selector('#map-cafe'))
    # the map is reused across re-renders, so tiles aren't requested again (OSM tile usage policy)
    pg.goto(URL + '#cafe-paper-tiger'); pg.wait_for_selector('#map-cafe .leaflet-interactive'); pg.wait_for_timeout(400)
    pg.evaluate("() => { document.getElementById('map-cafe').__marker = 'same'; }")
    tiles_before = len([u for u in requests if 'tile.openstreetmap.org' in u])
    pg.click('.action-row [data-act=toggle-save]')                       # re-renders the whole café page
    pg.click('[data-act=busy-step][data-dir="-1"]'); pg.wait_for_timeout(400)
    tiles_after = len([u for u in requests if 'tile.openstreetmap.org' in u])
    check('[P5] Re-rendering the page reuses the same map (no new tile requests)',
          pg.evaluate("() => document.getElementById('map-cafe').__marker") == 'same' and tiles_after == tiles_before, f'{tiles_before} → {tiles_after} tile requests')
    pg.click('.action-row [data-act=toggle-save]')                       # undo the save for later checks
    # the map stays under the tab bar and the rank sheet
    pg.evaluate("() => document.getElementById('map-cafe').scrollIntoView({ block: 'end' })"); pg.evaluate("() => window.scrollBy(0, 120)")
    on_top = pg.evaluate("() => { const t = document.querySelector('.tabbar').getBoundingClientRect(); return document.elementFromPoint(t.left + 10, t.top + 10).closest('.tabbar') !== null }")
    check('[P5] Map never covers the tab bar', on_top)
    check('[P5] No Google Maps requests anywhere', not [u for u in requests if 'maps.googleapis' in u or 'maps.google' in u], str([u for u in requests if 'google' in u and 'fonts' not in u][:3]))
    check('[P5] No API key file is loaded', not [u for u in requests if u.endswith('config.js')])
    # if tiles can't load (offline, blocked), the map hides and the fallback shows
    ctx2 = browser.new_context(viewport={'width': 390, 'height': 844})
    p2 = ctx2.new_page()
    p2.route('https://tile.openstreetmap.org/**', lambda r: r.abort())
    p2.goto(URL + '#cafe-paper-tiger'); p2.wait_for_selector('#map-cafe-fallback:not([hidden])', timeout=12000)
    check('[P5] When tiles fail, the map hides and the fallback text shows', p2.is_visible('#map-cafe-fallback')
          and 'The map did not load here. The address above still works.' in p2.inner_text('#map-cafe-fallback') and not p2.is_visible('#map-cafe'))
    p2.goto(URL + '#explore-study'); p2.wait_for_selector('#map-explore-fallback:not([hidden])', timeout=12000)
    check('[P5] Explore falls back too (no "tap a dot" caption), list still works',
          not p2.is_visible('#map-explore-caption') and len(p2.query_selector_all('#all-cafes [data-act=open-cafe]')) == 12)
    ctx2.close()

    # [P6] Explore search: name or area, map + list follow it, no-match state
    pg.goto(URL + '#explore-study'); pg.wait_for_selector('#explore-q')
    pg.type('#explore-q', 'lincoln')
    names = [n.inner_text() for n in pg.query_selector_all('#all-cafes .row-name')]
    check('[P6] Explore search matches by area (Lincoln Park → 2 cafés)', sorted(names) == ['Olive and Oak', 'Paper Tiger Cafe'], str(names))
    check('[P6] Focus stays in the search box while typing', pg.evaluate("() => document.activeElement.id") == 'explore-q' and pg.input_value('#explore-q') == 'lincoln')
    check('[P6] Map caption follows the search', '2 cafés on the map' in pg.text_content('#map-explore-caption'))
    pg.fill('#explore-q', ''); pg.type('#explore-q', 'wormh')
    check('[P6] Explore search matches by name', [n.inner_text() for n in pg.query_selector_all('#all-cafes .row-name')] == ['Wormhole'])
    pg.fill('#explore-q', ''); pg.type('#explore-q', 'zzz')
    check('[P6] No match explains and offers Clear search', 'No café called “zzz”' in pg.inner_text('#view') and 'This demo has 12 cafés.' in pg.inner_text('#view'))
    pg.click('[data-act=clear-explore-search]')
    check('[P6] Clear search brings all 12 back', len(pg.query_selector_all('#all-cafes [data-act=open-cafe]')) == 12 and pg.input_value('#explore-q') == '')

    # [P8] Saved cafés
    pg.goto(URL + '#lists-saved'); pg.wait_for_selector('#list-panel')
    check('[P8] Saved tab exists with an empty state', pg.get_attribute('#tab-saved', 'aria-selected') == 'true'
          and 'Nothing saved yet' in pg.inner_text('#list-panel') and 'Tap the bookmark on any café to keep it here for later.' in pg.inner_text('#list-panel'))
    pg.goto(URL + '#cafe-froth'); pg.wait_for_selector('.action-row')
    pg.click('.action-row [data-act=toggle-save]')
    check('[P8] Save on the café profile turns into Saved', pg.get_attribute('.action-row [data-act=toggle-save]', 'aria-pressed') == 'true' and 'Saved' in pg.inner_text('.action-row'))
    pg.goto(URL + '#explore-study'); pg.wait_for_selector('.row-wrap')
    pg.click('[data-act=toggle-save][data-id=wormhole]')
    check('[P8] Save from an Explore row (button beside the row, not inside it)',
          pg.get_attribute('[data-act=toggle-save][data-id=wormhole]', 'aria-pressed') == 'true' and not pg.query_selector('.row [data-act=toggle-save]'))
    names = list_names(pg, 'saved')
    check('[P8] Saved view lists them newest first', names == ['Wormhole', 'Froth'], str(names))
    pg.focus('#tab-saved'); pg.keyboard.press('ArrowRight')
    pg.wait_for_function("() => location.hash === '#lists-study' && document.activeElement.id === 'tab-study'", timeout=5000)
    check('[P8] Arrow keys wrap across all 4 tabs (Saved → Study)', pg.evaluate("() => document.activeElement.id") == 'tab-study')
    pg.keyboard.press('ArrowLeft')
    pg.wait_for_function("() => location.hash === '#lists-saved' && document.activeElement.id === 'tab-saved'", timeout=5000)
    check('[P8] …and back (Study → Saved)', pg.evaluate("() => document.activeElement.id") == 'tab-saved')
    pg.click('[data-act=toggle-save][data-id=wormhole]')
    pg.wait_for_selector('[data-act=undo-toast]')
    check('[P8] Un-save from Saved shows Undo', list_names(pg, 'saved') == ['Froth'])
    pg.goto(URL + '#lists-saved'); pg.click('[data-act=toggle-save][data-id=froth]'); pg.click('[data-act=undo-toast]')
    check('[P8] Undo puts it back', 'Froth' in list_names(pg, 'saved'))

    # [P9] events (sample)
    pg.goto(URL + '#explore-study'); pg.wait_for_selector('#coming-title')
    coming = pg.query_selector_all('#coming-title >> xpath=../../.. >> .event')
    check('[P9] Explore shows the next 3 events, labelled sample', len(coming) == 3 and 'Sample events' in pg.inner_text('#coming-title >> xpath=../../..'))
    col = pg.inner_text('#coming-title >> xpath=../../.. >> .event-date >> nth=0')
    check('[P9] Each event has a date column ("MON" over "Dec 7")', bool(re.fullmatch(r'[A-Z]{3}\s+[A-Z][a-z]{2} \d{1,2}', col.strip())), col.replace('\n', ' / '))
    pg.click('a[href="#events"]'); pg.wait_for_function("() => location.hash === '#events' && document.querySelector('h1').textContent === 'Events'")
    check('[P9] Events screen lists all 10, soonest first, and Explore stays the active tab',
          len(pg.query_selector_all('.event')) == 10 and pg.get_attribute('.tabbar [data-tab=explore]', 'aria-current') == 'page'
          and pg.inner_text('.event-when >> nth=0').startswith('Tomorrow'))
    pg.click('[data-act=events-kind][data-k=music]'); pg.wait_for_function("() => location.hash === '#events-music' && document.querySelectorAll('.event').length < 10")
    kinds = [k.inner_text() for k in pg.query_selector_all('.event-kind')]
    check('[P9] Filter chips narrow the list (#events-music)', kinds and all(k.startswith('Live music') for k in kinds), str(kinds))
    pg.click('.event-cafe >> nth=0'); pg.wait_for_selector('#events-here-title')
    check('[P9] Tapping the café opens it, with an "Events here" card', 'Bueno Days' in pg.inner_text('h1') and 'Acoustic night' in pg.inner_text('#events-here-title >> xpath=../../..'))
    pg.goto(URL + '#cafe-starbucks'); pg.wait_for_selector('#events-here-title')
    check('[P9] A café with no events says so', 'Nothing announced here yet.' in pg.inner_text('#events-here-title >> xpath=../../..'))

    # ---------- 9. Explore wording (L) ----------
    pg.goto(URL + '#explore-social')
    pg.wait_for_selector('[data-act=explore-tab]')
    labels = [b.inner_text() for b in pg.query_selector_all('[data-act=explore-tab]')]
    check('[L] Explore calls it "Social", like everywhere else', labels == ['All', 'Study', 'Social', 'Grab-and-go'], str(labels))
    check('[K] Explore shows split cafés as a range', bool(re.search(r'\d\.\d–\d\.\d', pg.inner_text('#view'))))

    # ---------- 10. New look: nav + Rank pill, Game mode, passport stamp ----------
    pg.goto(URL); pg.evaluate("() => { location.hash = ''; }"); pg.reload(); pg.wait_for_selector('#explore-q')
    tabs = [a.inner_text().strip() for a in pg.query_selector_all('.tabbar a')]
    fab_everywhere = True
    for h in ('#explore', '#lists-study', '#me', '#cafe-froth'):
        pg.goto(URL + h); pg.wait_for_timeout(150)
        fab_everywhere = fab_everywhere and pg.is_visible('.rank-fab')
    pg.click('.rank-fab'); pg.wait_for_selector('.sheet h1')
    covered = pg.evaluate("() => { const r = document.querySelector('.rank-fab').getBoundingClientRect(); return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).closest('.sheet') }")
    check('[New look] Explore is home; nav is Explore / My spots / Me; + Rank pill on every screen but the rank flow',
          tabs == ['Explore', 'My spots', 'Me'] and fab_everywhere and covered and pg.inner_text('.sheet h1') == 'Which café?', str(tabs))
    pg.keyboard.press('Escape')

    pg.goto(URL + '#demo'); pg.click('[data-act=reset][data-k=standard]')
    pg.goto(URL + '#me'); pg.wait_for_selector('[data-act=toggle-game]')
    off_default = pg.get_attribute('[data-act=toggle-game]', 'aria-checked') == 'false' and not pg.query_selector('#passport-title')
    pg.click('[data-act=toggle-game]')
    on = pg.get_attribute('[data-act=toggle-game]', 'aria-checked') == 'true'
    sections = all(pg.query_selector(s) for s in ('#diary-title', '#passport-title', '#badges-title', '#unlocks-title', '#collections-title', '#rhythm-title'))
    diary = pg.inner_text('#diary-title >> xpath=../../..')
    days = len(pg.query_selector_all('.cal .day:not(.empty)'))
    check('[Game] Game mode is off by default; the switch shows diary, passport, badges, unlocks, collections, rhythm',
          off_default and on and sections and 'Out for a drink on' in diary and days >= 28, f'{days} day cells')

    stamped_before = len(pg.query_selector_all('.stamp.stamped'))
    rank(pg, 'good-ambler', 'study', 'liked')
    banner = pg.inner_text('.placed')
    pg.goto(URL + '#me'); pg.wait_for_selector('#passport-title')
    tile = pg.inner_text('.stamp.stamped:has-text("Good Ambler")') if pg.query_selector('.stamp.stamped:has-text("Good Ambler")') else ''
    pg.click('[data-act=toggle-game]')
    hidden_kept = not pg.query_selector('#passport-title') and pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).lists.study.some(e => e.cafeId === 'good-ambler')", STORAGE_KEY)
    check('[Game] Ranking a new café adds a Passport stamp (banner says so); turning Game mode off hides it, keeps progress',
          'New stamp in your Café Passport.' in banner and 'Stamped' in tile and len(pg.query_selector_all('.stamp')) == 0 and hidden_kept
          and stamped_before >= 1, banner.replace('\n', ' / '))

    # ---------- 11. Friends: search, requests, profiles ----------
    pg.goto(URL + '#demo'); pg.click('[data-act=reset][data-k=standard]')
    def take_avg(cafe, purpose):
        return pg.evaluate("([c, p]) => { const el = [...document.querySelectorAll('#all-cafes .row-wrap')].find(r => r.querySelector('[data-id=\"' + c + '\"]')); return el ? el.innerText : '' }", [cafe, purpose])
    pg.goto(URL + '#explore-social'); pg.wait_for_selector('#all-cafes')
    wormhole_before = take_avg('wormhole', 'social')
    pg.goto(URL + '#friends'); pg.wait_for_selector('#friend-q')
    pg.type('#friend-q', '@SAM.S')
    found = [n.inner_text() for n in pg.query_selector_all('#view .row-name')]
    check('[Friends] Username search finds the demo friend (case and "@" ignored)', found == ['@sam.sips'], str(found))
    pg.fill('#friend-q', ''); pg.type('#friend-q', 'zzz')
    check('[Friends] No match explains and offers Clear search', 'No one with the username “zzz”' in pg.inner_text('#view') and pg.query_selector('[data-act=clear-friend-search]'))
    pg.click('[data-act=clear-friend-search]')
    pg.type('#friend-q', 'sam')
    pg.click('[data-act=friend-add][data-id=sam]')
    sent = pg.query_selector('[data-act=friend-cancel][data-id=sam]') is not None and 'Request sent' in pg.inner_text('[data-user=sam]')
    pg.wait_for_function("(k) => JSON.parse(localStorage.getItem(k)).friends.includes('sam')", arg=STORAGE_KEY, timeout=5000)
    pg.wait_for_function("() => !document.querySelector('[data-act=friend-cancel][data-id=sam]')", timeout=3000)
    check('[Friends] Add sends a request, then the demo account accepts it', sent and 'accepted your friend request' in pg.inner_text('#toast'))
    pg.goto(URL + '#user-sam'); pg.reload(); pg.wait_for_selector('#their-spots-title')
    check('[Friends] After a reload Sam is still a friend; his profile shows top spots, photos and activity',
          'Friends' in pg.inner_text('.rel-status') and len(pg.query_selector_all('#their-photos-title >> xpath=../../.. >> .photo')) == 5
          and 'Had a cold brew at Wormhole' in pg.inner_text('.activity'))
    pg.goto(URL + '#explore-social'); pg.wait_for_selector('#all-cafes')
    wormhole_after = take_avg('wormhole', 'social')
    check("[Friends] A new friend's scores change your Explore averages", wormhole_before != wormhole_after, f'{wormhole_before!r} → {wormhole_after!r}')
    pg.goto(URL + '#friends'); pg.wait_for_selector('#requests-title')
    pg.click('[data-act=friend-accept][data-id=nia]')
    check('[Friends] Accepting a request moves them into Your friends', '@nia.brews' in pg.inner_text('#friends-title >> xpath=../../..') and not pg.query_selector('#requests-title'))
    pg.type('#friend-q', 'theo'); pg.click('[data-act=friend-add][data-id=theo]'); pg.wait_for_timeout(1800)
    still_pending = pg.query_selector('[data-act=friend-cancel][data-id=theo]') is not None
    pg.click('[data-act=friend-cancel][data-id=theo]')
    check('[Friends] A request stays pending until answered, and can be cancelled', still_pending and pg.query_selector('[data-act=friend-add][data-id=theo]'))
    # remove a friend: confirm first, and their photos leave café pages
    pg.goto(URL + '#user-maya'); pg.wait_for_selector('[data-act=friend-remove]')
    pg.click('[data-act=friend-remove]')
    asked = pg.inner_text('.modal')
    pg.click('.modal [data-act=close-modal]')
    kept = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).friends.includes('maya')", STORAGE_KEY)
    pg.click('[data-act=friend-remove]'); pg.click('[data-act=confirm-remove-friend]')
    gone = not pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).friends.includes('maya')", STORAGE_KEY)
    pg.goto(URL + '#cafe-paper-tiger'); pg.wait_for_selector('#friend-photos-title')
    photos_text = pg.inner_text('#friend-photos-title >> xpath=../../..')
    check('[Friends] Remove asks first ("Keep it" keeps them), then removes; their photo leaves the café page',
          'Remove @maya.reads?' in asked and kept and gone and '@maya.reads' not in photos_text and '@leo.lattes' in photos_text)
    # decline + undo
    pg.goto(URL + '#demo'); pg.click('[data-act=reset][data-k=standard]')
    pg.goto(URL + '#friends'); pg.wait_for_selector('[data-act=friend-decline][data-id=nia]')
    pg.click('[data-act=friend-decline][data-id=nia]')
    declined = not pg.query_selector('[data-act=friend-accept][data-id=nia]')
    pg.click('[data-act=undo-toast]')
    check('[Friends] Decline removes the request, with Undo', declined and pg.query_selector('[data-act=friend-accept][data-id=nia]'))

    # ---------- 12. Café page: actions on top, friends' photos ----------
    pg.goto(URL + '#cafe-paper-tiger'); pg.wait_for_selector('.action-row')
    order = pg.evaluate("() => { const a = document.querySelector('.address'); return [a.nextElementSibling.className, a.compareDocumentPosition(document.querySelector('#map-cafe')) & 4] }")
    check('[Café] Rank and Save sit right under the address, above the map', order[0] == 'action-row' and order[1] == 4, str(order))
    photos_text = pg.inner_text('#friend-photos-title >> xpath=../../..')
    check("[Café] Friends' photos show who shared them, the drink and their score; friends without a photo get a line, not an empty frame",
          '@maya.reads' in photos_text and '9.5 Study' in photos_text and '@leo.lattes' in photos_text
          and 'ranked it 4.2 for Social · no photo shared' in photos_text and len(pg.query_selector_all('#friend-photos-title >> xpath=../../.. >> .photo img')) == 4)
    pg.click('[data-act=view-friend-photo] >> nth=0')
    check('[Café] A friend photo opens larger, labelled as a sample', pg.query_selector('.modal .photo-large') and 'Sample photo' in pg.inner_text('.modal'))
    pg.click('.modal [data-act=close-modal]')
    ctx3 = browser.new_context(viewport={'width': 390, 'height': 844}); p3 = ctx3.new_page()
    p3.route('**/assets/sample-drinks/**', lambda r: r.abort())
    p3.route('https://tile.openstreetmap.org/**', lambda r: r.fulfill(status=200, content_type='image/png', body=TILE_PNG))
    p3.goto(URL + '#cafe-paper-tiger'); p3.wait_for_selector('#friend-photos-title'); p3.wait_for_timeout(500)
    check('[Café] A photo that fails to load shows the drink name instead of a broken image',
          len(p3.query_selector_all('#friend-photos-title >> xpath=../../.. >> .photo.broken')) == 4 and p3.is_visible('.photo.broken .photo-fallback'))
    ctx3.close()
    # save persists across navigation
    pg.click('.action-row [data-act=toggle-save]')
    pg.goto(URL + '#explore'); pg.goto(URL + '#cafe-paper-tiger'); pg.wait_for_selector('.action-row')
    check('[Café] Save updates at once and is still on after leaving and coming back',
          pg.get_attribute('.action-row [data-act=toggle-save]', 'aria-pressed') == 'true' and 'Paper Tiger Cafe' in list_names(pg, 'saved'))

    # ---------- 13. Ranking from the café page, and re-ranking ----------
    pg.goto(URL + '#cafe-good-ambler'); pg.wait_for_selector('.action-row')
    pg.click('.action-row [data-act=rank]')
    pg.click('[data-act=pick-purpose][data-p=study]'); pg.click('[data-act=pick-feel][data-f=liked]')
    while pg.query_selector('[data-act=answer][data-a=new]'):
        pg.click('[data-act=answer][data-a=new]')
    pg.wait_for_selector('#view .placed')
    check('[Rank] Ranking from a café page comes back to that café with the banner and the new score',
          pg.evaluate("() => location.hash") == '#cafe-good-ambler' and 'Good Ambler is #1 for studying' in pg.inner_text('.placed')
          and '#1 of 5' in pg.inner_text('.score-card.on.study'))
    pg.goto(URL + '#explore'); pg.wait_for_selector('#all-cafes')
    check('[Rank] Explore shows your own rank next to friends\' scores', 'You: #1 Study' in pg.inner_text('#all-cafes'))
    visits_before = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).visits.length", STORAGE_KEY)
    pg.goto(URL + '#cafe-good-ambler'); pg.wait_for_selector('[data-act=manage]')
    pg.click('[data-act=manage]'); pg.click('[data-act=rerank][data-p=study]')
    rerank_note = pg.inner_text('.habit')
    pg.click('[data-act=pick-feel][data-f=fine]')
    while pg.query_selector('[data-act=answer][data-a=old]'):
        pg.click('[data-act=answer][data-a=old]')
    pg.wait_for_selector('#view .placed')
    banner = pg.inner_text('.placed')
    visits_after = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).visits.length", STORAGE_KEY)
    check('[Rank] Re-rank updates the ranking, says where it was, and does not log a new visit',
          "doesn't count as a new visit" in rerank_note and banner.startswith('Updated: Good Ambler is #') and '(was #1)' in banner and visits_after == visits_before, banner.replace('\n', ' / '))
    pg.click('[data-act=undo-placed]')
    check('[Rank] Undo on a re-rank puts it back', pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).lists.study[0].cafeId", STORAGE_KEY) == 'good-ambler')

    # ---------- 14. Café profile: three parts in the asked-for order ----------
    pg.goto(URL + '#demo'); pg.click('[data-act=reset][data-k=standard]')
    pg.goto(URL + '#cafe-paper-tiger'); pg.wait_for_selector('#part-cafe')
    order = pg.evaluate("""() => [...document.querySelectorAll('.part')].map(p => [p.querySelector('h2').textContent,
        [...p.querySelectorAll('.section-head h3')].map(h => h.id)])""")
    check('[Profile] Three parts: Your experience, Friends\' experiences, Café details & discovery, with sub-sections in order',
          order == [['Your experience', ['yours-title', 'jp-title']], ["Friends' experiences", ['friend-photos-title', 'friend-notes-title', 'ft-title']],
                    ['Café details & discovery', ['facts-title', 'events-here-title', 'map-title', 'busy-title', 'plan-title']]], str(order))
    pg.click('.jump [data-k=part-cafe]'); pg.wait_for_timeout(500)
    check('[Profile] "On this page" links jump to a part', pg.evaluate("() => document.activeElement.id") == 'part-cafe')
    page_text = pg.inner_text('#view')
    check('[Privacy] Friends\' private photos and notes never show on a café page', 'PRIVATE test' not in page_text and 'PRIVATE test' not in pg.content())

    # ---------- 15. Your photos: several at once, labels, Drink diary, no duplicates ----------
    pg.goto(URL + '#me'); pg.click('[data-act=toggle-game]')   # the Drink diary lives in Game mode
    pg.goto(URL + '#cafe-froth'); pg.wait_for_selector('#cafe-photo-input', state='attached')
    pg.set_input_files('#cafe-photo-input', files=[{'name': 'notes.txt', 'mimeType': 'text/plain', 'buffer': b'hello'}])
    check('[Photos] A non-image file is refused with a clear error', "isn't a photo" in pg.inner_text('#jp-title >> xpath=../../..') and not pg.query_selector('#upload-title'))
    pg.set_input_files('#cafe-photo-input', files=[{'name': 'matcha.png', 'mimeType': 'image/png', 'buffer': TILE_PNG}, {'name': 'room.png', 'mimeType': 'image/png', 'buffer': RED_PNG}])
    pg.wait_for_selector('#upload-title')
    two = pg.inner_text('#upload-title') == 'Label 2 photos'
    pg.click('[data-act=up-save]')
    needs_cat = 'Choose Drink & food or Café atmosphere for photo 1.' in pg.inner_text('#upload-error')
    pg.click('[data-act=up-cat][data-id="0"][data-k=drink]'); pg.click('[data-act=up-type][data-id="0"][data-k=Matcha]'); pg.click('[data-act=up-extra][data-id="0"][data-k=Iced]')
    pg.click('[data-act=up-cat][data-id="1"][data-k=atmosphere]'); pg.click('[data-act=up-type][data-id="1"][data-k=Seating]'); pg.click('[data-act=up-extra][data-id="1"][data-k="Natural light"]')
    pg.click('[data-act=up-save]'); pg.wait_for_selector('#upload-title', state='detached')
    stored = pg.evaluate("() => JSON.parse(localStorage.getItem('cafeRank.cafePhotos.v1'))")
    today = pg.evaluate("() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') }")
    check('[Photos] Several photos at once; each needs a category; labels save with café, user, date and privacy',
          two and needs_cat and len(stored) == 2
          and {(x['category'], x['label'], tuple(x['labels'])) for x in stored} == {('drink', 'Matcha', ('Iced',)), ('atmosphere', 'Seating', ('Natural light',))}
          and all(x['cafeId'] == 'froth' and x['by'] == 'demo.student' and x['day'] == today and x['visibility'] == 'private' and x['url'].startswith('data:image/jpeg') for x in stored), str([(x['category'], x['label']) for x in stored]))
    tags = [t.inner_text() for t in pg.query_selector_all('#jp-title >> xpath=../../.. >> .photo-tag')]
    check('[Photos] Drink and atmosphere photos are labelled differently on the page', sorted(tags) == ['Matcha', 'Seating'] and pg.query_selector('.photo-tag.atmosphere') and pg.query_selector('.photo-tag.drink'), str(tags))
    pg.goto(URL + '#me'); pg.wait_for_selector('.cal')
    detail = pg.inner_text('.day-detail')
    check('[Diary] The drink photo is in the Drink diary with café, label and date; the atmosphere photo is not',
          pg.query_selector('.day.today.has-photo') is not None and 'Matcha' in detail and 'Froth' in detail and 'Seating' not in detail
          and len(pg.query_selector_all('.day-detail .photo')) == 1)
    pg.goto(URL + '#cafe-froth'); pg.wait_for_selector('#cafe-photo-input', state='attached')
    pg.set_input_files('#cafe-photo-input', files=[{'name': 'matcha.png', 'mimeType': 'image/png', 'buffer': TILE_PNG}])
    pg.wait_for_selector('#upload-title'); pg.click('[data-act=up-cat][data-id="0"][data-k=drink]'); pg.click('[data-act=up-save]')
    pg.wait_for_selector('#upload-title', state='detached')
    check('[Photos] Adding the same picture again for the same day is skipped (no duplicates in the journal or diary)',
          pg.evaluate("() => JSON.parse(localStorage.getItem('cafeRank.cafePhotos.v1')).length") == 2 and 'Already added' in pg.inner_text('#toast'))

    # ---------- 16. Journal: labels, visit date, attached photo, privacy ----------
    pg.click('[data-act=new-note]'); pg.click('[data-act=save-note]')
    check('[Journal] An empty note is not saved and says why', 'Write something before saving.' in pg.inner_text('#note-error') and pg.get_attribute('#note-text', 'aria-invalid') == 'true')
    pg.fill('#note-date', '2026-12-01'); pg.fill('#note-text', 'Corner table, oat cortado.\nLoud after 3pm.')
    pg.click('[data-act=note-label][data-k="Great for studying"]'); pg.click('[data-act=note-label][data-k="Lots of outlets"]')
    matcha_id = pg.evaluate("() => JSON.parse(localStorage.getItem('cafeRank.cafePhotos.v1')).find(p => p.label === 'Matcha').id")
    pg.click(f'[data-act=note-photo][data-id="{matcha_id}"]')
    pg.click('[data-act=save-note]')
    pg.reload(); pg.wait_for_selector('.note')
    tl = pg.inner_text('.timeline')
    linked = pg.evaluate("(id) => JSON.parse(localStorage.getItem('cafeRank.cafePhotos.v1')).find(p => p.id === id).noteId", matcha_id)
    check('[Journal] A note saves with its visit date, labels and attached photo, newest day first, after a reload',
          'Corner table, oat cortado.' in tl and 'Tue, Dec 1, 2026' in tl and 'Great for studying' in tl and 'Private' in pg.inner_text('.note')
          and linked and pg.query_selector('.note .attach .photo') is not None)
    days = [d.inner_text() for d in pg.query_selector_all('.day-head')]
    check('[Journal] Everything is grouped by visit day, newest first', len(days) == 2 and days[1] == 'Tue, Dec 1, 2026', str(days))
    pg.click('[data-act=edit-note]'); pg.fill('#note-text', 'Corner table, oat cortado. Go before 3pm.'); pg.click('[data-act=save-note]')
    check('[Journal] Editing keeps one note and marks it edited', len(pg.query_selector_all('.note')) == 1 and 'Go before 3pm.' in pg.inner_text('.timeline') and 'Edited' in pg.inner_text('.timeline'))
    pg.click('[data-act=new-note]'); pg.fill('#note-date', '2099-01-01'); pg.fill('#note-text', 'future'); pg.click('[data-act=save-note]')
    future_err = "can't be in the future" in pg.inner_text('#view')
    pg.click('[data-act=cancel-note]')
    pg.click('[data-act=new-note]'); pg.fill('#note-text', 'Second visit, same table.'); pg.click('[data-act=save-note]')
    check('[Journal] Several entries per café; future dates are refused', future_err and len(pg.query_selector_all('.note')) == 2)

    # ---------- 17. Privacy: one at a time, in bulk, and what friends see ----------
    pg.click('[data-act=note-privacy] >> nth=0')
    one = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).notes.froth.filter(n => n.visibility === 'public').length", STORAGE_KEY)
    pg.click('#jp-title >> xpath=../../.. >> [data-act=view-photo] >> nth=0')
    pg.click('.modal [data-act=photo-vis][data-k=public]')
    photo_public = pg.evaluate("() => JSON.parse(localStorage.getItem('cafeRank.cafePhotos.v1')).filter(p => p.visibility === 'public').length")
    pg.click('.modal [data-act=close-modal]')
    check('[Privacy] A note or a photo can be made public on its own, saved at once', one == 1 and photo_public == 1)
    pg.goto(URL + '#user-me'); pg.wait_for_selector('#their-photos-title')
    preview = pg.inner_text('#view')
    check('[Privacy] "Your profile as friends see it" shows only public items',
          len(pg.query_selector_all('#their-photos-title >> xpath=../../.. >> .photo')) == 1 and preview.count('Wrote about') == 1)
    pg.goto(URL + '#cafe-froth'); pg.wait_for_selector('[data-act=select-start]')
    pg.click('[data-act=select-start]'); pg.click('[data-act=select-all]'); pg.click('[data-act=bulk-vis][data-k=public]')
    st = pg.evaluate("(k) => [JSON.parse(localStorage.getItem(k)).notes.froth.map(n => n.visibility), JSON.parse(localStorage.getItem('cafeRank.cafePhotos.v1')).map(p => p.visibility)]", STORAGE_KEY)
    pg.click('[data-act=select-start]'); pg.click('[data-act=toggle-select][data-k=note] >> nth=0'); pg.click('[data-act=bulk-vis][data-k=private]')
    pg.reload(); pg.wait_for_selector('.note')
    st2 = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).notes.froth.map(n => n.visibility).sort()", STORAGE_KEY)
    check('[Privacy] Bulk: select all → public, then one → private; it persists after a reload',
          all(v == 'public' for v in st[0] + st[1]) and st2 == ['private', 'public'] and 'Public' in pg.inner_text('.timeline') and 'Private' in pg.inner_text('.timeline'), str(st2))

    # ---------- 18. Delete: photo leaves the journal AND the diary; note keeps its photos ----------
    pg.click('#jp-title >> xpath=../../.. >> .note [data-act=view-photo]'); pg.click('[data-act=ask-delete-photo]')
    confirm_text = pg.inner_text('.modal'); pg.click('.modal [data-act=close-modal]')
    still = pg.evaluate("() => JSON.parse(localStorage.getItem('cafeRank.cafePhotos.v1')).length") == 2
    pg.click('#jp-title >> xpath=../../.. >> .note [data-act=view-photo]'); pg.click('[data-act=ask-delete-photo]'); pg.click('[data-act=confirm-delete-photo]')
    pg.goto(URL + '#me'); pg.wait_for_selector('.cal')
    check('[Photos] Delete asks first ("Keep it" keeps it), then the photo is gone from the café and the Drink diary',
          "can't be undone" in confirm_text and still and not pg.query_selector('.day.today.has-photo') and pg.evaluate("() => JSON.parse(localStorage.getItem('cafeRank.cafePhotos.v1')).length") == 1)
    pg.goto(URL + '#cafe-froth'); pg.wait_for_selector('[data-act=delete-note]')
    n_notes = len(pg.query_selector_all('.note'))
    pg.click('[data-act=delete-note] >> nth=0'); pg.click('[data-act=confirm-delete-note]')
    check('[Journal] Delete asks first, then removes the note', len(pg.query_selector_all('.note')) == n_notes - 1)
    pg.goto(URL + '#me'); pg.wait_for_selector('#me-journal-title')
    check('[Journal] Me → Your journal lists the remaining note', 'Froth' in pg.inner_text('#me-journal-title >> xpath=../../..'))

    # ---------- 19. Friends' experiences ----------
    pg.goto(URL + '#cafe-paper-tiger'); pg.wait_for_selector('#friend-notes-title')
    pg.click('[data-act=fp-filter][data-k=atmosphere]')
    at_tags = [t.inner_text() for t in pg.query_selector_all('#friend-photos-title >> xpath=../../.. >> .photo-tag')]
    check("[Friends' photos] Filter by Atmosphere shows only atmosphere photos, with labels", at_tags == ['Seating'], str(at_tags))
    pg.click('[data-act=fp-filter][data-k=all]')
    pg.click('#friend-photos-title >> xpath=../../.. >> [data-act=view-friend-photo] >> nth=0')
    first_cap = pg.inner_text('.modal p.small'); pg.click('.modal [data-act=viewer-step] >> nth=1'); second_cap = pg.inner_text('.modal p.small')
    check("[Friends' photos] The expanded view steps to the next photo", first_cap != second_cap and '2 of 4' in pg.inner_text('.viewer-nav'), f'{first_cap} → {second_cap}')
    pg.keyboard.press('Escape')
    say = pg.inner_text('#friend-notes-title >> xpath=../../.. >> [aria-labelledby=friends-say]')
    pg.click('[data-act=fn-label][data-k="Quiet atmosphere"]')
    filtered = [n.inner_text() for n in pg.query_selector_all('.fnote .note-text')]
    check("[Friends' notes] Premade labels are counted and filter the notes; private notes never appear",
          'Great matcha' in say and len(filtered) == 1 and 'library' in filtered[0] and 'PRIVATE' not in pg.inner_text('#view'), str(filtered))
    pg.click('[data-act=fn-label][data-k="Quiet atmosphere"]')
    pg.click('[data-act=fn-more]')
    check("[Friends' notes] Show all lists every public note from friends, each with a date and ranking", len(pg.query_selector_all('.fnote')) == 4 and pg.query_selector('.fnote .fnote-score'))
    pg.goto(URL + '#friends'); pg.click('[data-act=friend-accept][data-id=nia]')
    pg.goto(URL + '#cafe-paper-tiger'); pg.wait_for_selector('#friend-notes-title')
    check("[Friends' notes] Accepting a friend adds their public notes and photos", '@nia.brews' in pg.inner_text('#part-friends >> xpath=../..'))

    # ---------- 20. Café details: at a glance, events, busy chart, where to sit ----------
    glance = pg.inner_text('#facts-title >> xpath=../../..')
    check('[Details] At a glance has address, sample hours and price, a Google Maps link for phone and website, and amenities',
          all(k in glance for k in ('628 W Webster Ave', 'Hours', '7am–6pm daily', '(sample)', 'Price', 'On Google Maps', 'Free Wi-Fi', 'outlets')))
    ev = pg.inner_text('#events-here-title >> xpath=../../..')
    pg.click('.past-events summary')
    check('[Details] Upcoming and past events are kept apart; past ones are marked Ended',
          'Quiet study morning' in pg.inner_text('#events-here-title >> xpath=../../.. >> .events >> nth=0') and 'Latte art 101' in pg.inner_text('.events-past') and 'Ended' in pg.inner_text('.events-past'))
    busy = pg.inner_text('#busy-title >> xpath=../../..')
    axis = pg.inner_text('.busy-axis').split()
    before = pg.inner_text('.busy-detail'); pg.click('[data-act=busy-step][data-dir="1"]'); after = pg.inner_text('.busy-detail')
    pg.locator('[data-act=busy-hour][data-h="7"]').click(force=True); seven = pg.inner_text('.busy-detail')
    check('[Busy] Minimal chart: Full / Half / Empty, 7 AM to 7 PM labels, a 3-colour legend, no icons under the bars',
          all(k in busy for k in ('Full', 'Half', 'Empty', 'People studying', 'Friends catching up', 'Quick pickups', 'not a live count'))
          and axis == ['7', 'AM', '10', 'AM', '1', 'PM', '4', 'PM', '7', 'PM'] and not pg.query_selector('.busy-icons'), ' '.join(axis))
    check('[Busy] Arrows and bars change the hour and its one-line description', before != after and seven.startswith('7 AM:') and 'mostly' in seven, f'{before} | {after} | {seven}')
    guide = pg.inner_text('.seat-guide')
    check('[Where to sit] A seating guide for studying, catching up, windows, outlets, quiet, communal and outdoor, plus the plan',
          all(k in guide for k in ('Best for studying', 'Best for catching up', 'Window seats', 'Outlets', 'Quiet corner', 'Communal table', 'Outdoor seating')) and pg.query_selector('svg.plan'))

    # ---------- 21. Moving between screens: Back / Forward, overlays, bad links ----------
    st = lambda: pg.evaluate("""() => ({ hash: location.hash, h1: (document.querySelector('#view h1') || {}).textContent || '',
      inert: document.querySelector('.app').inert, modal: !!document.querySelector('#modal').innerHTML,
      sheet: !!document.querySelector('#overlay').innerHTML, y: Math.round(scrollY), overflow: document.body.style.overflow })""")
    pg.goto(URL + '#demo'); pg.wait_for_selector('.modal')
    demo_hash = st()['hash']
    pg.keyboard.press('Escape'); pg.reload(); pg.wait_for_selector('#view h1'); pg.wait_for_timeout(200)
    check('[Nav] #demo opens the reset menu once; the address becomes #lists-study so a reload does not reopen it', demo_hash == '#lists-study' and not st()['modal'])
    pg.goto(URL + '#explore'); pg.wait_for_selector('#all-cafes'); pg.evaluate("() => window.scrollTo(0, 1500)"); pg.wait_for_timeout(400)
    pg.click('#all-cafes [data-act=open-cafe] >> nth=5'); pg.wait_for_selector('#part-you')
    at_top = st()['y'] == 0
    pg.go_back(); pg.wait_for_selector('#all-cafes'); pg.wait_for_timeout(300)
    check('[Nav] A new screen starts at the top; Back returns to where you were', at_top and abs(st()['y'] - 1500) < 5, str(st()['y']))
    pg.go_forward(); pg.wait_for_selector('#part-you')
    pg.click('.action-row [data-act=rank]'); pg.wait_for_selector('.sheet')
    pg.go_back(); pg.wait_for_timeout(300); s1 = st()
    check('[Nav] Back with the rank sheet open closes it and the page works again', not s1['sheet'] and not s1['inert'] and s1['overflow'] == '' and s1['h1'] == 'Explore', str(s1))
    pg.goto(URL + '#cafe-paper-tiger'); pg.wait_for_selector('#friend-photos-title')
    pg.click('#friend-photos-title >> xpath=../../.. >> [data-act=view-friend-photo] >> nth=0'); pg.wait_for_selector('.modal')
    pg.go_back(); pg.wait_for_timeout(300); s2 = st()
    check('[Nav] Back with a photo or menu open closes it', not s2['modal'] and not s2['inert'], str(s2))
    pg.goto(URL + '#explore'); pg.click('#all-cafes [data-act=open-cafe][data-id=paper-tiger]'); pg.wait_for_selector('#friend-photos-title')
    pg.click('#friend-photos-title >> xpath=../../.. >> .photo-user >> nth=0'); pg.wait_for_selector('.profile-head')
    pg.click('#view [data-act=open-cafe] >> nth=0'); pg.wait_for_selector('#part-you')
    trail = []
    for wait in ('.profile-head', '#part-you', '#all-cafes'):
        pg.click('[data-act=back]'); pg.wait_for_selector(wait); trail.append(st()['hash'])
    check('[Nav] The in-app Back arrow walks back through café → profile → café → Explore',
          trail[0].startswith('#user-') and trail[1] == '#cafe-paper-tiger' and trail[2] == '#explore', ' > '.join(trail))
    ups = []
    for h, want in (('#cafe-froth', '#explore'), ('#user-sam', '#friends'), ('#events-music', '#explore')):
        pg.goto('about:blank'); pg.goto(URL + h); pg.wait_for_selector('[data-act=back]'); pg.click('[data-act=back]'); pg.wait_for_timeout(300)
        ups.append(st()['hash'] == want)
    check('[Nav] Opened from a link, Back goes up a level', all(ups))
    bad = []
    for h in ('#cafe-nope', '#user-nobody', '#lists-zzz', '#events-zzz', '#part-you', '#', '#explore-zzz'):
        pg.goto(URL + h); pg.wait_for_timeout(200)
        if not st()['h1']: bad.append(h)
    check('[Nav] Unknown links still land on a screen', not bad, str(bad))
    pg.goto(URL + '#cafe-froth'); pg.wait_for_selector('#part-cafe')
    pg.click('.jump [data-k=part-cafe]'); pg.wait_for_timeout(500)
    check('[Nav] "On this page" buttons jump within the café without changing the address', st()['hash'] == '#cafe-froth' and st()['y'] > 0)
    pg.goto(URL + '#me'); pg.wait_for_selector('.settings')
    pg.focus('.settings .disclosure summary')
    covered = pg.evaluate("""() => { const r = document.activeElement.getBoundingClientRect(); const t = document.querySelector('.tabbar').getBoundingClientRect(); return r.bottom > t.top }""")
    check('[Nav] Keyboard focus never hides under the tab bar', not covered)

    # ---------- 22. Every screen loads, with no dead ends ----------
    dead = []
    for h in ('#explore', '#explore-grab', '#lists-social', '#lists-saved', '#me', '#friends', '#events', '#events-music', '#user-jordan', '#user-theo', '#cafe-metric'):
        pg.goto(URL + h); pg.wait_for_selector('#view h1')
        if not pg.inner_text('#view h1').strip(): dead.append(h)
    check('[QA] Every route renders a titled screen', not dead, str(dead))

    # ---------- 23. Persistence + errors ----------
    pg.goto(URL + '#lists-study'); pg.reload(); pg.wait_for_selector('#list-panel')
    check('State persists after reload', pg.evaluate("(k) => { const s = JSON.parse(localStorage.getItem(k)); return s.friends.includes('nia') && s.notes.froth.length === 1 }", STORAGE_KEY)
          and 'Paper Tiger Cafe' in list_names(pg, 'study'))
    check('No JavaScript errors', not errors, '; '.join(errors))
    browser.close()

passed = sum(ok for _, ok, _ in results)
print(f'\n{passed}/{len(results)} checks passed')
sys.exit(0 if passed == len(results) else 1)
