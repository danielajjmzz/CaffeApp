/* =====================================================================
   app.js: all app behavior, no styling values (those live in styles.css).
   Sections:
     1. Boot: load the demo data from data.json
     2. Store: localStorage state + the ranking engine
     3. Helpers: vocabulary, icons, escaping
     4. Router + screens: Lists, Explore, Café profile, Me
     5. Café profile extras: Friends' Take, busy bar, floor plan
     6. Rank flow: pick → visit → compare → done
     7. Events
   ===================================================================== */
(async function () {
  'use strict';

  // =====================================================================
  // 1. BOOT
  // =====================================================================
  const DATA = await fetch('data.json').then((r) => r.json());   // DEMO DATA, see data.json

  // =====================================================================
  // 2. STORE: state, persistence, ranking engine
  // =====================================================================
  const STORAGE_KEY = 'cafeRank.v2';   // v2: real cafés (Dec 5). Saves under v1 point at cafés that no longer exist, so they're ignored.
  const PURPOSES = ['study', 'social', 'grab'];
  const UNLOCK_AT = 5;        // scores hidden until a list has this many cafés
  const HABIT_RUN = 3;        // same purpose this many visits in a row = habit
  const SPLIT_SPREAD = 3;     // friends "split" when their scores are this far apart
  // Score bands per feeling: liked cafés always outrank fine, fine outranks disliked.
  const BANDS = {
    liked:    { hi: 9.5,  lo: 7.0 },   // top is 9.5, not 10: "your favorite so far", not a perfect review
    fine:     { hi: 6.9,  lo: 4.0 },
    disliked: { hi: 3.9,  lo: 1.0 }
  };
  const FEEL_ORDER = ['liked', 'fine', 'disliked'];

  let state = null;

  // A visit is a record, oldest first: { id, cafeId, purpose, at, drink, wouldReturn }.
  // Older saves stored just the purpose string; upgrade those in place.
  const upgradeVisit = (v, i) => (typeof v === 'string'
    ? { id: 'old' + i, cafeId: null, purpose: v, at: null, drink: null, wouldReturn: null }
    : { drink: null, wouldReturn: null, at: null, cafeId: null, ...v, id: v.id || 'old' + i });
  const newVisitId = () => 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  const Store = {
    load() {
      try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
        if (saved && saved.v === 1 && saved.lists) {
          state = { recent: [], alwaysAsk: false, tipSeen: false, saved: [], ...saved };
          state.visits = (state.visits || []).map(upgradeVisit);
          return;
        }
      } catch (e) { /* private mode or blocked storage: start from the preset */ }
      Store.reset('standard');
    },
    save() {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* in-memory only */ }
    },
    reset(presetKey) {
      const preset = DATA.presets[presetKey] || DATA.presets.standard;
      state = { v: 1, preset: presetKey, lists: structuredClone(preset.lists), visits: preset.visits.map(upgradeVisit), lastRanked: null,
        recent: [], alwaysAsk: false, tipSeen: false, saved: [] };
      Store.save();
    },

    cafe: (id) => DATA.cafes.find((c) => c.id === id),
    list: (purpose) => state.lists[purpose] || [],
    needToUnlock: (purpose) => Math.max(0, UNLOCK_AT - Store.list(purpose).length),

    // Your list with rank + score. Each café is scored inside its feeling's
    // band: the best gets the top, the rest step down evenly.
    scored(purpose) {
      const list = Store.list(purpose);
      const unlocked = list.length >= UNLOCK_AT;
      const byFeel = {};
      list.forEach((e) => { (byFeel[e.feel] = byFeel[e.feel] || []).push(e.cafeId); });
      return list.map((e, i) => {
        const group = byFeel[e.feel];
        const band = BANDS[e.feel];
        const score = band.hi - (band.hi - band.lo) * (group.indexOf(e.cafeId) / group.length);
        return { cafeId: e.cafeId, feel: e.feel, rank: i + 1, score: Math.round(score * 10) / 10, unlocked };
      });
    },
    standing(cafeId, purpose) {
      const rows = Store.scored(purpose);
      const row = rows.find((r) => r.cafeId === cafeId);
      return row ? { ...row, of: rows.length } : null;
    },

    // One-way users: if the last HABIT_RUN visits share a purpose, return it.
    habitPurpose() {
      if (state.alwaysAsk) return null;   // user switched auto-filing off on the Me screen
      const tail = state.visits.slice(-HABIT_RUN);
      return tail.length === HABIT_RUN && tail.every((v) => v.purpose === tail[0].purpose) ? tail[0].purpose : null;
    },

    // A ranking session compares only against cafés already in the SAME
    // purpose list, inside the chosen feeling, using binary search.
    startSession(cafeId, purpose, feel) {
      const others = Store.list(purpose).filter((e) => e.cafeId !== cafeId);   // re-ranking replaces
      const order = (f) => FEEL_ORDER.indexOf(f);
      let lo = 0;
      while (lo < others.length && order(others[lo].feel) < order(feel)) lo++;
      let hi = lo;
      while (hi < others.length && others[hi].feel === feel) hi++;
      const s = { cafeId, purpose, feel, others, lo, hi, skipped: [], asked: 0, estimate: Math.ceil(Math.log2(hi - lo + 1)), insertAt: null, pivot: null };
      pickPivot(s);
      return s;
    },
    // answer: 'new' (this visit better) | 'old' (other café better) | 'tie' | 'skip'
    answer(s, a) {
      if (s.pivot === null) return;
      const p = s.pivot;
      if (a === 'skip') s.skipped.push(s.others[p].cafeId);
      else {
        s.asked++;
        if (a === 'new') s.hi = p;
        else if (a === 'old') s.lo = p + 1;
        else if (a === 'tie') { s.insertAt = p + 1; s.pivot = null; return; }
      }
      pickPivot(s);
    },
    sessionDone: (s) => s.pivot === null && s.insertAt !== null,
    // countsAsVisit is false for the optional second purpose, so it can't fake a habit.
    commit(s, countsAsVisit) {
      const list = s.others.slice();
      list.splice(s.insertAt, 0, { cafeId: s.cafeId, feel: s.feel });
      const before = Store.list(s.purpose).length;
      state.lists[s.purpose] = list;
      if (countsAsVisit) state.visits.push({ id: newVisitId(), cafeId: s.cafeId, purpose: s.purpose, at: Date.now(), drink: null, wouldReturn: null });
      state.lastRanked = { cafeId: s.cafeId, purpose: s.purpose, at: Date.now() };
      state.recent = [s.cafeId, ...state.recent.filter((id) => id !== s.cafeId)].slice(0, 12);
      Store.save();
      return { ...Store.standing(s.cafeId, s.purpose), justUnlocked: before < UNLOCK_AT && list.length >= UNLOCK_AT };
    },

    // Undo support: copy of everything a ranking, move or removal can change.
    snapshot: () => structuredClone({ lists: state.lists, visits: state.visits, recent: state.recent, lastRanked: state.lastRanked, saved: state.saved }),
    restore(snap) { Object.assign(state, structuredClone(snap)); Store.save(); },
    remove(cafeId, purpose) { state.lists[purpose] = Store.list(purpose).filter((e) => e.cafeId !== cafeId); Store.save(); },
    set(key, value) { state[key] = value; Store.save(); },
    isSaved: (id) => state.saved.includes(id),
    // Newest first; saving again removes it. Returns true if it's now saved.
    toggleSaved(id) {
      const now = !state.saved.includes(id);
      state.saved = now ? [id, ...state.saved] : state.saved.filter((x) => x !== id);
      Store.save();
      return now;
    },
    updateVisit(id, patch) {
      const v = state.visits.find((x) => x.id === id);
      if (v) { Object.assign(v, patch); Store.save(); }
      return v;
    },

    // Friends' average per purpose, and whether they disagree.
    friendTake(cafeId, purpose) {
      const scores = (DATA.friendScores[cafeId] || {})[purpose] || {};
      const entries = Object.keys(scores)
        .map((fid) => ({ friend: DATA.friends.find((f) => f.id === fid), score: scores[fid] }))
        .sort((a, b) => b.score - a.score);
      if (!entries.length) return { n: 0, entries };
      const vals = entries.map((e) => e.score);
      const min = Math.min(...vals), max = Math.max(...vals);
      return {
        n: entries.length, entries, min, max,
        avg: Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10,
        split: entries.length > 1 && max - min >= SPLIT_SPREAD
      };
    }
  };

  // Next café to compare with: nearest the middle of the range, not skipped.
  function pickPivot(s) {
    s.pivot = null;
    if (s.lo >= s.hi) { s.insertAt = s.lo; return; }
    const mid = Math.floor((s.lo + s.hi) / 2);
    for (let d = 0; d < s.hi - s.lo; d++) {
      for (const i of [mid - d, mid + d]) {
        if (i >= s.lo && i < s.hi && !s.skipped.includes(s.others[i].cafeId)) { s.pivot = i; return; }
      }
    }
    s.insertAt = s.lo;   // every candidate skipped: top of its feeling group
  }

  // =====================================================================
  // 3. HELPERS
  // =====================================================================
  const P = {
    study:  { label: 'Study',       for: 'for studying',    plural: 'study cafés',       single: 'study café',       skip: "Haven't studied there" },
    social: { label: 'Social',      for: 'for hanging out', plural: 'social cafés',      single: 'social café',      skip: "Haven't hung out there" },
    grab:   { label: 'Grab-and-go', for: 'for grab-and-go', plural: 'grab-and-go cafés', single: 'grab-and-go café', skip: "Haven't grabbed one there" }
  };
  const FEELS = [
    { id: 'liked',    label: 'I liked it',       short: 'Liked',       mouth: '<path d="M8 14c1 1.5 2.4 2.2 4 2.2s3-.7 4-2.2"/>' },
    { id: 'fine',     label: 'It was fine',      short: 'Fine',        mouth: '<path d="M8.5 15h7"/>' },
    { id: 'disliked', label: "I didn't like it", short: "Didn't like", mouth: '<path d="M8 16c1-1.4 2.4-2 4-2s3 .6 4 2"/>' }
  ];
  const REASON = { study: 'studying', social: 'hanging out', grab: 'grab-and-go' };
  const DRINKS = ['Matcha latte', 'Latte', 'Cold brew', 'Drip coffee', 'Tea'];
  const RETURN = { yes: 'Yes', maybe: 'Maybe', no: 'No' };
  const RETURN_NOTE = { yes: 'would return', maybe: 'maybe back', no: "wouldn't return" };
  const LIST_TABS = ['study', 'social', 'grab', 'saved'];
  // Event kinds: label + icon, so a kind is never shown by color alone
  const KINDS = {
    popup:    { label: 'Pop-up',        icon: '<path d="M4 9h16l-1.5-4h-13z"/><path d="M5 9v10h14V9"/><path d="M10 19v-5h4v5"/>' },
    music:    { label: 'Live music',    icon: '<path d="M9 18V6l10-2v12"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="16" r="2"/>' },
    meetup:   { label: 'Meetup',        icon: '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 19c.8-3 3-5 6-5s5.2 2 6 5"/><path d="M15 14.5c2.4 0 4.3 1.6 5 4.5"/>' },
    workshop: { label: 'Workshop',      icon: '<path d="M4 20h16"/><path d="M6 16l9-9 3 3-9 9H6z"/>' },
    study:    { label: 'Study session', icon: '<path d="M4 5h6a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H4z"/><path d="M20 5h-6a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h6z"/>' }
  };   // Lists tabs, in arrow-key order
  const NOISE = { quiet: 'Quiet', moderate: 'Some chatter', lively: 'Lively' };

  // Seats and outlets come from the café's floor plan, so the facts strip,
  // the comparison cards and the plan legend always agree.
  const SEATS_PER = { table2: 2, table4: 4, sofa: 3 };
  function planCounts(layout) {
    let seats = 0, outlets = 0;
    DATA.floorPlans[layout].forEach((it) => {
      if (it.k === 'outlet') outlets++;
      else if (it.k === 'bar') seats += it.n;
      else seats += SEATS_PER[it.k] || 0;
    });
    return { seats, outlets };
  }

  // The one fact that decides a comparison, by purpose (sample data, no live wording)
  function decidingFact(c, purpose) {
    const { seats, outlets } = planCounts(c.layout);
    const noise = NOISE[c.noise].toLowerCase();
    if (purpose === 'study') return `${num(outlets)} outlets · ${noise}`;
    if (purpose === 'social') return `About ${num(seats)} seats · ${noise}`;
    return `About ${num(c.wait)} min wait`;
  }

  const svgIcon = (paths, cls) => `<svg class="icon ${cls || ''}" viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
  const ICON = {
    back:    svgIcon('<path d="M15 5l-7 7 7 7"/>', 'icon-md'),
    close:   svgIcon('<path d="M6 6l12 12M18 6L6 18"/>', 'icon-md'),
    plus:    svgIcon('<path d="M12 5v14M5 12h14"/>'),
    search:  svgIcon('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>', 'icon-muted'),
    chevron: svgIcon('<path d="M6 9l6 6 6-6"/>', 'icon-sm'),
    pencil:  svgIcon('<path d="M4 20h4L19 9l-4-4L4 16z"/>', 'icon-sm icon-muted'),
    bolt:    '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M9 3l-4 6h3l-1 4 4-6H8z"/></svg>',
    face: (mouth) => svgIcon(`<circle cx="12" cy="12" r="9"/>${mouth}<path d="M9 9.5h.01M15 9.5h.01"/>`, 'icon-md'),
    check:   svgIcon('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 'icon-sm'),
    info:    svgIcon('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>', 'icon-sm'),
    bookmark: (on) => svgIcon('<path d="M6 3h12v18l-6-4-6 4z"/>', on ? 'icon-filled' : ''),
    pin:     svgIcon('<path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>'),
    earlier: svgIcon('<path d="M15 5l-7 7 7 7"/>', 'icon-md'),
    later:   svgIcon('<path d="M9 5l7 7-7 7"/>', 'icon-md'),
    // purpose icons, so purpose is never shown by color alone: book / two people / to-go cup
    purpose: (p, cls) => svgIcon({
      study:  '<path d="M4 5h6a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H4z"/><path d="M20 5h-6a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h6z"/>',
      social: '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 19c.8-3 3-5 6-5s5.2 2 6 5"/><path d="M15 14.5c2.4 0 4.3 1.6 5 4.5"/>',
      grab:   '<path d="M6 8h12l-1.5 12h-9z"/><path d="M5 8h14M8 4h8l1 4H7z"/>'
    }[p], `${p} ${cls || 'icon-sm'}`)
  };

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Monogram letters: first letter of the first two capitalized words,
  // ignoring "(The Loop)" and small words like "and" / "by"
  const initials = (name) => name.replace(/\(.*?\)/g, '').split(/\s+/).map((w) => (w.match(/[A-Za-z]/) || [''])[0]).filter((ch) => /[A-Z]/.test(ch)).slice(0, 2).join('');
  const mapsUrl = (c) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(c.name + ', ' + c.address)}&query_place_id=${encodeURIComponent(c.placeId)}`;
  const thumb = (c, cls) => `<span class="thumb ${cls || ''}" aria-hidden="true">${esc(initials(c.name))}</span>`;
  // Numbers render in Geist Mono. num() wraps one number; numify() escapes a
  // plain sentence and wraps every number in it.
  const num = (v) => `<span class="num">${v}</span>`;
  const numify = (text) => String(text).split(/([#~]?\d+(?:\.\d+)?%?)/).map((part, i) => (i % 2 ? num(esc(part)) : esc(part))).join('');
  const plural = (n, word) => `${num(n)} ${word}${n === 1 ? '' : 's'}`;
  const hourLabel = (h) => (h % 12 || 12) + (h < 12 ? 'am' : 'pm');
  // Marks anything that comes from data.json, so demo data never passes as real.
  const sampleTag = (what) => `<span class="sample-tag">${ICON.info}${what || 'Sample data'}</span>`;

  const $view = document.getElementById('view');
  const $overlay = document.getElementById('overlay');
  const $modal = document.getElementById('modal');
  const $toast = document.getElementById('toast');
  const $announcer = document.getElementById('announcer');
  const $background = [document.querySelector('.app'), document.querySelector('.tabbar')];
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Screen-reader announcement (polite). Clearing first makes repeats re-announce.
  function announce(msg) {
    $announcer.textContent = '';
    setTimeout(() => { $announcer.textContent = msg; }, 50);
  }

  // While a sheet or menu is open, everything behind it is unreachable.
  function setBackgroundInert(on) { $background.forEach((el) => { el.inert = on; }); }

  // Remember which control had focus so it can be focused again after a re-render.
  const FOCUS_KEYS = ['act', 'p', 'id', 'h', 'f', 'a', 'k', 'dir'];
  const focusKey = (el) => el && el.dataset && el.dataset.act ? FOCUS_KEYS.map((k) => el.dataset[k] || '').join('|') : null;
  function refocus(key) {
    if (!key) return false;
    const el = [...document.querySelectorAll('[data-act]')].find((x) => focusKey(x) === key && !x.closest('[inert]'));
    if (el) { el.focus({ preventScroll: true }); return true; }
    return false;
  }

  let toastTimer, toastUndo = null;
  // undoSnap: optional Store.snapshot() to restore if the user taps Undo
  function toast(msg, undoSnap) {
    toastUndo = undoSnap || null;
    $toast.innerHTML = `<div class="toast" role="status"><span>${esc(msg)}</span>${toastUndo ? '<button class="toast-action" data-act="undo-toast">Undo</button>' : ''}</div>`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $toast.innerHTML = ''; toastUndo = null; }, toastUndo ? 6000 : 2600);
  }

  // ---------- Map: Leaflet + OpenStreetMap (free; no key, no account, no billing) ----------
  // Leaflet is vendored in vendor/leaflet/. Tiles come from OpenStreetMap's
  // volunteer-run servers, so we follow their tile usage policy: the standard
  // tile URL, visible attribution, the browser's normal Referer, no prefetching,
  // no bulk downloads, no retina tile doubling, and maps are KEPT between
  // re-renders instead of being rebuilt (which would request the tiles again).
  // The map is never the only way to reach a café: the list, the address and
  // the outside map link always work, with or without tiles.
  const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';
  const TILE_TIMEOUT_MS = 10000;   // no tile at all after this long → show the fallback text

  // Pin colors come from the CSS tokens (Leaflet needs plain color strings)
  const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const mapsAvailable = () => !!window.L;   // false if vendor/leaflet/leaflet.js didn't load

  // Container + hidden fallback; the map itself is attached after render.
  // caption: optional line that only makes sense when the map shows ("Tap a pin…")
  function mapBlock(id, label, fallbackText, caption) {
    const on = mapsAvailable() && !(liveMaps[id] && liveMaps[id].failed);
    return `<div class="map-wrap">
      <div class="map" id="${id}" role="region" aria-label="${esc(label)}"${on ? '' : ' hidden'}></div>
      ${caption ? `<p class="small muted" id="${id}-caption"${on ? '' : ' hidden'}>${numify(caption)}</p>` : ''}
      <p class="map-fallback small muted" id="${id}-fallback"${on ? ' hidden' : ''}>${esc(fallbackText)}</p>
    </div>`;
  }
  function showMapFallback(id) {
    ['', '-caption'].forEach((suffix) => { const el = document.getElementById(id + suffix); if (el) el.hidden = true; });
    const fb = document.getElementById(id + '-fallback');
    if (fb) fb.hidden = false;
  }

  // One live Leaflet map per slot ('map-explore', 'map-cafe'), reused across renders.
  const liveMaps = {};

  function pinPopup(c, many) {
    return `<div class="map-popup"><strong>${esc(c.name)}</strong><span class="small muted">${esc(c.area)}</span>
      ${many ? `<a class="link-btn" href="#cafe-${c.id}">Open café</a>` : `<span class="small">${numify(c.address)}</span>`}</div>`;
  }

  function setPins(m, cafes) {
    m.pins.clearLayers();
    const points = cafes.map((c) => {
      L.circleMarker([c.lat, c.lng], { radius: 9, weight: 3, color: token('--white'), fillColor: token('--ink'), fillOpacity: 1 })
        .bindPopup(pinPopup(c, cafes.length > 1), { autoPanPadding: [16, 16] })
        .addTo(m.pins);
      return [c.lat, c.lng];
    });
    if (points.length === 1) m.map.setView(points[0], 16);
    else if (points.length) m.map.fitBounds(points, { padding: [24, 24] });
    m.key = cafes.map((c) => c.id).join(',');
  }

  // Pins are a pointer shortcut; the café list is the keyboard and screen-reader path.
  function mountMap(id, cafes) {
    const slot = document.getElementById(id);
    if (!slot || !mapsAvailable()) return;
    let m = liveMaps[id];
    if (m) {                                  // reuse: keeps loaded tiles, no new requests
      if (m.failed) return;
      m.el.setAttribute('aria-label', slot.getAttribute('aria-label'));
      slot.replaceWith(m.el);
      m.map.closePopup();
      m.map.invalidateSize();
      if (m.key !== cafes.map((c) => c.id).join(',')) setPins(m, cafes);
      return;
    }
    const still = reducedMotion();
    const map = L.map(slot, {
      scrollWheelZoom: false,                 // scrolling the page never gets stuck on the map
      zoomAnimation: !still, fadeAnimation: !still, markerZoomAnimation: !still
    });
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noreferrer">Leaflet</a>');
    const tiles = L.tileLayer(OSM_TILES, { maxZoom: 19, attribution: OSM_ATTRIBUTION, detectRetina: false }).addTo(map);
    m = liveMaps[id] = { el: slot, map, pins: L.layerGroup().addTo(map), key: '', loaded: false, failed: false };
    const fail = () => {
      if (m.loaded || m.failed) return;
      m.failed = true;
      showMapFallback(id);
    };
    let errors = 0;
    tiles.on('tileload', () => { m.loaded = true; });
    tiles.on('tileerror', () => { errors += 1; if (errors >= 4) fail(); });   // offline, blocked or refused
    setTimeout(fail, TILE_TIMEOUT_MS);
    setPins(m, cafes);
  }

  // =====================================================================
  // 4. ROUTER + SCREENS
  // Routes: #lists-study  #explore-social  #cafe-paper-tiger  #me  #demo
  // =====================================================================
  let route = { name: 'lists', purpose: 'study' };
  let prevRoute = null;
  let afterRender = [];

  function parseHash() {
    // split on the FIRST "-" only: café ids can contain dashes (#cafe-paper-tiger)
    const [, name = '', arg = ''] = location.hash.replace(/^#\/?/, '').match(/^([a-z]*)(?:[-/](.*))?$/) || [];
    const purpose = PURPOSES.includes(arg) ? arg : null;
    if (name === 'demo') { openDemoMenu(); return { name: 'lists', purpose: 'study' }; }
    if (name === 'explore') return { name: 'explore', purpose: purpose || 'study' };
    if (name === 'cafe' && Store.cafe(arg)) return { name: 'cafe', id: arg };
    if (name === 'me') return { name: 'me' };
    if (name === 'events') return { name: 'events', kind: KINDS[arg] ? arg : null };
    const listTab = LIST_TABS.includes(arg) ? arg : null;
    return { name: 'lists', purpose: listTab || (route.name === 'lists' ? route.purpose : 'study') };
  }

  function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }

  const TITLES = { lists: () => 'My lists', explore: () => 'Explore', cafe: () => Store.cafe(route.id).name, me: () => 'Me', events: () => 'Events' };

  let pendingFocusId = null;   // set by arrow keys on the tabs
  let focusHeadingNext = false; // set when the rank sheet closes onto a screen

  function render({ moveFocus } = {}) {
    const screens = { lists: renderLists, explore: renderExplore, cafe: renderCafe, me: renderMe, events: renderEvents };
    const key = focusKey(document.activeElement);
    $view.innerHTML = screens[route.name]();
    document.title = `${TITLES[route.name]()} · Café rankings`;
    if (!flow && !$modal.innerHTML) {
      const headingWanted = focusHeadingNext; focusHeadingNext = false;
      const pending = pendingFocusId && document.getElementById(pendingFocusId);
      pendingFocusId = null;
      if (pending) pending.focus();
      else if (moveFocus || headingWanted) focusHeading($view);   // new screen: start screen readers at its title
      else refocus(key);
    }
    const activeTab = route.name === 'events' ? 'explore' : route.name;   // Events lives under Explore
    document.querySelectorAll('.tabbar a').forEach((a) => {
      if (a.dataset.tab === activeTab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    const hooks = afterRender; afterRender = []; hooks.forEach((f) => f());
  }

  // Lists = tabs; Explore and the rank flow = toggle buttons
  function purposeTabs(active, mode) {
    if (mode === 'tab') {   // Lists: three purposes + Saved. The check sits on the count line so four tabs fit on a phone.
      return LIST_TABS.map((p) => {
        const on = p === active;
        const n = p === 'saved' ? state.saved.length : Store.list(p).length;
        return `<button class="ptab has-count ${p}" role="tab" id="tab-${p}" aria-selected="${on}" aria-controls="list-panel" tabindex="${on ? 0 : -1}" data-act="list-tab" data-p="${p}">
          <span class="ptab-label">${p === 'saved' ? 'Saved' : P[p].label}</span><span class="count ptab-label">${on ? ICON.check : ''}${plural(n, 'café')}</span></button>`;
      }).join('');
    }
    return PURPOSES.map((p) => {
      const on = p === active;
      const check = on ? ICON.check : '';   // selected state shown by a check, not only by fill color
      return `<button class="ptab ${p}" aria-pressed="${on}" data-act="explore-tab" data-p="${p}"><span class="ptab-label">${check}${P[p].label}</span></button>`;
    }).join('');
  }

  // ---------- Lists (core steps 1 + 5) ----------
  function lockBanner(p) {
    const n = Store.list(p).length;
    const need = Store.needToUnlock(p);
    if (!need || !n) return '';
    const pips = Array.from({ length: UNLOCK_AT }, (_, i) => `<span class="pip ${i < n ? 'on ' + p : ''}"></span>`).join('');
    return `<div class="lock" role="note">
      <div class="pips" aria-hidden="true">${pips}</div>
      <div class="stack-sm">
        <p class="small">Rank <strong>${num(need)} more</strong> ${need === 1 ? P[p].single : P[p].plural} to unlock scores. For now you see your order.</p>
        <p class="small muted">Scores need ${num(UNLOCK_AT)} cafés to compare against, so they mean something.</p>
      </div>
    </div>`;
  }

  // ---------- Just-placed banner (replaces the old result screen) ----------
  // Shows where the café landed, an Undo, and the optional second purpose,
  // right on the list, so ranking ends without an extra "Done" tap.
  let justPlaced = null;

  function placedBanner(p) {
    const j = justPlaced;
    if (!j || j.purpose !== p) return '';
    const c = Store.cafe(j.cafeId);
    const left = PURPOSES.filter((x) => !j.ranked.includes(x));
    const status = j.justUnlocked ? `<span class="unlock-note">Scores unlocked for ${P[p].label}</span>`
      : j.unlocked ? `<span class="unlock-note">Score ${num(j.score.toFixed(1))}</span>`
      : `<span class="unlock-note">${num(Store.needToUnlock(p))} more to unlock scores</span>`;
    return `<section class="placed ${p}" aria-labelledby="placed-title">
      <div class="placed-head">
        <h2 id="placed-title" class="placed-title" tabindex="-1">${esc(c.name)} is ${num('#' + j.rank)} ${P[p].for}${j.moved ? ` (moved from ${P[j.moved].label})` : ''}</h2>
        <button class="icon-btn-plain" data-act="dismiss-placed" aria-label="Dismiss">${ICON.close}</button>
      </div>
      <p class="small">Out of ${num(j.of)} · ${status}</p>
      ${j.habitNote ? `<p class="small">${numify(j.habitNote)}</p>` : ''}
      ${j.visitId ? drinkDetails(j) : ''}
      <div class="placed-actions">
        <button class="link-btn" data-act="undo-placed">Undo</button>
        ${left.length && !j.moved ? `<span class="small">Also rank it for <span class="normal-weight">(optional)</span>:</span>
          ${left.map((x) => `<button class="chip chip-btn" data-act="also" data-p="${x}">${ICON.purpose(x)}${P[x].label}</button>`).join('')}` : ''}
      </div>
    </section>`;
  }

  // Optional, folded away: never adds a tap to ranking. Saves as you type or tap.
  function drinkDetails(j) {
    const v = state.visits.find((x) => x.id === j.visitId) || {};
    return `<details class="disclosure drink-details"${j.drinkOpen ? ' open' : ''}>
      <summary>Add your drink (optional)${ICON.chevron}</summary>
      <div class="stack-md drink-body">
        <label class="drink-field"><span class="small strong">Your drink</span>
          <input id="drink-q" data-act="drink-input" type="text" maxlength="60" placeholder="e.g. Iced matcha latte" value="${esc(v.drink || '')}" autocomplete="off">
        </label>
        <div class="chips" role="group" aria-label="Quick picks">
          ${DRINKS.map((d) => `<button class="chip chip-btn" data-act="drink-chip" data-k="${esc(d)}" aria-pressed="${v.drink === d}">${v.drink === d ? ICON.check : ''}${esc(d)}</button>`).join('')}
        </div>
        <p class="small strong" id="return-label">Would return?</p>
        <div class="chips" role="group" aria-labelledby="return-label">
          ${Object.entries(RETURN).map(([k, label]) => `<button class="chip chip-btn" data-act="would-return" data-k="${k}" aria-pressed="${v.wouldReturn === k}">${v.wouldReturn === k ? ICON.check : ''}${label}</button>`).join('')}
        </div>
      </div>
    </details>`;
  }

  function firstRunTip() {
    if (state.tipSeen) return '';
    return `<div class="tip" role="note">
      <p class="small"><strong>One café, three rankings.</strong> Rank a café for studying, hanging out or a quick stop. Each list keeps its own order.</p>
      <button class="link-btn" data-act="dismiss-tip">Got it</button>
    </div>`;
  }

  // A café row plus its own Save button beside it (a button can't sit inside a button)
  function saveButton(c) {
    const on = Store.isSaved(c.id);
    return `<button class="save-btn" data-act="toggle-save" data-id="${c.id}" aria-pressed="${on}" aria-label="Save ${esc(c.name)}">${ICON.bookmark(on)}</button>`;
  }

  function renderSaved() {
    const cafes = state.saved.map((id) => Store.cafe(id)).filter(Boolean);
    return cafes.length
      ? `<div class="rows">${cafes.map((c) => `<div class="row-wrap">
          <button class="row" data-act="open-cafe" data-id="${c.id}">${thumb(c)}
            <span class="row-body"><span class="row-name">${esc(c.name)}</span><span class="row-sub">${esc(c.area)}</span></span></button>
          ${saveButton(c)}</div>`).join('')}</div>`
      : `<div class="empty">
          <h2>Nothing saved yet</h2>
          <p class="muted small">Tap Save on any café to keep it here.</p>
          <a class="btn btn-ghost" href="#explore">Browse cafés</a>
        </div>`;
  }

  function renderLists() {
    const p = route.purpose;
    if (p === 'saved') return listsShell(p, renderSaved());
    const rows = Store.scored(p);
    const last = state.lastRanked;
    const flashId = last && last.purpose === p && Date.now() - last.at < 6000 ? last.cafeId : null;
    if (flashId) afterRender.push(() => {
      const el = document.querySelector(`[data-row="${flashId}"]`);
      if (el) el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    });

    const list = rows.length
      ? `<div class="rows">${rows.map((r) => {
          const c = Store.cafe(r.cafeId);
          const feel = FEELS.find((f) => f.id === r.feel).short;
          const score = r.unlocked
            ? `<span class="row-score"><span class="sr-only">score </span>${r.score.toFixed(1)}</span>`
            : `<span class="row-score locked"><span class="sr-only">score after ${UNLOCK_AT} cafés</span></span>`;
          return `<button class="row ${r.cafeId === flashId ? 'flash' : ''}" data-row="${r.cafeId}" data-act="open-cafe" data-id="${r.cafeId}">
            <span class="row-rank">${r.rank}</span>${thumb(c)}
            <span class="row-body"><span class="row-name">${esc(c.name)}</span><span class="row-sub">${esc(c.area)} · ${feel}</span></span>
            ${score}</button>`;
        }).join('')}</div>`
      : `<div class="empty">
          <h2>No ${P[p].plural} yet</h2>
          <p class="muted small">Rank a visit and pick “${P[p].label}”. After ${num(UNLOCK_AT)} cafés you'll see scores.</p>
          <button class="btn btn-primary" data-act="rank" data-p="${p}">${ICON.plus}Rank a visit</button>
        </div>`;

    return listsShell(p, `
        ${placedBanner(p)}
        ${lockBanner(p)}
        ${rows.length >= UNLOCK_AT ? `<p class="label">Scores out of ${num(10)}, from your own comparisons</p>` : ''}
        ${list}`);
  }

  function listsShell(p, panel) {
    return `<section class="screen">
      <div class="topbar">
        <h1>My lists</h1>
        <button class="btn btn-primary btn-sm" data-act="rank">${ICON.plus}Rank a visit</button>
      </div>
      ${firstRunTip()}
      <div class="ptabs ptabs-4" role="tablist" aria-label="Lists">${purposeTabs(p, 'tab')}</div>
      <div id="list-panel" class="stack-md" role="tabpanel" aria-labelledby="tab-${p}">${panel}</div>
      <p class="muted small center">${p === 'saved' ? 'Cafés you want to try or go back to.' : 'The same café can sit in all three lists with a different rank.'}</p>
    </section>`;
  }

  // ---------- Explore ----------
  // ---------- Events (sample) ----------
  // inDays counts from today, so the demo never runs out of upcoming events.
  const eventDate = (e) => { const d = new Date(); d.setDate(d.getDate() + e.inDays); return d; };
  const eventDay = (e) => (e.inDays === 0 ? 'Today' : e.inDays === 1 ? 'Tomorrow'
    : eventDate(e).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }));
  const upcoming = (filter) => DATA.events.filter(filter || (() => true)).slice().sort((a, b) => a.inDays - b.inDays);
  const kindIcon = (k) => svgIcon(KINDS[k].icon, 'icon-sm icon-muted');

  function eventRow(e, { showCafe = true } = {}) {
    const c = Store.cafe(e.cafeId);
    return `<li class="event">
      <p class="event-when">${numify(eventDay(e))} · ${numify(e.time)}</p>
      <h3 class="event-title">${esc(e.title)}</h3>
      <p class="event-kind small">${kindIcon(e.kind)}${KINDS[e.kind].label}</p>
      ${showCafe ? `<a class="event-cafe" href="#cafe-${c.id}">${esc(c.name)}<span class="sr-only">, open café</span></a>` : ''}
      <p class="small muted">${esc(e.blurb)}</p>
    </li>`;
  }

  function renderEvents() {
    const kind = route.kind;
    const list = upcoming((e) => !kind || e.kind === kind);
    const chip = (k, label) => `<button class="chip chip-btn" data-act="events-kind" data-k="${k}" aria-pressed="${(kind || 'all') === k}">${(kind || 'all') === k ? ICON.check : ''}${k === 'all' ? '' : kindIcon(k)}${label}</button>`;
    return `<section class="screen">
      <div class="topbar">
        <button class="icon-btn" data-act="back" aria-label="Back">${ICON.back}</button>
        <h1 class="grow">Events</h1>${sampleTag('Sample events')}
      </div>
      <div class="chips" role="group" aria-label="Show">${chip('all', 'All')}${Object.entries(KINDS).map(([k, v]) => chip(k, v.label)).join('')}</div>
      ${list.length ? `<ul class="events">${list.map((e) => eventRow(e)).join('')}</ul>`
        : `<div class="empty"><h2>Nothing of this kind coming up yet.</h2><button class="btn btn-ghost" data-act="events-kind" data-k="all">Show all events</button></div>`}
    </section>`;
  }

  // Explore search text lives here, not in the hash (the router splits on "-")
  let exploreQuery = '';
  const matchesQuery = (c, q) => !q || c.name.toLowerCase().includes(q) || c.area.toLowerCase().includes(q);

  function renderExplore() {
    const p = route.purpose;
    const q = exploreQuery.trim().toLowerCase();
    const shown = DATA.cafes.filter((c) => matchesQuery(c, q));
    afterRender.push(() => mountMap('map-explore', shown));
    const rows = shown.map((c) => ({ c, t: Store.friendTake(c.id, p) })).sort((a, b) => (b.t.avg || 0) - (a.t.avg || 0));
    const list = rows.length
      ? `<div class="rows">${rows.map(({ c, t }, i) => `<div class="row-wrap">
        <button class="row" data-act="open-cafe" data-id="${c.id}">
          <span class="row-rank">${i + 1}</span>${thumb(c)}
          <span class="row-body"><span class="row-name">${esc(c.name)}</span>
            <span class="row-sub">${t.n ? plural(t.n, 'friend') : 'No friends yet'} · ${esc(c.area)}</span>
            ${t.split ? `<span><span class="tag-split">Friends split · avg ${num(t.avg.toFixed(1))}</span></span>` : ''}
          </span>
          ${t.split
            ? `<span class="row-score range"><span class="sr-only">friends range from </span>${t.min.toFixed(1)}–${t.max.toFixed(1)}</span>`
            : `<span class="row-score">${t.n ? t.avg.toFixed(1) : '–'}</span>`}
        </button>${saveButton(c)}</div>`).join('')}</div>`
      : `<div class="empty">
          <h2>No café called “${esc(exploreQuery.trim())}”</h2>
          <p class="muted small">This demo has ${num(DATA.cafes.length)} cafés.</p>
          <button class="btn btn-ghost" data-act="clear-explore-search">Clear search</button>
        </div>`;
    return `<section class="screen">
      <div class="stack-sm"><h1>Explore</h1><p class="muted small">Cafés ranked by your friends ${sampleTag('Sample friends')}</p></div>
      <label class="search">${ICON.search}<input id="explore-q" data-act="explore-search" type="search" placeholder="Search cafés or areas" aria-label="Search cafés or areas" value="${esc(exploreQuery)}" autocomplete="off"></label>
      <p class="label" id="going-label">Show me the best for…</p>
      <div class="ptabs" role="group" aria-labelledby="going-label">${purposeTabs(p, 'press')}</div>
      ${shown.length ? mapBlock('map-explore', `Map of ${shown.length} cafés. Use the list below to open a café.`, 'The map did not load here. The café list below still works.',
        `${shown.length} ${shown.length === 1 ? 'café' : 'cafés'} on the map. Tap a pin to see the café.`) : ''}
      <h2>Best ${P[p].for} · friends</h2>
      ${list}
      <section class="card" aria-labelledby="coming-title">
        <div class="card-head"><h2 id="coming-title">Coming up</h2>${sampleTag('Sample events')}</div>
        <ul class="events">${upcoming().slice(0, 3).map((e) => eventRow(e)).join('')}</ul>
        <a class="maps-link" href="#events">See all ${num(DATA.events.length)} events</a>
      </section>
    </section>`;
  }

  // ---------- Café profile ----------
  function scoreCard(c, p) {
    const s = Store.standing(c.id, p);
    if (!s) {
      return `<button class="score-card unranked" data-act="rank" data-id="${c.id}" data-p="${p}" aria-label="Rank ${esc(c.name)} for ${P[p].label}">
        <span class="score-card-label">${P[p].label}</span><span class="score-card-value unranked">Not ranked</span><span class="score-card-sub">Tap to rank</span></button>`;
    }
    if (!s.unlocked) {   // locked: lead with how many to go, never a rank in the score's place
      const need = Store.needToUnlock(p);
      return `<button class="score-card on ${p}" data-act="go-list" data-p="${p}" aria-label="${P[p].label}: number ${s.rank} of ${s.of}, ${need} more to unlock scores">
        <span class="score-card-label">${P[p].label}</span><span class="score-card-value unranked">${num(need)} more to unlock</span><span class="score-card-sub">${num('#' + s.rank)} of ${num(s.of)}</span></button>`;
    }
    return `<button class="score-card on ${p}" data-act="go-list" data-p="${p}" aria-label="${P[p].label}: score ${s.score}, number ${s.rank} of ${s.of}">
      <span class="score-card-label">${P[p].label}</span><span class="score-card-value">${s.score.toFixed(1)}</span><span class="score-card-sub">${num('#' + s.rank)} of ${num(s.of)}</span></button>`;
  }

  function renderCafe() {
    const c = Store.cafe(route.id);
    afterRender.push(() => mountMap('map-cafe', [c]));
    return `<section class="screen screen-detail">
      <div class="topbar">
        <button class="icon-btn" data-act="back" aria-label="Back">${ICON.back}</button>
        <p class="topbar-title">Café profile</p>
        <span class="topbar-spacer"></span>
      </div>
      <div class="bleed">${thumb(c, 'thumb-hero')}</div>
      <div class="stack-sm">
        <h1>${esc(c.name)}</h1>
        <p class="muted small">${esc(c.area)}</p>
        ${mapBlock('map-cafe', `Map showing ${c.name}`, 'The map did not load here. The address below still works.')}
        <p class="small">${numify(c.address)}</p>
        <a class="maps-link" href="${esc(mapsUrl(c))}" target="_blank" rel="noreferrer">${ICON.pin}Open in Google Maps<span class="sr-only"> (opens in a new tab)</span></a>
      </div>
      <p class="label">Your rankings by purpose</p>
      <div class="scores3">${PURPOSES.map((p) => scoreCard(c, p)).join('')}</div>
      ${PURPOSES.some((p) => Store.standing(c.id, p)) ? `<button class="link-btn self-start" data-act="manage" data-id="${c.id}">Move or remove a ranking…</button>` : ''}
      <p class="label">What friends noted ${sampleTag()}</p>
      <div class="chips">${c.tags.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div>
      ${eventsHere(c)}
      ${friendsTake(c)}
      ${busyBar(c)}
      ${factsStrip(c)}
      ${floorPlan(c)}
      <div class="action-row">
        <button class="btn btn-ghost" data-act="toggle-save" data-id="${c.id}" aria-pressed="${Store.isSaved(c.id)}">${ICON.bookmark(Store.isSaved(c.id))}${Store.isSaved(c.id) ? 'Saved' : 'Save'}</button>
        <button class="btn btn-primary grow" data-act="rank" data-id="${c.id}">Rank this visit</button>
      </div>
    </section>`;
  }

  // ---------- Me (+ hidden demo menu) ----------
  function renderMe() {
    const recent = state.visits.slice(-5).reverse();
    const habit = Store.habitPurpose();
    return `<section class="screen">
      <div class="me-head">
        <button class="avatar-btn" data-act="avatar" aria-label="DJ, your profile picture"><span class="avatar avatar-lg study">DJ</span></button>
        <div><h1>Daniela J.</h1><p class="muted small">IIT · ranks for studying, social and quick stops</p></div>
      </div>
      <div class="stat-grid">${PURPOSES.map((p) => `
        <button class="stat" data-act="go-list" data-p="${p}">
          <span class="stat-label"><span class="dot ${p}"></span>${P[p].label}</span>
          <span class="stat-value">${Store.list(p).length}</span>
          <span class="muted small">${Store.needToUnlock(p) ? num(Store.needToUnlock(p)) + ' to unlock' : 'Scores on'}</span>
        </button>`).join('')}</div>
      <div class="card">
        <div class="card-head"><h2>Recent visits</h2></div>
        ${recent.length ? `<div class="chips">${recent.map((v) => {
            const c = v.cafeId && Store.cafe(v.cafeId);
            const extra = [c && esc(c.name), v.drink && esc(v.drink), v.wouldReturn && RETURN_NOTE[v.wouldReturn]].filter(Boolean).join(' · ');
            return `<span class="chip">${ICON.purpose(v.purpose)}${P[v.purpose].label}${extra ? ` · ${extra}` : ''}</span>`;
          }).join('')}</div>`
          : '<p class="muted small">No visits yet.</p>'}
        ${habit ? `<p class="small muted">Your last ${num(HABIT_RUN)} visits were all ${P[habit].label.toLowerCase()}, so new visits go straight to that list. You can change it each time.</p>` : ''}
        <button class="switch" role="switch" aria-checked="${state.alwaysAsk}" data-act="toggle-ask">
          <span class="switch-text"><span class="strong">Always ask what a visit was for</span>
            <span class="small muted">Off: after ${num(HABIT_RUN)} visits for the same purpose, we stop asking.</span></span>
          <span class="switch-track" aria-hidden="true"><span class="switch-knob"></span></span>
        </button>
      </div>
      <div class="card">
        <div class="card-head"><h2>Friends</h2>${sampleTag('Sample friends')}</div>
        <div class="chips">${DATA.friends.map((f) => `<span class="chip"><span class="avatar ${f.color}">${f.initials}</span>${esc(f.name)}</span>`).join('')}</div>
      </div>
      <p class="muted small center">Prototype · your rankings stay on this phone</p>
    </section>`;
  }

  // 5 taps on the avatar within 3 s opens the demo menu
  let avatarTaps = [];
  function avatarTap() {
    const now = Date.now();
    avatarTaps = avatarTaps.filter((t) => now - t < 3000).concat(now);
    if (avatarTaps.length >= 5) { avatarTaps = []; openDemoMenu(); }
  }

  // Bottom-sheet menus (demo reset, move/remove a ranking)
  let modalOpener = null;
  function closeModal({ refocusOpener = true } = {}) {
    $modal.innerHTML = '';
    if (!flow) setBackgroundInert(false);
    if (!refocusOpener) return;
    const key = modalOpener && focusKey(modalOpener);
    if (modalOpener && modalOpener !== document.body && document.contains(modalOpener)) modalOpener.focus();
    else if (!refocus(key)) focusHeading($view);
  }
  function openModal(titleId, inner) {
    modalOpener = document.activeElement;
    setBackgroundInert(true);
    $modal.innerHTML = `<div class="modal-bg" data-act="close-modal">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="${titleId}" data-stop>${inner}
        <button class="btn btn-ghost" data-act="close-modal">Cancel</button>
      </div></div>`;
    $modal.querySelector('.modal button').focus();
  }
  function openDemoMenu() {
    openModal('demo-title', `<h2 id="demo-title">Reset demo</h2>
      <p class="muted small">Clears everything on this phone and starts from:</p>
      ${Object.entries(DATA.presets).map(([k, ps]) => `<button class="preset" data-act="reset" data-k="${k}"><strong>${esc(ps.label)}</strong><span>${numify(ps.desc)}</span></button>`).join('')}`);
  }
  function openManage(cafeId) {
    const c = Store.cafe(cafeId);
    const rows = PURPOSES.map((p) => ({ p, s: Store.standing(cafeId, p) })).filter((x) => x.s);
    openModal('manage-title', `<h2 id="manage-title">${esc(c.name)}</h2>
      <p class="muted small">Fix a ranking. You can undo right after.</p>
      ${rows.map(({ p, s }) => `<div class="manage-row">
        <p class="strong inline-sm">${ICON.purpose(p)}${P[p].label} · ${num('#' + s.rank)} of ${num(s.of)}</p>
        <div class="chips">
          ${PURPOSES.filter((x) => x !== p).map((x) => `<button class="chip chip-btn" data-act="move" data-id="${cafeId}" data-p="${p}" data-k="${x}">Move to ${P[x].label}</button>`).join('')}
          <button class="chip chip-btn" data-act="remove" data-id="${cafeId}" data-p="${p}">Remove from ${P[p].label}</button>
        </div></div>`).join('')}`);
  }

  // =====================================================================
  // 5. CAFÉ PROFILE EXTRAS
  // =====================================================================

  // ---------- Events here (sample) ----------
  function eventsHere(c) {
    const list = upcoming((e) => e.cafeId === c.id);
    return `<section class="card" aria-labelledby="events-here-title">
      <div class="card-head"><h2 id="events-here-title">Events here</h2>${sampleTag('Sample events')}</div>
      ${list.length ? `<ul class="events">${list.map((e) => eventRow(e, { showCafe: false })).join('')}</ul>`
        : '<p class="small muted">Nothing announced here yet.</p>'}
    </section>`;
  }

  // ---------- Friends' Take ----------
  function friendsTake(c) {
    const rows = PURPOSES.map((p) => {
      const t = Store.friendTake(c.id, p);
      const label = `<span class="ft-label"><span class="dot ${p}" aria-hidden="true"></span>${P[p].label}</span>`;
      if (!t.n) return `<div class="ft-row">${label}<span class="muted small ft-none">No friends have ranked it for this yet</span></div>`;
      const range = t.split ? `<span class="ft-range" style="--from:${t.min * 10}%;--span:${(t.max - t.min) * 10}%" aria-hidden="true"></span>` : '';
      // When friends disagree, the range is the headline and we show who is high and low.
      if (t.split) {
        const hi = t.entries[0], lo = t.entries[t.entries.length - 1];
        return `<div class="ft-row">
          ${label}<span class="sr-only">: friends disagree, from ${t.min.toFixed(1)} to ${t.max.toFixed(1)}, average ${t.avg.toFixed(1)}.</span>
          <span class="ft-track"><span class="ft-fill ${p}" style="--value:${t.avg * 10}%"></span>${range}</span>
          <span class="ft-value range" aria-hidden="true">${t.min.toFixed(1)}–${t.max.toFixed(1)}</span>
        </div>
        <div class="ft-who"><span class="tag-split">Friends split · avg ${num(t.avg.toFixed(1))}</span>
          <span>${esc(hi.friend.name)} loves it (${num(hi.score.toFixed(1))})</span><span>${esc(lo.friend.name)} doesn't (${num(lo.score.toFixed(1))})</span></div>`;
      }
      return `<div class="ft-row">
          ${label}<span class="sr-only">: friends average ${t.avg.toFixed(1)} out of 10.</span>
          <span class="ft-track"><span class="ft-fill ${p}" style="--value:${t.avg * 10}%"></span></span>
          <span class="ft-value" aria-hidden="true">${t.avg.toFixed(1)}</span>
        </div>`;
    }).join('');
    // Everyone's score, folded away to keep the card short
    const everyone = PURPOSES.map((p) => {
      const t = Store.friendTake(c.id, p);
      return t.n ? `<li><span class="strong">${P[p].label}:</span> ${t.entries.map((e) => `<span class="nowrap"><span class="avatar ${e.friend.color}" aria-hidden="true">${e.friend.initials}</span>${esc(e.friend.name)} ${num(e.score.toFixed(1))}</span>`).join(' ')}</li>` : '';
    }).join('');
    const total = new Set(PURPOSES.flatMap((p) => Store.friendTake(c.id, p).entries.map((e) => e.friend.id))).size;
    return `<section class="card" aria-labelledby="ft-title">
      <div class="card-head"><h2 id="ft-title">Friends' take</h2>${sampleTag('Sample friends')}</div>
      <p class="muted small card-intro">Averaged from ${plural(total, 'friend')}' own rankings, one score per purpose.</p>
      ${rows}
      <details class="disclosure"><summary>See each friend's score${ICON.chevron}</summary><ul class="friend-list">${everyone}</ul></details>
    </section>`;
  }

  // ---------- Busy bar: height = how busy, color = main reason ----------
  const busySelected = {};   // cafeId -> hour the user tapped
  const busyWord = (l) => (l < 25 ? 'Quiet' : l < 50 ? 'A few people' : l < 75 ? 'Busy' : 'Packed');
  const mainReason = (mix) => PURPOSES.reduce((a, b) => (mix[b] > mix[a] ? b : a), 'study');
  // What the hour means for you, by why most people are there
  const ADVICE = {
    study:  { quiet: 'Easy to find a seat near an outlet', steady: 'Good for focus', busy: 'Good focus energy, but seats and outlets go fast' },
    social: { quiet: 'Relaxed for a chat', steady: 'Better for meeting than focus', busy: 'Better for meeting than focus' },
    grab:   { quiet: 'In and out in a few minutes', steady: 'Short line', busy: 'Expect a line at the counter' }
  };
  const busyBand = (l) => (l < 34 ? 'quiet' : l < 67 ? 'steady' : 'busy');
  const advice = (d) => ADVICE[mainReason(d.mix)][busyBand(d.level)];

  function busyAnnouncement(cafeId) {
    const el = document.getElementById('busy-detail-' + cafeId);
    if (el) announce(el.textContent.replace(/\s+/g, ' ').trim());
  }

  function busyBar(c) {
    const hours = DATA.busyness[c.id];
    const peak = hours.reduce((a, b) => (b.level > a.level ? b : a));
    const selH = busySelected[c.id] ?? peak.hour;   // no "now": the data isn't live
    const sel = hours.find((d) => d.hour === selH);
    const first = hours[0].hour;

    const isFirst = selH === hours[0].hour, isLast = selH === hours[hours.length - 1].hour;

    // Bars are a tap shortcut for pointer users (each is narrower than a
    // finger). Keyboard and screen-reader users get the full-size Earlier/Later buttons
    // and the full hour-by-hour text list below.
    const bars = hours.map((d) => {
      const m = mainReason(d.mix);
      return `<button tabindex="-1" aria-pressed="${d.hour === selH}" data-act="busy-hour" data-id="${c.id}" data-h="${d.hour}">
          <span class="busy-bar ${m}" style="--level:${d.level}%"></span></button>`;
    }).join('');
    // one purpose icon under each bar, so the reason isn't shown by color alone
    const icons = hours.map((d) => `<span>${ICON.purpose(mainReason(d.mix), 'icon-xs')}</span>`).join('');
    const hourText = (d) => `${hourLabel(d.hour)}: ${busyWord(d.level)}, mostly ${REASON[mainReason(d.mix)]}. ${advice(d)} (${PURPOSES.map((p) => `${d.mix[p]}% ${REASON[p]}`).join(', ')})`;

    return `<section class="card" aria-labelledby="busy-title">
      <div class="card-head"><h2 id="busy-title">How busy, and why</h2>${sampleTag()}</div>
      <p class="muted small card-intro">A typical day. The real app would build this from check-ins.</p>
      <div aria-hidden="true">
        <div class="busy">${bars}</div>
        <div class="busy-icons">${icons}</div>
        <div class="busy-axis">${[7, 11, 15, 19].map((h) => `<span style="--col:${h - first + 1}">${hourLabel(h)}</span>`).join('')}</div>
      </div>
      <div class="busy-step">
        <button class="icon-btn" data-act="busy-step" data-id="${c.id}" data-dir="-1" aria-label="Earlier hour"${isFirst ? ' aria-disabled="true"' : ''}>${ICON.earlier}</button>
        <div class="busy-detail" id="busy-detail-${c.id}"><strong>${num(hourLabel(sel.hour))} · ${busyWord(sel.level)}</strong>, mostly ${REASON[mainReason(sel.mix)]}.<br>
          <span class="busy-advice">${advice(sel)}.</span><br>
          <span class="muted">${PURPOSES.map((p) => `${num(sel.mix[p] + '%')} ${REASON[p]}`).join(' · ')}</span></div>
        <button class="icon-btn" data-act="busy-step" data-id="${c.id}" data-dir="1" aria-label="Later hour"${isLast ? ' aria-disabled="true"' : ''}>${ICON.later}</button>
      </div>
      <div class="legend" aria-hidden="true">${PURPOSES.map((p) => `<span>${ICON.purpose(p)}${P[p].label}</span>`).join('')}</div>
      <div class="sr-only" data-busy-summary>
        <p>Sample data. On a typical day it's busiest at ${hourLabel(peak.hour)}, mostly ${REASON[mainReason(peak.mix)]}. Hour by hour:</p>
        <ul>${hours.map((d) => `<li>${hourText(d)}</li>`).join('')}</ul>
      </div>
    </section>`;
  }

  // ---------- Facts strip (sample): outlets / seats / noise ----------
  function factsStrip(c) {
    const { seats, outlets } = planCounts(c.layout);
    return `<section class="stack-md" aria-labelledby="facts-title">
      <div class="card-head"><h2 id="facts-title">At a glance</h2>${sampleTag()}</div>
      <dl class="facts">
        <div><dt>Outlets</dt><dd>${num(outlets)}</dd></div>
        <div><dt>Seats</dt><dd>About ${num(seats)}</dd></div>
        <div><dt>Noise</dt><dd>${NOISE[c.noise]}</dd></div>
      </dl>
    </section>`;
  }

  // ---------- Floor plan ----------
  // Shapes are drawn on the 300 x 220 grid used in data.json; colors and
  // stroke widths come from the .plan-* classes in styles.css.
  function floorPlan(c) {
    const { seats, outlets } = planCounts(c.layout);
    const seat = (x, y) => `<circle class="plan-seat" cx="${x}" cy="${y}" r="5"/>`;
    const draw = {
      window: (it) => `<rect class="plan-window" x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}"/>`,
      table2: (it) => { return seat(it.x + 13, it.y - 2) + seat(it.x + 13, it.y + 30) + `<rect class="plan-furniture" x="${it.x}" y="${it.y + 4}" width="26" height="20" rx="3"/>`; },
      table4: (it) => { return seat(it.x + 12, it.y - 3) + seat(it.x + 34, it.y - 3) + seat(it.x + 12, it.y + 33) + seat(it.x + 34, it.y + 33) + `<rect class="plan-furniture" x="${it.x}" y="${it.y + 3}" width="46" height="24" rx="3"/>`; },
      bar: (it) => {
        let s = `<rect class="plan-furniture" x="${it.x}" y="${it.y}" width="${it.n * 22}" height="9" rx="2"/>`;
        for (let i = 0; i < it.n; i++) s += seat(it.x + 11 + i * 22, it.y + 19);
        return s;
      },
      sofa: (it) => { return `<rect class="plan-furniture" x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" rx="8"/><rect class="plan-cushion" x="${it.x + 5}" y="${it.y + 5}" width="${it.w - 10}" height="${it.h - 14}" rx="5"/>`; },
      counter: (it) => `<rect class="plan-counter" x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" rx="4"/><text class="plan-text" x="${it.x + it.w / 2}" y="${it.y + it.h / 2 + 4}" text-anchor="middle">${esc(it.label)}</text>`,
      outlet: (it) => { return `<circle class="plan-key" cx="${it.x}" cy="${it.y}" r="8"/><path class="plan-key-mark" d="M${it.x + 1} ${it.y - 5}l-4 6h3l-1 4 4-6h-3z"/>`; },
      restroom: (it) => `<rect class="plan-key" x="${it.x - 12}" y="${it.y - 12}" width="28" height="24" rx="5"/><text class="plan-key-text" x="${it.x + 2}" y="${it.y + 4}" text-anchor="middle">WC</text>`,
      door: (it) => `<rect class="plan-door" x="${it.x}" y="214" width="${it.w}" height="6"/><text class="plan-text" x="${it.x + it.w / 2}" y="208" text-anchor="middle">Entry</text>`
    };
    const items = DATA.floorPlans[c.layout];
    const shapes = items.map((it) => draw[it.k](it)).join('');

    // Text version of the map for screen readers. The entry is at the
    // bottom of every plan, so "front" = near the entry.
    const where = (it) => {
      const x = it.x + (it.w || 0) / 2, y = it.y + (it.h || 0) / 2;
      const row = y < 80 ? 'back' : y < 150 ? 'middle' : 'front';
      const col = x < 100 ? 'left' : x < 200 ? 'center' : 'right';
      return row === 'middle' && col === 'center' ? 'center of the room' : `${row} ${col}`;
    };
    const spots = (k) => items.filter((it) => it.k === k).map(where);
    const planText = `Entry at the front. Outlets (${outlets}): ${spots('outlet').join(', ')}. Restroom: ${spots('restroom').join(', ')}. ` +
      `Order counter: ${spots('counter').join(', ')}. Windows: ${spots('window').join(', ') || 'none'}. About ${seats} seats.`;

    return `<section class="card" aria-labelledby="plan-title">
      <div class="card-head"><h2 id="plan-title">Where to sit</h2>${sampleTag('Sample layout')}</div>
      <svg class="plan" viewBox="-6 -6 312 232" role="img" aria-label="Top-down floor plan of ${esc(c.name)}: about ${seats} seats, ${outlets} outlets, one restroom" aria-describedby="plan-desc-${c.id}">
        <rect class="plan-room" x="0" y="0" width="300" height="220" rx="6"/>${shapes}</svg>
      <p class="sr-only" id="plan-desc-${c.id}">${esc(planText)}</p>
      <div class="legend" aria-hidden="true">
        <span><span class="key-outlet">${ICON.bolt}</span>Outlet · ${num(outlets)}</span>
        <span><span class="key-wc">WC</span>Restroom</span>
        <span><span class="key-seat"></span>Seating · about ${num(seats)}</span>
      </div>
      <p class="owner-note">${ICON.pencil}Sample layout. In the real app, the café owner keeps this up to date when they move tables or outlets.</p>
    </section>`;
  }

  // =====================================================================
  // 6. RANK FLOW
  // pick a café → what was it for + how was it → compare → back on the
  // list with a "just placed" banner (no separate result screen)
  // =====================================================================
  let flow = null;
  let flowOpener = null;   // element to return focus to when the sheet closes

  // second: optional extra purpose for the café just placed
  // moveFrom: moving a café from one list to another (from the café profile)
  function openFlow({ cafeId, purpose, second = false, ranked = [], moveFrom = null } = {}) {
    flowOpener = { el: document.activeElement, key: focusKey(document.activeElement) };
    if (!second) justPlaced = null;
    const habit = second || moveFrom ? null : Store.habitPurpose();
    flow = {
      step: cafeId ? 'visit' : 'pick',
      cafeId: cafeId || null,
      purpose: purpose || habit || null,
      autoPurpose: !purpose && !!habit,   // one-way user: skip the "why" question
      showPicker: !!purpose || !habit,
      fromPick: false, feel: null, session: null,
      ranked, second, moveFrom, query: ''
    };
    renderFlow();
  }

  function closeFlow(thenHash) {
    flow = null; $overlay.innerHTML = ''; document.body.style.overflow = '';
    if (!$modal.innerHTML) setBackgroundInert(false);
    if (thenHash) { focusHeadingNext = true; go(thenHash); return; }
    render();
    const o = flowOpener; flowOpener = null;
    if (o && o.el && document.contains(o.el)) o.el.focus();
    else if (!(o && refocus(o.key))) focusHeading($view);
  }

  function focusHeading(scope) {
    const h = scope.querySelector('h1');
    if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
  }

  // New step (or a new comparison): focus its h1 so screen readers read it.
  // Same step re-drawn (e.g. a purpose picked): keep focus on the same control.
  function renderFlow() {
    const key = focusKey(document.activeElement);
    const newStep = flow.renderedStep !== flow.step || flow.newQuestion;
    document.body.style.overflow = 'hidden';
    setBackgroundInert(true);
    const steps = { pick: flowPick, visit: flowVisit, compare: flowCompare };
    $overlay.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="Rank a visit">${steps[flow.step]()}</div>`;
    $overlay.querySelector('.sheet').scrollTop = 0;
    if (newStep || !refocus(key)) focusHeading($overlay);
    flow.renderedStep = flow.step;
    flow.newQuestion = false;
  }

  function flowHeader(title, backAct) {
    return `<div class="topbar">
      <button class="icon-btn" data-act="${backAct || 'close-flow'}" aria-label="${backAct ? 'Back' : 'Close'}">${backAct ? ICON.back : ICON.close}</button>
      <p class="topbar-title">${title}</p><span class="topbar-spacer"></span></div>`;
  }

  // Cafés you've been to come first (most recently ranked on top), then the rest A–Z.
  function flowPick() {
    const q = flow.query.trim().toLowerCase();
    const match = (c) => !q || c.name.toLowerCase().includes(q) || c.area.toLowerCase().includes(q);
    const inLists = (c) => PURPOSES.filter((p) => Store.list(p).some((e) => e.cafeId === c.id));
    const recency = (c) => { const i = state.recent.indexOf(c.id); return i === -1 ? Infinity : i; };
    const cafes = DATA.cafes.filter(match);
    const been = cafes.filter((c) => inLists(c).length).sort((a, b) => recency(a) - recency(b) || a.name.localeCompare(b.name));
    const fresh = cafes.filter((c) => !inLists(c).length).sort((a, b) => a.name.localeCompare(b.name));
    const row = (c) => {
      const lists = inLists(c);
      return `<button class="row" data-act="pick-cafe" data-id="${c.id}">${thumb(c)}
        <span class="row-body"><span class="row-name">${esc(c.name)}</span><span class="row-sub">${esc(c.area)}</span></span>
        <span class="dot-row">${lists.map((p) => ICON.purpose(p)).join('')}${lists.length ? `<span class="sr-only">, already in ${lists.map((p) => P[p].label).join(' and ')}</span>` : ''}</span></button>`;
    };
    const group = (title, list) => list.length ? `<h2 class="label">${title}</h2><div class="rows">${list.map(row).join('')}</div>` : '';
    return `<div class="screen">
      ${flowHeader('Rank a visit')}
      <h1>Where did you go?</h1>
      <label class="search">${ICON.search}<input id="cafe-q" data-act="search" type="search" placeholder="Search cafés" aria-label="Search cafés" value="${esc(flow.query)}" autocomplete="off"></label>
      ${cafes.length ? group("You've been", been) + group('New to you', fresh)
        : `<div class="empty">
            <h2>No café called “${esc(flow.query.trim())}”</h2>
            <p class="muted small">This demo has ${num(DATA.cafes.length)} cafés. In the real app you could add a new one here.</p>
            <button class="btn btn-ghost" data-act="clear-search">Clear search</button>
          </div>`}
    </div>`;
  }

  function flowVisit() {
    const c = Store.cafe(flow.cafeId);
    const p = flow.purpose;
    let purposeBlock;
    if (flow.autoPurpose && !flow.showPicker) {
      purposeBlock = `<div class="habit ${p}" role="note">
        <p><strong>Adding to ${P[p].label}.</strong> Your last ${num(HABIT_RUN)} visits were all ${P[p].label.toLowerCase()}, so we skipped the question.</p>
        <button class="link-btn" data-act="show-picker">Change</button></div>`;
    } else {
      const options = flow.second ? PURPOSES.filter((x) => !flow.ranked.includes(x))
        : flow.moveFrom ? PURPOSES.filter((x) => x !== flow.moveFrom) : PURPOSES;
      const title = flow.second ? 'Also rank it for' : flow.moveFrom ? `Move from ${P[flow.moveFrom].label} to` : 'What was this visit for?';
      purposeBlock = `<p class="label" id="purpose-label">${title}</p>
        <div class="ptabs ${options.length < 3 ? 'ptabs-' + options.length : ''}" role="group" aria-labelledby="purpose-label">
          ${options.map((x) => `<button class="ptab ${x}" aria-pressed="${x === p}" data-act="pick-purpose" data-p="${x}"><span class="ptab-label">${x === p ? ICON.check : ''}${P[x].label}</span></button>`).join('')}
        </div>`;
    }
    const existing = p ? Store.standing(c.id, p) : null;
    const feelBlock = p
      ? `<p class="label" id="feel-label">How was it ${P[p].for}?</p>
        <div class="feel" role="group" aria-labelledby="feel-label">${FEELS.map((f) => `<button data-act="pick-feel" data-f="${f.id}"><span class="face">${ICON.face(f.mouth)}</span>${f.label}</button>`).join('')}</div>
        ${existing ? `<p class="muted small">Already ${num('#' + existing.rank)} in your ${P[p].label} list. This visit re-ranks it.</p>` : ''}`
      : '<p class="muted small">Pick one, then say how it was.</p>';
    const back = flow.fromPick ? 'back-pick' : null;
    const header = flow.second ? 'Rank another purpose' : flow.moveFrom ? 'Move a ranking' : 'This visit';
    return `<div class="screen">
      ${flowHeader(header, back)}
      <div class="inline">${thumb(c)}<div><h1>${esc(c.name)}</h1><p class="muted small">${esc(c.area)}</p></div></div>
      ${purposeBlock}
      ${feelBlock}
    </div>`;
  }

  function flowCompare() {
    const s = flow.session;
    const p = flow.purpose;
    const me = Store.cafe(flow.cafeId);
    const other = Store.cafe(s.others[s.pivot].cafeId);
    const est = Math.max(s.estimate, s.asked + 1);
    const pct = Math.max(Math.round((s.asked / est) * 100), 8);
    return `<div class="screen">
      ${flowHeader('Rank ' + esc(me.name), 'back-visit')}
      <div class="inline">
        <button class="purpose-pill" data-act="change-purpose" aria-label="${P[p].label}, change purpose">${ICON.purpose(p)}${P[p].label}${ICON.chevron}</button>
        <span class="grow"></span><span class="muted small">${num(s.asked + 1)} of ${num('~' + est)}</span>
      </div>
      <div class="progress" aria-hidden="true"><div class="progress-fill ${p}" style="--progress:${pct}%"></div></div>
      <h1 class="question">Which was better ${P[p].for}?</h1>
      <div class="versus">
        <button class="vcard mine ${p}" data-act="answer" data-a="new">${thumb(me, 'thumb-compare')}
          <span class="vcard-meta"><strong class="vcard-name">${esc(me.name)}</strong><span class="vcard-fact">${decidingFact(me, p)}</span><span>This visit</span></span></button>
        <button class="vcard" data-act="answer" data-a="old">${thumb(other, 'thumb-compare')}
          <span class="vcard-meta"><strong class="vcard-name">${esc(other.name)}</strong><span class="vcard-fact">${decidingFact(other, p)}</span><span>Your ${num('#' + (s.pivot + 1))} ${P[p].for}</span></span></button>
      </div>
      <p class="muted small center">or</p>
      <div class="two">
        <button class="btn btn-ghost" data-act="answer" data-a="tie">Too close to call</button>
        <button class="btn btn-ghost" data-act="answer" data-a="skip">${P[p].skip}</button>
      </div>
      <p class="muted small center">Only comparing with your ${P[p].plural}. ${sampleTag('Sample facts')}</p>
    </div>`;
  }

  function startCompare() {
    flow.session = Store.startSession(flow.cafeId, flow.purpose, flow.feel);
    if (Store.sessionDone(flow.session)) commitFlow();
    else { flow.step = 'compare'; renderFlow(); }
  }

  // Save, then go straight back to the list with the "just placed" banner.
  function commitFlow() {
    const p = flow.purpose, cafeId = flow.cafeId;
    const undo = Store.snapshot();
    const habitBefore = Store.habitPurpose();
    const r = Store.commit(flow.session, !flow.second && !flow.moveFrom);   // only real visits count toward the habit
    if (flow.moveFrom) Store.remove(cafeId, flow.moveFrom);
    const habitAfter = Store.habitPurpose();
    const habitNote = !habitBefore && habitAfter
      ? `Your last ${HABIT_RUN} visits were all ${P[p].label.toLowerCase()}, so next time we'll skip the "what for" question.`
      : habitBefore && !habitAfter ? 'Back to asking what each visit was for.' : '';
    const realVisit = !flow.second && !flow.moveFrom;
    justPlaced = { ...r, cafeId, purpose: p, undo, habitNote, moved: flow.moveFrom, ranked: [...new Set([...flow.ranked, p])],
      visitId: realVisit ? state.visits[state.visits.length - 1].id : null, drinkOpen: false };
    announce(`${Store.cafe(cafeId).name} placed number ${r.rank} ${P[p].for}, out of ${r.of}. ` +
      (r.justUnlocked ? `Scores unlocked for ${P[p].label}.` : r.unlocked ? `Score ${r.score.toFixed(1)}.` : `${Store.needToUnlock(p)} more to unlock scores.`) +
      (habitNote ? ' ' + habitNote : ''));
    pendingFocusId = 'placed-title';
    closeFlow('#lists-' + p);
  }

  // =====================================================================
  // 7. EVENTS
  // =====================================================================
  const actions = {
    // navigation
    'list-tab': (t) => go('#lists-' + t.dataset.p),
    'explore-tab': (t) => go('#explore-' + t.dataset.p),
    'open-cafe': (t) => go('#cafe-' + t.dataset.id),
    'go-list': (t) => go('#lists-' + t.dataset.p),
    'back': () => { if (prevRoute && prevRoute.name !== 'cafe') history.back(); else go('#lists'); },
    'avatar': avatarTap,
    'busy-hour': (t) => { busySelected[t.dataset.id] = Number(t.dataset.h); const y = window.scrollY; render(); window.scrollTo(0, y); busyAnnouncement(t.dataset.id); },
    'busy-step': (t) => {
      if (t.getAttribute('aria-disabled') === 'true') return;
      const hours = DATA.busyness[t.dataset.id].map((d) => d.hour);
      const cur = document.querySelector(`[data-act=busy-hour][data-id="${t.dataset.id}"][aria-pressed=true]`);
      const i = hours.indexOf(Number(cur.dataset.h)) + Number(t.dataset.dir);
      busySelected[t.dataset.id] = hours[Math.max(0, Math.min(hours.length - 1, i))];
      const y = window.scrollY; render(); window.scrollTo(0, y); busyAnnouncement(t.dataset.id);
    },

    // menus
    'close-modal': () => closeModal(),
    'reset': (t) => {
      Store.reset(t.dataset.k);
      $modal.innerHTML = ''; modalOpener = null; flowOpener = null; justPlaced = null;
      toast('Demo reset: ' + DATA.presets[t.dataset.k].label);
      closeFlow('#lists-study');
    },

    // rank flow
    'rank': (t, e) => { e.preventDefault(); openFlow({ cafeId: t.dataset.id, purpose: t.dataset.p }); },
    'close-flow': () => closeFlow(),
    'clear-search': () => { flow.query = ''; renderFlow(); document.getElementById('cafe-q').focus(); },
    'clear-explore-search': () => { exploreQuery = ''; render(); document.getElementById('explore-q').focus(); announce(`Showing all ${DATA.cafes.length} cafés.`); },
    'pick-cafe': (t) => { flow.cafeId = t.dataset.id; flow.fromPick = true; flow.step = 'visit'; renderFlow(); },
    'back-pick': () => { flow.step = 'pick'; flow.cafeId = null; renderFlow(); },
    'show-picker': () => { flow.showPicker = true; renderFlow(); },
    'pick-purpose': (t) => { flow.purpose = t.dataset.p; flow.autoPurpose = false; renderFlow(); },
    'pick-feel': (t) => { flow.feel = t.dataset.f; startCompare(); },
    'back-visit': () => { flow.step = 'visit'; renderFlow(); },
    'change-purpose': () => { flow.step = 'visit'; flow.showPicker = true; renderFlow(); },
    'answer': (t) => { Store.answer(flow.session, t.dataset.a); if (Store.sessionDone(flow.session)) commitFlow(); else { flow.newQuestion = true; renderFlow(); } },

    // after placing: optional second purpose, undo, dismiss
    'also': (t) => openFlow({ cafeId: justPlaced.cafeId, purpose: t.dataset.p, second: true, ranked: justPlaced.ranked }),
    'undo-placed': () => {
      const name = Store.cafe(justPlaced.cafeId).name;
      Store.restore(justPlaced.undo); justPlaced = null;
      render(); focusHeading($view); announce(`Undone. ${name} is back where it was.`); toast('Undone');
    },
    'drink-chip': (t) => {
      const v = Store.updateVisit(justPlaced.visitId, { drink: t.dataset.k });
      justPlaced.drinkOpen = true; render(); announce(`Saved your drink: ${v.drink}.`);
    },
    'would-return': (t) => {
      const v = state.visits.find((x) => x.id === justPlaced.visitId);
      const next = v.wouldReturn === t.dataset.k ? null : t.dataset.k;   // tap again to clear
      Store.updateVisit(v.id, { wouldReturn: next });
      justPlaced.drinkOpen = true; render(); announce(next ? `Would return: ${RETURN[next]}.` : 'Cleared would return.');
    },
    'toggle-save': (t) => {
      const c = Store.cafe(t.dataset.id);
      const undo = Store.snapshot();
      const fromSavedView = route.name === 'lists' && route.purpose === 'saved';
      const now = Store.toggleSaved(c.id);
      if (fromSavedView && !now) pendingFocusId = 'tab-saved';   // the row is gone; land on the tab
      render();
      if (fromSavedView && !now) toast(`Removed ${c.name} from Saved`, undo);
      announce(now ? `Saved ${c.name}.` : `Removed ${c.name} from Saved.`);
    },
    'events-kind': (t) => go(t.dataset.k === 'all' ? '#events' : '#events-' + t.dataset.k),
    'dismiss-placed': () => { justPlaced = null; render(); focusHeading($view); },
    'undo-toast': () => { if (toastUndo) { Store.restore(toastUndo); toast('Undone'); announce('Undone.'); render(); } },
    'dismiss-tip': () => { Store.set('tipSeen', true); render(); focusHeading($view); },
    'toggle-ask': () => { Store.set('alwaysAsk', !state.alwaysAsk); render(); },

    // café profile: move or remove a ranking
    'manage': (t) => openManage(t.dataset.id),
    'move': (t) => { closeModal({ refocusOpener: false }); openFlow({ cafeId: t.dataset.id, purpose: t.dataset.k, moveFrom: t.dataset.p }); },
    'remove': (t) => {
      const undo = Store.snapshot();
      Store.remove(t.dataset.id, t.dataset.p);
      closeModal();
      render();
      toast(`Removed ${Store.cafe(t.dataset.id).name} from ${P[t.dataset.p].label}`, undo);
      announce(`Removed from ${P[t.dataset.p].label}. Undo is available for a few seconds.`);
    }
  };

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-act]');
    if (!t) return;
    if (t.classList.contains('modal-bg') && e.target.closest('[data-stop]')) return;   // click inside the menu card
    const fn = actions[t.dataset.act];
    if (fn) fn(t, e);
  });

  // Search boxes re-render as you type; put focus and the caret back afterwards.
  let searchAnnounceTimer;
  document.addEventListener('input', (e) => {
    const id = e.target.id;
    if (id !== 'cafe-q' && id !== 'explore-q') return;
    const pos = e.target.selectionStart;
    if (id === 'cafe-q') {
      if (!flow) return;
      flow.query = e.target.value;
      renderFlow();
    } else {
      exploreQuery = e.target.value;
      render();
      clearTimeout(searchAnnounceTimer);   // one announcement after typing pauses
      searchAnnounceTimer = setTimeout(() => {
        const n = DATA.cafes.filter((c) => matchesQuery(c, exploreQuery.trim().toLowerCase())).length;
        announce(n ? `${n} ${n === 1 ? 'café' : 'cafés'} match.` : 'No cafés match.');
      }, 600);
    }
    const input = document.getElementById(id);
    input.focus(); input.setSelectionRange(pos, pos);
  });

  // Drink field saves as you type (no re-render, so the caret never jumps)
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'drink-q' || !justPlaced || !justPlaced.visitId) return;
    Store.updateVisit(justPlaced.visitId, { drink: e.target.value.slice(0, 60) || null });
  });
  // Remember whether the drink section is open, so re-renders keep it open
  document.addEventListener('toggle', (e) => {
    if (e.target.classList && e.target.classList.contains('drink-details') && justPlaced) justPlaced.drinkOpen = e.target.open;
  }, true);

  document.addEventListener('keydown', (e) => {
    // Arrow keys move between the Lists tabs (WAI-ARIA tabs pattern)
    if (e.target.matches && e.target.matches('[role=tab]') && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      const n = LIST_TABS.length, i = LIST_TABS.indexOf(e.target.dataset.p);
      const next = { ArrowLeft: (i + n - 1) % n, ArrowRight: (i + 1) % n, Home: 0, End: n - 1 }[e.key];
      pendingFocusId = 'tab-' + LIST_TABS[next];
      go('#lists-' + LIST_TABS[next]);
      return;
    }
    if (e.key !== 'Escape') return;
    if ($modal.innerHTML) closeModal();
    else if (flow) closeFlow();
  });

  window.addEventListener('hashchange', () => {
    prevRoute = route;
    route = parseHash();
    const sameScreen = prevRoute.name === route.name && prevRoute.id === route.id;   // e.g. switching a tab or an events filter
    render({ moveFocus: !sameScreen });
    window.scrollTo(0, 0);
  });

  // start
  Store.load();
  route = parseHash();
  render();
})();
