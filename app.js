/* =====================================================================
   app.js: all app behavior, no styling values (those live in styles.css).
   Sections:
     1. Boot: load the demo data from data.json
     2. Store: localStorage state, the ranking engine, people, journal
     3. Helpers: vocabulary, icons, escaping, map
     4. Router + screens: Explore, My spots, Events, café profile (three
        parts), Me (+ Game mode), Friends, profiles
     5. Café profile parts: your photos + journal (one photo store, shared
        with the Drink diary), the privacy gate, friends' experiences, upload
        sheet, photo viewer, at a glance, events, busy chart, where to sit
     6. Rank flow: pick → visit → compare → back on the list or café
     7. Events: one click handler (data-act → actions), inputs, router
   Data on this device: localStorage cafeRank.v2 (state) and
   cafeRank.cafePhotos.v1 (your photos). Demo accounts live in data.json.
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
  const DEFAULT_FRIENDS = ['maya', 'jordan', 'priya', 'leo'];   // demo accounts you start out friends with
  const ME = { username: 'demo.student', name: 'Demo student' };   // this device's user (no accounts in the prototype)
  const ME_USER = { id: 'me', ...ME, area: 'IIT · Bronzeville', bio: 'Ranking every café between class and the Green Line.', drink: 'Matcha latte' };

  // A visit is a record, oldest first: { id, cafeId, purpose, at, drink, wouldReturn }.
  // Older saves stored just the purpose string; upgrade those in place.
  const upgradeVisit = (v, i) => (typeof v === 'string'
    ? { id: 'old' + i, cafeId: null, purpose: v, at: null, drink: null, wouldReturn: null }
    : { drink: null, wouldReturn: null, cafeId: null, ...v, at: typeof v.at === 'string' ? new Date(v.at).getTime() : (v.at ?? null), id: v.id || 'old' + i });
  // "2026-12-05" for a timestamp or a Date, in local time
  const ymdOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const newVisitId = () => 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  const Store = {
    load() {
      try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
        if (saved && saved.v === 1 && saved.lists) {
          state = { recent: [], alwaysAsk: false, tipSeen: false, saved: [], gameMode: false, notes: {},
            friends: DEFAULT_FRIENDS.slice(), requests: { incoming: ['nia'], outgoing: [] }, ...saved };
          state.visits = (state.visits || []).map(upgradeVisit);
          Object.values(state.notes).forEach((list) => list.forEach((n) => { n.labels = n.labels || []; n.visibility = n.visibility || 'private'; }));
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
        recent: [], alwaysAsk: false, tipSeen: false, saved: [], gameMode: false, notes: {},
        friends: (preset.friends || DEFAULT_FRIENDS).slice(), requests: { incoming: (preset.incoming || []).slice(), outgoing: [] } };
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
    snapshot: () => structuredClone({ lists: state.lists, visits: state.visits, recent: state.recent, lastRanked: state.lastRanked, saved: state.saved,
      friends: state.friends, requests: state.requests, notes: state.notes }),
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

    // ---------- People (demo accounts; your friends list is real and saved) ----------
    user: (id) => (id === 'me' ? ME_USER : DATA.users.find((u) => u.id === id)),
    relation(id) {
      if (id === 'me') return 'self';
      if (state.friends.includes(id)) return 'friend';
      if (state.requests.outgoing.includes(id)) return 'outgoing';
      if (state.requests.incoming.includes(id)) return 'incoming';
      return 'none';
    },
    // Search by username (or name). "@" is optional. Best matches first.
    findUsers(q) {
      q = q.trim().toLowerCase().replace(/^@/, '');
      if (!q) return [];
      const rank = (u) => (u.username.startsWith(q) ? 0 : u.username.includes(q) ? 1 : 2);
      return DATA.users.filter((u) => u.username.includes(q) || u.name.toLowerCase().includes(q))
        .sort((a, b) => rank(a) - rank(b) || a.username.localeCompare(b.username));
    },
    sendRequest(id) { if (Store.relation(id) === 'none') { state.requests.outgoing.push(id); Store.save(); } },
    cancelRequest(id) { state.requests.outgoing = state.requests.outgoing.filter((x) => x !== id); Store.save(); },
    acceptRequest(id) {
      state.requests.incoming = state.requests.incoming.filter((x) => x !== id);
      state.requests.outgoing = state.requests.outgoing.filter((x) => x !== id);
      if (!state.friends.includes(id)) state.friends.push(id);
      Store.save();
    },
    declineRequest(id) { state.requests.incoming = state.requests.incoming.filter((x) => x !== id); Store.save(); },
    removeFriend(id) { state.friends = state.friends.filter((x) => x !== id); Store.save(); },
    // A friend's own scores (sample) for every café they've ranked
    userScores(id) {
      const out = [];
      Object.entries(DATA.friendScores).forEach(([cafeId, byP]) => PURPOSES.forEach((p) => {
        if (byP[p] && byP[p][id] != null) out.push({ cafeId, purpose: p, score: byP[p][id] });
      }));
      return out;
    },
    userScore: (id, cafeId, p) => (((DATA.friendScores[cafeId] || {})[p] || {})[id] ?? null),

    // ---------- Journal: your notes per café ----------
    notes: (cafeId) => (state.notes[cafeId] || []).slice()
      .sort((a, b) => (b.date || ymdOf(b.created)).localeCompare(a.date || ymdOf(a.created)) || b.created - a.created),
    // A note: { id, text, date, labels (premade), visibility ('private' | 'public'), created, updated }
    saveNote(cafeId, { id, text, date, labels = [], visibility = 'private' }) {
      const list = state.notes[cafeId] = state.notes[cafeId] || [];
      const now = Date.now();
      const old = id && list.find((n) => n.id === id);
      if (old) Object.assign(old, { text, date: date || null, labels, visibility, updated: now });
      else list.push({ id: 'n' + now.toString(36) + Math.random().toString(36).slice(2, 5), text, date: date || null, labels, visibility, created: now, updated: null });
      Store.save();
      return old ? old.id : list[list.length - 1].id;
    },
    setNoteVisibility(cafeId, ids, visibility) {
      (state.notes[cafeId] || []).forEach((n) => { if (ids.includes(n.id)) n.visibility = visibility; });
      Store.save();
    },
    noteById: (cafeId, id) => (state.notes[cafeId] || []).find((n) => n.id === id),
    deleteNote(cafeId, id) {
      state.notes[cafeId] = (state.notes[cafeId] || []).filter((n) => n.id !== id);
      if (!state.notes[cafeId].length) delete state.notes[cafeId];
      Store.save();
    },

    // Friends' average per purpose, and whether they disagree. Only people
    // who are your friends count, so adding or removing a friend changes it.
    friendTake(cafeId, purpose) {
      const scores = (DATA.friendScores[cafeId] || {})[purpose] || {};
      const entries = Object.keys(scores).filter((fid) => state.friends.includes(fid))
        .map((fid) => ({ friend: Store.user(fid), score: scores[fid] }))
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
  const DRINKS = ['Matcha latte', 'Latte', 'Cold brew', 'Drip coffee', 'Tea'];
  const RETURN = { yes: 'Yes', maybe: 'Maybe', no: 'No' };
  const RETURN_NOTE = { yes: 'would return', maybe: 'maybe back', no: "wouldn't return" };
  const LIST_TABS = ['study', 'social', 'grab', 'saved'];   // My spots tabs, in arrow-key order
  // Event kinds: label + icon, so a kind is never shown by color alone
  const KINDS = {
    popup:    { label: 'Pop-up',        icon: '<path d="M4 9h16l-1.5-4h-13z"/><path d="M5 9v10h14V9"/><path d="M10 19v-5h4v5"/>' },
    music:    { label: 'Live music',    icon: '<path d="M9 18V6l10-2v12"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="16" r="2"/>' },
    meetup:   { label: 'Meetup',        icon: '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 19c.8-3 3-5 6-5s5.2 2 6 5"/><path d="M15 14.5c2.4 0 4.3 1.6 5 4.5"/>' },
    workshop: { label: 'Workshop',      icon: '<path d="M4 20h16"/><path d="M6 16l9-9 3 3-9 9H6z"/>' },
    study:    { label: 'Study session', icon: '<path d="M4 5h6a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H4z"/><path d="M20 5h-6a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h6z"/>' }
  };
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
    next:    svgIcon('<path d="M9 5l7 7-7 7"/>', 'icon-sm icon-muted'),
    camera:  svgIcon('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
    addUser: svgIcon('<circle cx="10" cy="8" r="4"/><path d="M3 21c1.3-4 4-6 7-6 1.4 0 2.7.4 3.8 1.2"/><path d="M18 14v6M15 17h6"/>'),
    alert:   svgIcon('<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5h.01"/>', 'icon-sm'),
    trash:   svgIcon('<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>', 'icon-sm'),
    lock:    svgIcon('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', 'icon-xs'),
    people:  svgIcon('<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 19c.8-3 3-5 6-5s5.2 2 6 5"/><path d="M15 14.5c2.4 0 4.3 1.6 5 4.5"/>', 'icon-xs'),
    cup:     svgIcon('<path d="M5 8h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M9 3v2M12 3v2"/>', 'icon-xs'),
    chair:   svgIcon('<path d="M7 4h10v8H7z"/><path d="M5 12h14v3H5z"/><path d="M7 15v5M17 15v5"/>', 'icon-xs'),
    clock:   svgIcon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', 'icon-sm icon-muted'),
    tag:     svgIcon('<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.2"/>', 'icon-sm icon-muted'),
    phone:   svgIcon('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z"/>', 'icon-sm icon-muted'),
    wifi:    svgIcon('<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19" r="1"/>', 'icon-sm icon-muted'),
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
  // Marks anything that comes from data.json, so demo data never passes as real.
  const sampleTag = (what) => `<span class="sample-tag">${ICON.info}${what || 'Sample data'}</span>`;
  // Purpose colors are only ever small marks: a dot, an underline, a thin bar, a ring
  const dot = (p) => `<span class="dot ${p}" aria-hidden="true"></span>`;
  // A score on a row: purpose dot + mono number, with a note under it ("friends")
  const scoreBlock = (p, value, sub) => `<span class="row-score"><span class="score-line">${dot(p)}<span class="sr-only">score </span><span class="num">${value}</span></span>${sub ? `<span class="score-sub">${sub}</span>` : ''}</span>`;
  // Section title + muted subtitle, with an optional text link on the right
  // level 3 for the sub-sections inside the café page's three parts
  const sectionHead = (id, title, sub, link, level = 2) => `<div class="section-head"><div><h${level} id="${id}">${title}</h${level}>${sub ? `<p class="section-sub">${sub}</p>` : ''}</div>${link || ''}</div>`;
  const sub3 = (id, title, sub, link) => sectionHead(id, title, sub, link, 3);
  const avatar = (u, cls) => `<span class="avatar ${cls || ''}" aria-hidden="true">${esc(initials(u.name) || u.name.slice(0, 2).toUpperCase())}</span>`;
  const handle = (u) => `@${esc(u.username)}`;
  const shortDate = (d) => new Date(d.length === 10 ? d + 'T12:00' : d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const longDay = (d) => new Date(d + 'T12:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const formError = (id, msg) => (msg ? `<p class="form-error" id="${id}" role="alert">${ICON.alert}<span>${esc(msg)}</span></p>` : '');
  // Your own rankings for a café, as a short line: "You: #1 Study · #3 Social"
  function yourLine(cafeId) {
    const mine = PURPOSES.map((p) => ({ p, s: Store.standing(cafeId, p) })).filter((x) => x.s);
    return mine.length ? `<span class="row-facts">You: ${mine.map(({ p, s }) => `${num('#' + s.rank)} ${P[p].label}`).join(' · ')}</span>` : '';
  }
  const clock = (h) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;   // 13 → "1 PM"
  // Score-unlock ring: n of 5 in the purpose color, with "n/5" inside
  const ring = (p, n, cls) => `<span class="ring ${cls || ''}" aria-hidden="true"><svg viewBox="0 0 36 36"><circle class="ring-track" cx="18" cy="18" r="15.5" pathLength="100"/><circle class="ring-fill ${p}" cx="18" cy="18" r="15.5" pathLength="100" stroke-dasharray="${(Math.min(n, UNLOCK_AT) / UNLOCK_AT) * 100} 100"/></svg><span class="ring-text num">${Math.min(n, UNLOCK_AT)}/${UNLOCK_AT}</span></span>`;
  // Tiny busy curve for a café (sample data), and its quietest afternoon hour
  function sparkline(c) {
    const hours = DATA.busyness[c.id];
    const pts = hours.map((d, i) => `${(i / (hours.length - 1)) * 48},${16 - (d.level / 100) * 14 - 1}`).join(' ');
    return `<svg class="spark" viewBox="0 0 48 16" aria-hidden="true"><polyline points="${pts}"/></svg>`;
  }
  const quietHour = (c) => DATA.busyness[c.id].filter((d) => d.hour >= 12 && d.hour <= 18).reduce((a, b) => (b.level < a.level ? b : a)).hour;

  const $view = document.getElementById('view');
  const $overlay = document.getElementById('overlay');
  const $modal = document.getElementById('modal');
  const $toast = document.getElementById('toast');
  const $announcer = document.getElementById('announcer');
  const $background = [document.querySelector('.app'), document.querySelector('.tabbar'), document.querySelector('.rank-fab')];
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

  function pinPopup(c) {
    return `<div class="map-popup"><strong>${esc(c.name)}</strong><span class="small muted">${esc(c.area)}</span><span class="small">${numify(c.address)}</span></div>`;
  }

  function setPins(m, cafes) {
    m.pins.clearLayers();
    const points = cafes.map((c) => {
      const pin = L.circleMarker([c.lat, c.lng], { radius: 9, weight: 3, color: token('--white'), fillColor: token('--ink'), fillOpacity: 1 }).addTo(m.pins);
      if (cafes.length > 1) pin.bindTooltip(esc(c.name)).on('click', () => go('#cafe-' + c.id));   // "Tap a dot to open it"
      else pin.bindPopup(pinPopup(c, false), { autoPanPadding: [16, 16] });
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
  // Routes: #explore (home)  #explore-study  #lists-study (My spots)  #cafe-paper-tiger  #events  #me  #demo
  // =====================================================================
  let route = { name: 'explore', purpose: 'all' };
  let prevRoute = null;
  let afterRender = [];

  function parseHash() {
    // split on the FIRST "-" only: café ids can contain dashes (#cafe-paper-tiger)
    const [, name = '', arg = ''] = location.hash.replace(/^#\/?/, '').match(/^([a-z]*)(?:[-/](.*))?$/) || [];
    const purpose = PURPOSES.includes(arg) ? arg : null;
    if (name === 'demo') {   // opens the reset menu over My spots; the address becomes #lists-study, so a reload won't reopen it
      history.replaceState(history.state, '', '#lists-study');
      openDemoMenu();
      return { name: 'lists', purpose: 'study' };
    }
    if (name === 'explore') return { name: 'explore', purpose: purpose || 'all' };
    if (name === 'cafe' && Store.cafe(arg)) return { name: 'cafe', id: arg };
    if (name === 'me') return { name: 'me' };
    if (name === 'friends') return { name: 'friends' };
    if (name === 'user' && Store.user(arg)) return { name: 'user', id: arg };
    if (name === 'events') return { name: 'events', kind: KINDS[arg] ? arg : null };
    if (name === 'lists') {
      const listTab = LIST_TABS.includes(arg) ? arg : null;
      return { name: 'lists', purpose: listTab || (route.name === 'lists' ? route.purpose : 'study') };
    }
    return { name: 'explore', purpose: 'all' };   // home
  }

  function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }

  const TITLES = { lists: () => 'My spots', explore: () => 'Explore', cafe: () => Store.cafe(route.id).name, me: () => 'Me', events: () => 'Events',
    friends: () => 'Friends', user: () => '@' + Store.user(route.id).username };

  let pendingFocusId = null;   // set by arrow keys on the tabs
  let focusHeadingNext = false; // set when the rank sheet closes onto a screen
  let pendingScrollId = null;   // scroll a section into view after the next render

  function render({ moveFocus } = {}) {
    const screens = { lists: renderLists, explore: renderExplore, cafe: renderCafe, me: renderMe, events: renderEvents, friends: renderFriends, user: renderUser };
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
    // Events lives under Explore, Friends and profiles under Me; café pages light no tab
    const activeTab = { events: 'explore', friends: 'me', user: 'me' }[route.name] || route.name;
    document.querySelectorAll('.tabbar a').forEach((a) => {
      if (a.dataset.tab === activeTab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    const hooks = afterRender; afterRender = []; hooks.forEach((f) => f());
    if (pendingScrollId) { const el = document.getElementById(pendingScrollId); pendingScrollId = null; if (el) el.scrollIntoView({ block: 'start' }); }
  }

  // My spots tabs: three purposes + Saved. Active = a thin underline in its purpose color (ink for Saved).
  function spotTabs(active) {
    return LIST_TABS.map((p) => {
      const on = p === active;
      const label = p === 'saved' ? `${ICON.bookmark(false)}Saved` : `${dot(p)}${P[p].label}`;
      return `<button class="tab ${p}" role="tab" id="tab-${p}" aria-selected="${on}" aria-controls="list-panel" tabindex="${on ? 0 : -1}" data-act="list-tab" data-p="${p}">${label}</button>`;
    }).join('');
  }
  // Filter chips: All (no dot) + the three purposes. Selected = a thicker ink border.
  function purposeChips(active, act) {
    return ['all', ...PURPOSES].map((p) => `<button class="chip chip-btn" aria-pressed="${p === active}" data-act="${act}" data-p="${p}">${p === 'all' ? 'All' : dot(p) + P[p].label}</button>`).join('');
  }
  const pageHead = (title, desc) => `<header class="page-head"><h1>${title}</h1>${desc ? `<p class="page-desc">${desc}</p>` : ''}</header>`;

  // ---------- My spots (core steps 1 + 5) ----------
  function lockBanner(p) {
    const n = Store.list(p).length;
    const need = Store.needToUnlock(p);
    if (!need || !n) return '';
    return `<div class="lock" role="note">
      ${state.gameMode ? ring(p, n) : ''}
      <div class="lock-body">
        <p>Rank <strong>${num(need)}</strong> more to unlock scores.</p>
        <div class="bar ${p}" aria-hidden="true"><span style="--value:${(n / UNLOCK_AT) * 100}%"></span></div>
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
        <h2 id="placed-title" class="placed-title" tabindex="-1">${j.was ? 'Updated: ' : ''}${esc(c.name)} is ${num('#' + j.rank)} ${P[p].for}${j.moved ? ` (moved from ${P[j.moved].label})` : j.was ? ` (was ${num('#' + j.was)})` : ''}</h2>
        <button class="icon-btn-plain" data-act="dismiss-placed" aria-label="Dismiss">${ICON.close}</button>
      </div>
      <p class="small">Out of ${num(j.of)} · ${status}</p>
      ${j.habitNote ? `<p class="small">${numify(j.habitNote)}</p>` : ''}
      ${j.newStamp && state.gameMode ? '<p class="small strong">New stamp in your Café Passport.</p>' : ''}
      ${j.visitId ? drinkDetails(j) : ''}
      <div class="placed-actions">
        <button class="link-btn" data-act="undo-placed">Undo</button>
        ${left.length && !j.moved ? `<span class="small">Also rank it for <span class="normal-weight">(optional)</span>:</span>
          ${left.map((x) => `<button class="chip chip-btn" data-act="also" data-p="${x}">${dot(x)}${P[x].label}</button>`).join('')}` : ''}
      </div>
    </section>`;
  }

  // Optional, folded away: never adds a tap to ranking. Saves as you type or tap.
  function drinkDetails(j) {
    const v = state.visits.find((x) => x.id === j.visitId) || {};
    return `<details class="disclosure drink-details"${j.drinkOpen ? ' open' : ''}>
      <summary>Add your drink or a photo (optional)${ICON.chevron}</summary>
      <div class="stack-md drink-body">
        <label class="drink-field"><span class="small strong">Your drink</span>
          <input id="drink-q" data-act="drink-input" type="text" maxlength="60" placeholder="e.g. Iced matcha latte" value="${esc(v.drink || '')}" autocomplete="off">
        </label>
        <div class="chips" role="group" aria-label="Quick picks">
          ${DRINKS.map((d) => `<button class="chip chip-btn" data-act="drink-chip" data-k="${esc(d)}" aria-pressed="${v.drink === d}">${esc(d)}</button>`).join('')}
        </div>
        <p class="small strong" id="return-label">Would return?</p>
        <div class="chips" role="group" aria-labelledby="return-label">
          ${Object.entries(RETURN).map(([k, label]) => `<button class="chip chip-btn" data-act="would-return" data-k="${k}" aria-pressed="${v.wouldReturn === k}">${label}</button>`).join('')}
        </div>
        ${uploadControl({ inputId: 'visit-photo-input', cafeId: j.cafeId, label: 'Add photos from this visit' })}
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
  const rowBody = (c, extra) => `<span class="row-body"><span class="row-name">${esc(c.name)}</span><span class="row-sub">${esc(c.area)}</span>${extra || ''}</span>`;

  function renderSaved() {
    const cafes = state.saved.map((id) => Store.cafe(id)).filter(Boolean);
    return cafes.length
      ? `<div class="rows">${cafes.map((c) => `<div class="row-wrap">
          <button class="row" data-act="open-cafe" data-id="${c.id}">${rowBody(c)}</button>${saveButton(c)}</div>`).join('')}</div>`
      : `<div class="empty">
          <p>Nothing saved yet. Tap the bookmark on any café to keep it here for later.</p>
          <a class="btn btn-ghost" href="#explore">Browse cafés</a>
        </div>`;
  }

  const FEEL_GROUP = { liked: 'Liked', fine: 'Fine', disliked: 'Not for me' };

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

    const rowHtml = (r) => {
      const c = Store.cafe(r.cafeId);
      const busy = `<span class="row-busy">${sparkline(c)}<span>usually quiet at ${num(clock(quietHour(c)).toLowerCase())}</span></span>`;
      return `<button class="row ${r.cafeId === flashId ? 'flash' : ''}" data-row="${r.cafeId}" data-act="open-cafe" data-id="${r.cafeId}">
        <span class="row-rank">${r.rank}</span>${rowBody(c, busy)}
        ${r.unlocked ? scoreBlock(p, r.score.toFixed(1)) : `<span class="sr-only">score after ${UNLOCK_AT} cafés</span>`}</button>`;
    };
    const groups = FEEL_ORDER.map((f) => ({ f, rows: rows.filter((r) => r.feel === f) })).filter((g) => g.rows.length);
    const list = rows.length
      ? groups.map((g) => `<section class="group" aria-labelledby="group-${g.f}">
          <h2 class="group-head" id="group-${g.f}">${FEEL_GROUP[g.f]} <span class="num">${g.rows.length}</span></h2>
          <div class="rows">${g.rows.map(rowHtml).join('')}</div></section>`).join('')
        + `<p class="small muted">Busy lines show a typical day. ${sampleTag()}</p>`
      : `<div class="empty">
          <p>No ${P[p].plural} yet. Rank a visit and pick “${P[p].label}”. After ${num(UNLOCK_AT)} cafés you'll see scores.</p>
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
      ${pageHead('My spots', 'Your own rankings, one list per reason you go.')}
      ${firstRunTip()}
      <div class="tabs" role="tablist" aria-label="My spots">${spotTabs(p)}</div>
      <div id="list-panel" class="stack-md" role="tabpanel" aria-labelledby="tab-${p}">${panel}</div>
      <p class="muted small">${p === 'saved' ? 'Cafés you want to try or go back to.' : 'The same café can sit in all three lists with a different rank.'}</p>
    </section>`;
  }

  // ---------- Events (sample) ----------
  // inDays counts from today, so the demo never runs out of upcoming events.
  const eventDate = (e) => { const d = new Date(); d.setDate(d.getDate() + e.inDays); return d; };
  const upcoming = (filter) => DATA.events.filter((e) => e.inDays >= 0 && (!filter || filter(e))).sort((a, b) => a.inDays - b.inDays);
  const pastEvents = (filter) => DATA.events.filter((e) => e.inDays < 0 && (!filter || filter(e))).sort((a, b) => b.inDays - a.inDays);
  const kindIcon = (k) => svgIcon(KINDS[k].icon, 'icon-sm icon-muted');

  // A left date column ("MON" over "Dec 7"), then title, kind · café · time, blurb
  function eventRow(e, { showCafe = true, past = false } = {}) {
    const c = Store.cafe(e.cafeId);
    const d = eventDate(e);
    const dow = d.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase();
    const day = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const long = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    return `<li class="event">
      <span class="event-date" aria-hidden="true"><span class="event-dow num">${dow}</span><span class="event-day num">${day}</span></span>
      <div class="event-body">
        <p class="sr-only event-when">${e.inDays === 1 ? 'Tomorrow, ' : ''}${long}</p>
        <h3 class="event-title">${esc(e.title)}${past ? ' <span class="ended">Ended</span>' : ''}</h3>
        <p class="event-kind small">${kindIcon(e.kind)}<span>${KINDS[e.kind].label}</span>${showCafe ? ` · <a class="event-cafe" href="#cafe-${c.id}">${esc(c.name)}<span class="sr-only">, open café</span></a>` : ''} · ${numify(e.time)}</p>
        <p class="small muted">${esc(e.blurb)}</p>
      </div>
    </li>`;
  }

  function renderEvents() {
    const kind = route.kind;
    const list = upcoming((e) => !kind || e.kind === kind);
    const chip = (k, label) => `<button class="chip chip-btn" data-act="events-kind" data-k="${k}" aria-pressed="${(kind || 'all') === k}">${k === 'all' ? '' : kindIcon(k)}${label}</button>`;
    return `<section class="screen">
      <div class="topbar"><button class="icon-btn" data-act="back" aria-label="Back">${ICON.back}</button></div>
      ${pageHead('Events', `Pop-ups, music, meetups and study sessions at the cafés. ${sampleTag('Sample events')}`)}
      <div class="chips" role="group" aria-label="Show">${chip('all', 'All')}${Object.entries(KINDS).map(([k, v]) => chip(k, v.label)).join('')}</div>
      ${list.length ? `<ul class="events">${list.map((e) => eventRow(e)).join('')}</ul>`
        : `<div class="empty"><p>Nothing of this kind coming up yet.</p><button class="btn btn-ghost" data-act="events-kind" data-k="all">Show all events</button></div>`}
    </section>`;
  }

  // ---------- Explore (home) ----------
  // Explore search text lives here, not in the hash (the router splits on "-")
  let exploreQuery = '';
  const matchesQuery = (c, q) => !q || c.name.toLowerCase().includes(q) || c.area.toLowerCase().includes(q);
  // For "All": each café's best purpose by friends' average
  const bestTake = (c) => PURPOSES.map((p) => ({ p, t: Store.friendTake(c.id, p) })).filter((x) => x.t.n)
    .sort((a, b) => b.t.avg - a.t.avg)[0] || { p: 'study', t: { n: 0 } };
  const factsLine = (c) => { const { seats, outlets } = planCounts(c.layout); return `${num(outlets)} outlets · ${num(seats)} seats · ${NOISE[c.noise].toLowerCase()}`; };

  function renderExplore() {
    const p = route.purpose;   // 'all' or a purpose
    const q = exploreQuery.trim().toLowerCase();
    const shown = DATA.cafes.filter((c) => matchesQuery(c, q));
    afterRender.push(() => mountMap('map-explore', shown));
    const take = (c) => (p === 'all' ? bestTake(c) : { p, t: Store.friendTake(c.id, p) });
    const rows = shown.map((c) => ({ c, ...take(c) })).sort((a, b) => (b.t.avg || 0) - (a.t.avg || 0));
    const score = (bp, t) => (!t.n ? `<span class="row-score score-sub">${state.friends.length ? 'No friend scores' : 'No friends yet'}</span>`
      : t.split ? scoreBlock(bp, `${t.min.toFixed(1)}–${t.max.toFixed(1)}`, 'friends split')
      : scoreBlock(bp, t.avg.toFixed(1), 'friends'));
    const list = rows.length
      ? `<div class="rows">${rows.map(({ c, p: bp, t }) => `<div class="row-wrap">
        <button class="row" data-act="open-cafe" data-id="${c.id}">
          ${rowBody(c, (t.split ? `<span><span class="tag-split">Friends split · avg ${num(t.avg.toFixed(1))}</span></span>` : '') + yourLine(c.id))}
          ${score(bp, t)}
        </button>${saveButton(c)}</div>`).join('')}</div>`
      : `<div class="empty">
          <p>No café called “${esc(exploreQuery.trim())}”. This demo has ${num(DATA.cafes.length)} cafés.</p>
          <button class="btn btn-ghost" data-act="clear-explore-search">Clear search</button>
        </div>`;
    const studySpots = DATA.cafes.map((c) => ({ c, t: Store.friendTake(c.id, 'study') })).filter((x) => x.t.n)
      .sort((a, b) => b.t.avg - a.t.avg).slice(0, 3);
    const spotsBody = studySpots.length ? `<div class="rows">${studySpots.map(({ c, t }) => `<button class="row" data-act="open-cafe" data-id="${c.id}">
          ${rowBody(c, `<span class="row-facts">${factsLine(c)}</span>`)}${scoreBlock('study', t.avg.toFixed(1), 'friends')}</button>`).join('')}</div>`
      : `<div class="empty"><p>Add friends to see where they like to study.</p><a class="btn btn-ghost" href="#friends">${ICON.addUser}Find friends</a></div>`;
    return `<section class="screen">
      ${pageHead('Explore', 'Cafés around IIT and Chicago, and what is happening in them.')}
      <label class="search">${ICON.search}<input id="explore-q" data-act="explore-search" type="search" placeholder="Search a café or neighborhood" aria-label="Search a café or neighborhood" value="${esc(exploreQuery)}" autocomplete="off"></label>
      <div class="chips" role="group" aria-label="Show cafés for">${purposeChips(p, 'explore-tab')}</div>
      ${shown.length ? mapBlock('map-explore', `Map of ${shown.length} cafés. Use the list below to open a café.`, 'The map did not load here. The café list below still works.',
        `${shown.length} ${shown.length === 1 ? 'café' : 'cafés'} on the map. Tap a dot to open it.`) : ''}
      <section class="section" aria-labelledby="spots-title">
        ${sectionHead('spots-title', 'Study spots', `Top ${num(3)} by friends' Study scores. ${sampleTag('Sample friends')}`, '<button class="text-link" data-act="see-all-study">All study spots</button>')}
        ${spotsBody}
      </section>
      <section class="section" aria-labelledby="coming-title">
        ${sectionHead('coming-title', 'Gatherings & events', `What's coming up at the cafés. ${sampleTag('Sample events')}`, `<a class="text-link" href="#events">All events</a>`)}
        <ul class="events">${upcoming().slice(0, 3).map((e) => eventRow(e)).join('')}</ul>
      </section>
      <section class="section" id="all-cafes" aria-labelledby="all-title">
        ${sectionHead('all-title', 'All cafés', p === 'all' ? "Best overall first, by your friends' top score per café." : `Best ${P[p].for} first, by your friends' scores.`,
          `<a class="text-link" href="#friends">${state.friends.length ? `Friends (${num(state.friends.length)})` : 'Find friends'}</a>`)}
        ${list}
      </section>
    </section>`;
  }

  // ---------- Café profile ----------
  function scoreCard(c, p) {
    const s = Store.standing(c.id, p);
    if (!s) {
      return `<button class="score-card unranked" data-act="rank" data-id="${c.id}" data-p="${p}" aria-label="Rank ${esc(c.name)} for ${P[p].label}">
        <span class="score-card-label">${dot(p)}${P[p].label}</span><span class="score-card-value unranked">Not ranked</span><span class="score-card-sub">Tap to rank</span></button>`;
    }
    if (!s.unlocked) {   // locked: lead with how many to go, never a rank in the score's place
      const need = Store.needToUnlock(p);
      return `<button class="score-card on ${p}" data-act="go-list" data-p="${p}" aria-label="${P[p].label}: number ${s.rank} of ${s.of}, ${need} more to unlock scores">
        <span class="score-card-label">${dot(p)}${P[p].label}</span><span class="score-card-value unranked">${num(need)} more to unlock</span><span class="score-card-sub">${num('#' + s.rank)} of ${num(s.of)}</span></button>`;
    }
    return `<button class="score-card on ${p}" data-act="go-list" data-p="${p}" aria-label="${P[p].label}: score ${s.score}, number ${s.rank} of ${s.of}">
      <span class="score-card-label">${dot(p)}${P[p].label}</span><span class="score-card-value">${s.score.toFixed(1)}</span><span class="score-card-sub">${num('#' + s.rank)} of ${num(s.of)}</span></button>`;
  }

  function renderCafe() {
    const c = Store.cafe(route.id);
    const saved = Store.isSaved(c.id);
    afterRender.push(() => mountMap('map-cafe', [c]));
    const ranked = PURPOSES.some((p) => Store.standing(c.id, p));
    const part = (n, id, title, desc, body, alt) => `<section class="part${alt ? ' part-alt' : ''}" aria-labelledby="${id}">
      <header class="part-head"><p class="part-kicker"><span class="num">${n}</span> of <span class="num">3</span></p><h2 id="${id}">${title}</h2><p class="part-desc">${desc}</p></header>
      ${body}</section>`;
    return `<section class="screen screen-detail">
      <div class="topbar">
        <button class="icon-btn" data-act="back" aria-label="Back">${ICON.back}</button>
        <p class="topbar-title">Café profile</p>
        <span class="topbar-spacer"></span>
      </div>
      ${pageHead(esc(c.name), esc(c.area))}
      <div class="address">
        <p>${numify(c.address)}</p>
        <a class="maps-link" href="${esc(mapsUrl(c))}" target="_blank" rel="noreferrer">${ICON.pin}Open in Google Maps<span class="sr-only"> (opens in a new tab)</span></a>
      </div>
      <div class="action-row">
        <button class="btn btn-primary grow" data-act="rank" data-id="${c.id}">${ICON.plus}Rank a visit</button>
        <button class="btn btn-ghost" data-act="toggle-save" data-id="${c.id}" aria-pressed="${saved}">${ICON.bookmark(saved)}${saved ? 'Saved' : 'Save'}</button>
      </div>
      ${justPlaced && justPlaced.cafeId === c.id ? placedBanner(justPlaced.purpose) : ''}
      <nav class="jump" aria-label="On this page">
        <button data-act="jump" data-k="part-you">Your experience</button>
        <button data-act="jump" data-k="part-friends">Friends</button>
        <button data-act="jump" data-k="part-cafe">Café details</button>
      </nav>
      ${part(1, 'part-you', 'Your experience', 'What you ranked, drank, photographed and wrote here.', `
        <section class="section" aria-labelledby="yours-title">
          ${sub3('yours-title', 'Your rankings', ranked ? 'Tap a purpose to see its full list, or Change to re-rank, move or remove.' : 'Tap a purpose to rank it.',
            ranked ? `<button class="text-link" data-act="manage" data-id="${c.id}">Change</button>` : '')}
          <div class="scores3">${PURPOSES.map((p) => scoreCard(c, p)).join('')}</div>
        </section>
        ${journalAndPhotos(c)}`)}
      ${part(2, 'part-friends', "Friends' experiences", 'What your friends tried, photographed and thought. Only what they made public.', `
        ${friendsPhotos(c)}
        ${friendsNotes(c)}
        ${friendsTake(c)}`, true)}
      ${part(3, 'part-cafe', 'Café details & discovery', 'What to expect before you go.', `
        ${atAGlance(c)}
        ${eventsHere(c)}
        <section class="section" aria-labelledby="map-title">
          ${sub3('map-title', 'Map', numify(c.address))}
          ${mapBlock('map-cafe', `Map showing ${c.name}`, 'The map did not load here. The address above still works.')}
        </section>
        ${busyBar(c)}
        ${floorPlan(c)}`)}
    </section>`;
  }

  // ---------- Me ----------
  const switchRow = (act, on, title, desc) => `<button class="switch" role="switch" aria-checked="${on}" data-act="${act}">
      <span class="switch-text"><span class="strong">${title}</span><span class="small muted">${desc}</span></span>
      <span class="switch-track" aria-hidden="true"><span class="switch-knob"></span></span>
    </button>`;

  function renderMe() {
    const recent = state.visits.slice(-5).reverse();
    const habit = Store.habitPurpose();
    const cafesRanked = new Set(PURPOSES.flatMap((p) => Store.list(p).map((e) => e.cafeId))).size;
    const incoming = state.requests.incoming.map(Store.user).filter(Boolean);
    const allNotes = Object.keys(state.notes).flatMap((id) => Store.notes(id).map((n) => ({ ...n, cafeId: id })))
      .sort((a, b) => (b.date || ymdOf(b.created)).localeCompare(a.date || ymdOf(a.created))).slice(0, 3);
    const photoCount = MyPhotos.all().length;
    return `<section class="screen">
      ${pageHead('Me', `${handle(ME)} · Demo student · saved on this device only`)}
      <a class="text-link self-start" href="#user-me">See your profile as friends see it</a>
      <h2 class="label">My stats</h2>
      <div class="stats">
        <div class="stat"><span class="stat-value">${cafesRanked}</span><span class="stat-label">Cafés ranked</span></div>
        <div class="stat"><span class="stat-value">${state.visits.length}</span><span class="stat-label">Visits logged</span></div>
        <div class="stat"><span class="stat-value">${photoCount}</span><span class="stat-label">Photos</span></div>
      </div>
      <div class="rows">${PURPOSES.map((p) => `<button class="row row-compact" data-act="go-list" data-p="${p}">
          <span class="row-body"><span class="row-name">${dot(p)}${P[p].label} list</span></span><span class="num">${Store.list(p).length}</span>${ICON.next}</button>`).join('')}</div>

      <section class="section" aria-labelledby="me-friends-title">
        ${sectionHead('me-friends-title', 'Friends', `${plural(state.friends.length, 'friend')}${incoming.length ? ` · ${plural(incoming.length, 'request')} waiting` : ''}`,
          '<a class="text-link" href="#friends">Find friends</a>')}
        ${incoming.length ? `<div class="rows">${incoming.map(userRow).join('')}</div>` : ''}
        ${state.friends.length
          ? `<a class="row row-compact" href="#friends"><span class="row-body"><span class="row-name">See all friends</span></span><span class="num">${state.friends.length}</span>${ICON.next}</a>`
          : '<p class="small muted">No friends yet. Search for a username to add someone.</p>'}
      </section>

      <section class="section" aria-labelledby="me-journal-title">
        ${sectionHead('me-journal-title', 'Your journal', 'Your latest notes. Each café keeps its own.')}
        ${allNotes.length ? `<div class="rows">${allNotes.map((n) => {
            const c = Store.cafe(n.cafeId);
            return `<button class="row" data-act="open-cafe" data-id="${c.id}"><span class="row-body"><span class="row-name">${esc(c.name)}</span>
              <span class="row-sub">${n.date ? num(longDay(n.date)) : 'No date'}</span><span class="row-facts note-excerpt">${esc(n.text)}</span></span>${ICON.next}</button>`;
          }).join('')}</div>` : '<p class="small muted">No notes yet. Open any café and tap “Write a note”.</p>'}
      </section>

      <section class="section" aria-labelledby="me-visits-title">
        ${sectionHead('me-visits-title', 'Recent visits')}
        ${recent.length ? `<ul class="visit-lines">${recent.map((v) => {
            const c = v.cafeId && Store.cafe(v.cafeId);
            const extra = [c && `<a href="#cafe-${c.id}">${esc(c.name)}</a>`, v.drink && esc(v.drink), v.wouldReturn && RETURN_NOTE[v.wouldReturn]].filter(Boolean).join(' · ');
            return `<li>${dot(v.purpose)}<span>${P[v.purpose].label}${extra ? ` · ${extra}` : ''}</span></li>`;
          }).join('')}</ul>` : '<p class="muted small">No visits yet.</p>'}
        ${habit ? `<p class="small muted">Your last ${num(HABIT_RUN)} visits were all ${P[habit].label.toLowerCase()}, so new visits go straight to that list. You can change it each time.</p>` : ''}
      </section>

      <h2 class="label">Settings</h2>
      <div class="settings">
        ${switchRow('toggle-game', state.gameMode, 'Game mode', 'A drink photo diary, stamps, badges and collections. Optional — your progress is kept either way.')}
        ${switchRow('toggle-ask', state.alwaysAsk, 'Always ask what a visit was for', `Off: after ${num(HABIT_RUN)} visits for the same purpose, we stop asking.`)}
        <details class="disclosure"><summary>Advanced${ICON.chevron}</summary>
          <button class="btn btn-ghost" data-act="open-demo">Reset demo…</button></details>
      </div>
      ${state.gameMode ? renderGame() : ''}
    </section>`;
  }

  // ---------- Friends ----------
  let friendQuery = '';
  const friendTimers = {};
  // A person row: opens their profile, with the right action beside it
  function userRow(u) {
    const rel = Store.relation(u.id);
    const sub = rel === 'friend' ? `${esc(u.name)} · ${esc(u.area)}` : rel === 'outgoing' ? 'Request sent' : rel === 'incoming' ? 'Wants to be friends' : `${esc(u.name)} · ${esc(u.area)}`;
    const actions = {
      friend: '',
      outgoing: `<button class="btn btn-ghost btn-sm" data-act="friend-cancel" data-id="${u.id}" aria-label="Cancel request to ${handle(u)}">Cancel</button>`,
      incoming: `<button class="btn btn-primary btn-sm" data-act="friend-accept" data-id="${u.id}" aria-label="Accept ${handle(u)}">Accept</button>
        <button class="btn btn-ghost btn-sm" data-act="friend-decline" data-id="${u.id}" aria-label="Decline ${handle(u)}">Decline</button>`,
      none: `<button class="btn btn-primary btn-sm" data-act="friend-add" data-id="${u.id}" aria-label="Add ${handle(u)} as a friend">${ICON.plus}Add</button>`
    }[rel];
    return `<div class="row-wrap" data-user="${u.id}">
      <a class="row" href="#user-${u.id}">${avatar(u)}<span class="row-body"><span class="row-name">${handle(u)}</span><span class="row-sub">${sub}</span></span></a>
      ${actions ? `<span class="row-actions">${actions}</span>` : ''}</div>`;
  }

  function renderFriends() {
    const q = friendQuery.trim();
    const results = Store.findUsers(q);
    const people = (ids) => ids.map(Store.user).filter(Boolean);
    const incoming = people(state.requests.incoming), outgoing = people(state.requests.outgoing), friends = people(state.friends);
    const suggested = DATA.users.filter((u) => Store.relation(u.id) === 'none');
    const block = (id, title, sub, list, empty) => `<section class="section" aria-labelledby="${id}">
        ${sectionHead(id, title, sub)}
        ${list.length ? `<div class="rows">${list.map(userRow).join('')}</div>` : `<p class="small muted">${empty}</p>`}</section>`;
    const body = q
      ? (results.length
        ? `<section class="section" aria-labelledby="results-title">${sectionHead('results-title', 'Results', `${plural(results.length, 'person')} matching “${esc(q)}”`.replace('persons', 'people'))}
            <div class="rows">${results.map(userRow).join('')}</div></section>`
        : `<div class="empty">
            <p>No one with the username “${esc(q.replace(/^@/, ''))}”. Usernames look like ${num('sam.sips')}: check the spelling or ask your friend for theirs.</p>
            <button class="btn btn-ghost" data-act="clear-friend-search">Clear search</button></div>`)
      : (incoming.length || outgoing.length ? block('requests-title', 'Requests', 'People who want to be friends, and requests you sent.', [...incoming, ...outgoing], '') : '')
        + block('friends-title', 'Your friends', "Their scores feed your Explore averages and café pages.", friends, 'No friends yet. Search above or add someone below.')
        + (suggested.length ? block('suggested-title', 'People to try', `Demo accounts you can add. ${num('@sam.sips')} accepts right away.`, suggested, '') : '');
    return `<section class="screen">
      <div class="topbar"><button class="icon-btn" data-act="back" aria-label="Back">${ICON.back}</button></div>
      ${pageHead('Friends', `Find people by username. Everyone here is a demo account. ${sampleTag('Demo accounts')}`)}
      <label class="search">${ICON.search}<input id="friend-q" type="search" placeholder="Search a username" aria-label="Search by username" value="${esc(friendQuery)}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
      ${body}
    </section>`;
  }

  function renderUser() {
    const u = Store.user(route.id);
    const rel = Store.relation(u.id);
    const self = rel === 'self';
    // Everything below goes through the privacy gate: you see a friend's public
    // items only, and "your profile as friends see it" shows only your public items.
    const viewer = self ? 'friend' : 'me';
    const photos = (self ? Visible.myPhotos(viewer) : Visible.photosOf(u.id)).sort((a, b) => (b.day || b.at).localeCompare(a.day || a.at));
    const notes = (self ? Visible.myNotes(viewer) : Visible.notesOf(u.id)).sort((a, b) => b.date.localeCompare(a.date));
    const scores = self ? PURPOSES.flatMap((p) => Store.scored(p).map((r) => ({ cafeId: r.cafeId, purpose: p, score: r.unlocked ? r.score : null, rank: r.rank })))
      : Store.userScores(u.id);
    const cafesCount = new Set(scores.map((x) => x.cafeId)).size;
    const first = esc(u.name.split(' ')[0]);
    const relBlock = {
      self: `<p class="rel-status">${ICON.people}This is what your friends see. Your private notes and photos are hidden.</p>`,
      friend: `<p class="rel-status">${ICON.check}Friends</p><button class="btn btn-ghost" data-act="friend-remove" data-id="${u.id}">Remove friend</button>`,
      outgoing: `<p class="rel-status">Request sent${u.autoAccept ? ' · demo account, accepts in a moment' : ''}</p><button class="btn btn-ghost" data-act="friend-cancel" data-id="${u.id}">Cancel request</button>`,
      incoming: `<button class="btn btn-primary grow" data-act="friend-accept" data-id="${u.id}">Accept request</button><button class="btn btn-ghost" data-act="friend-decline" data-id="${u.id}">Decline</button>`,
      none: `<button class="btn btn-primary grow" data-act="friend-add" data-id="${u.id}">${ICON.addUser}Add friend</button>`
    }[rel];
    const top = (p) => scores.filter((x) => x.purpose === p).sort((a, b) => (self ? a.rank - b.rank : b.score - a.score)).slice(0, 3);
    const spots = PURPOSES.filter((p) => top(p).length).map((p) => `<h4 class="group-label">${dot(p)} ${P[p].label}</h4>
      <div class="rows">${top(p).map((x) => {
        const c = Store.cafe(x.cafeId), mine = Store.standing(c.id, p);
        const side = self ? '' : `<span class="row-facts">${mine ? `You: ${num('#' + mine.rank)}${mine.unlocked ? ` · ${num(mine.score.toFixed(1))}` : ''}` : "You haven't ranked it"}</span>`;
        return `<button class="row" data-act="open-cafe" data-id="${c.id}">${rowBody(c, side)}
          ${x.score != null ? scoreBlock(p, x.score.toFixed(1), self ? 'you' : first) : `<span class="row-score score-sub">${num('#' + x.rank)}</span>`}</button>`;
      }).join('')}</div>`).join('');
    // Activity: public photos and notes, newest first
    const activity = [
      ...photos.map((ph) => ({ day: ph.day, html: `${ph.category === 'drink' ? `Had a ${esc(ph.caption.toLowerCase())}` : `Shared a photo of the ${esc(ph.caption.toLowerCase())}`} at <a href="#cafe-${ph.cafeId}">${esc(Store.cafe(ph.cafeId).name)}</a>` })),
      ...notes.map((n) => ({ day: n.date, html: `Wrote about <a href="#cafe-${n.cafeId}">${esc(Store.cafe(n.cafeId).name)}</a>: “${esc(n.text.length > 70 ? n.text.slice(0, 70) + '…' : n.text)}”` }))
    ].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 8).map((a) => `<li><span class="event-date" aria-hidden="true"><span class="event-day num">${shortDate(a.day)}</span></span>
      <span>${a.html}<span class="sr-only">, ${shortDate(a.day)}</span></span></li>`).join('');
    const canSeeAll = self || rel === 'friend';
    return `<section class="screen">
      <div class="topbar"><button class="icon-btn" data-act="back" aria-label="Back">${ICON.back}</button><p class="topbar-title">${self ? 'Your public profile' : 'Profile'}</p><span class="topbar-spacer"></span></div>
      <header class="profile-head">${avatar(u, 'avatar-lg')}
        <div class="page-head"><h1>${esc(u.name)}</h1><p class="page-desc">${handle(u)} · ${esc(u.area)}</p></div></header>
      <p>${esc(u.bio)}</p>
      <p class="small muted">Usually orders: ${esc(u.drink)}${self ? '' : ` · ${sampleTag('Demo account')}`}</p>
      <div class="action-row">${relBlock}</div>
      <div class="stats">
        <div class="stat"><span class="stat-value">${cafesCount}</span><span class="stat-label">Cafés ranked</span></div>
        <div class="stat"><span class="stat-value">${canSeeAll ? photos.length : '–'}</span><span class="stat-label">Public photos</span></div>
        <div class="stat"><span class="stat-value">${canSeeAll ? notes.length : '–'}</span><span class="stat-label">Public notes</span></div>
      </div>
      ${canSeeAll ? `
        <section class="section" aria-labelledby="their-spots-title">${sectionHead('their-spots-title', 'Top spots', self ? 'Your best cafés per purpose.' : `${first}'s best cafés per purpose, next to yours.`)}${spots || '<p class="small muted">No rankings yet.</p>'}</section>
        <section class="section" aria-labelledby="their-photos-title">${sectionHead('their-photos-title', 'Photos', self ? 'Only photos you made public.' : sampleTag('Sample photos'))}
          ${photos.length ? `<div class="photo-grid">${photos.map((ph) => (self ? photoTile(ph, { list: photos.map((x) => x.id) }) : friendPhotoTile(ph, { showUser: false, list: photos.map((x) => x.id) }))).join('')}</div>` : '<p class="small muted">No public photos yet.</p>'}</section>
        <section class="section" aria-labelledby="activity-title">${sectionHead('activity-title', 'Recent activity')}
          ${activity ? `<ul class="activity">${activity}</ul>` : '<p class="small muted">Nothing public yet.</p>'}</section>`
      : `<div class="empty"><p>${rel === 'none' ? `Add ${first} as a friend to see their rankings, photos and activity.` : rel === 'incoming' ? 'Accept to see their rankings, photos and activity.' : 'You will see their rankings, photos and activity once they accept.'}</p></div>`}
    </section>`;
  }


  // ---------- Game mode (Me) ----------
  // Optional and kind: no leaderboards, no streak guilt. Everything is worked
  // out from your rankings and visits, so turning it off hides it but loses nothing.
  const visitsOn = (day) => state.visits.filter((v) => v.at && ymdOf(new Date(v.at)) === day);
  const isMatcha = (drink) => /matcha/i.test(drink || '');
  let diaryMonth = null;   // { y, m } shown in the diary; null = this month
  let diaryDay = null;     // 'YYYY-MM-DD' selected; null = today

  // Shrink to 640 pixels on the long side, as JPEG
  function shrinkPhoto(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const scale = Math.min(1, 640 / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable')); };
      img.src = url;
    });
  }

  function diary() {
    const today = new Date();
    const { y, m } = diaryMonth || { y: today.getFullYear(), m: today.getMonth() };
    const todayKey = ymdOf(today);
    const sel = diaryDay || todayKey;
    const monthName = new Date(y, m, 1).toLocaleDateString('en-US', { month: 'long' });
    const daysIn = new Date(y, m + 1, 0).getDate();
    const offset = (new Date(y, m, 1).getDay() + 6) % 7;   // Monday first
    const isThisMonth = y === today.getFullYear() && m === today.getMonth();
    const longDate = (d) => d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

    // A day counts if you visited a café or added a drink photo for it. Only
    // DRINK photos come in here; atmosphere photos stay on the café page.
    const monthDays = Array.from({ length: daysIn }, (_, i) => ymdOf(new Date(y, m, i + 1)));
    const active = monthDays.filter((k) => visitsOn(k).length || MyPhotos.drinksOn(k).length);
    const hasMatcha = (k) => visitsOn(k).some((v) => isMatcha(v.drink)) || MyPhotos.drinksOn(k).some((ph) => ph.label === 'Matcha');
    const hasOther = (k) => visitsOn(k).some((v) => v.drink && !isMatcha(v.drink)) || MyPhotos.drinksOn(k).some((ph) => ph.label !== 'Matcha');
    const matchaDays = active.filter(hasMatcha).length;
    const otherDays = active.filter(hasOther).length;

    const cells = Array.from({ length: offset }, () => '<span class="day empty"></span>').join('') + monthDays.map((k, i) => {
      const d = new Date(y, m, i + 1);
      const vs = visitsOn(k);
      const drinks = MyPhotos.drinksOn(k);
      const purposes = [...new Set(vs.map((v) => v.purpose))];
      const future = k > todayKey;
      const photo = drinks[0] && drinks[0].url;
      const label = `${longDate(d)}: ${vs.length ? `${vs.length} café ${vs.length === 1 ? 'visit' : 'visits'}` : 'nothing logged'}${drinks.length ? `, ${drinks.length} drink ${drinks.length === 1 ? 'photo' : 'photos'}` : ''}`;
      return `<button class="day${photo ? ' has-photo' : ''}${k === todayKey ? ' today' : ''}" data-act="diary-day" data-k="${k}" aria-pressed="${k === sel}" aria-label="${label}"${future ? ' disabled' : ''}${photo ? ` style="--photo:url('${photo}')"` : ''}>
        <span class="day-num num">${i + 1}</span>${purposes.length ? `<span class="day-dots">${purposes.map(dot).join('')}</span>` : ''}</button>`;
    }).join('');

    const [sy, sm, sd] = sel.split('-').map(Number);
    const selDate = new Date(sy, sm - 1, sd);
    const selVisits = visitsOn(sel);
    const selDrinks = MyPhotos.drinksOn(sel);
    const selFuture = sel > todayKey;
    return `<section class="section" aria-labelledby="diary-title">
      ${sectionHead('diary-title', 'Drink diary', 'Snap your drink and watch the month fill in. Drink photos you add on a café page land here too.')}
      <div class="cal-nav">
        <button class="icon-btn" data-act="diary-month" data-dir="-1" aria-label="Previous month">${ICON.earlier}</button>
        <p class="cal-title"><strong>${monthName}</strong> <span class="num muted">${y}</span></p>
        <button class="icon-btn" data-act="diary-month" data-dir="1" aria-label="Next month"${isThisMonth ? ' disabled' : ''}>${ICON.later}</button>
      </div>
      <p class="small muted">Out for a drink on ${num(active.length)} days in ${monthName} · matcha ${num(matchaDays)} · coffee and other drinks ${num(otherDays)}</p>
      <div class="cal-head" aria-hidden="true">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x) => `<span>${x}</span>`).join('')}</div>
      <div class="cal">${cells}</div>
      <p class="small muted">A dot is a café visit; a picture is a drink photo you added.</p>
      <div class="day-detail" aria-labelledby="day-title">
        <h3 id="day-title">${longDate(selDate)}</h3>
        ${selVisits.length ? `<ul class="visit-lines">${selVisits.map((v) => {
            const c = v.cafeId && Store.cafe(v.cafeId);
            return `<li>${dot(v.purpose)}${c ? esc(c.name) : 'A café'} · ${v.drink ? esc(v.drink) : 'no drink noted'} · ${P[v.purpose].label}</li>`;
          }).join('')}</ul>` : (selDrinks.length ? '' : '<p class="small muted">Nothing logged this day.</p>')}
        ${selDrinks.length ? `<ul class="diary-drinks">${selDrinks.map((ph) => `<li>
            ${photoTile(ph, { list: selDrinks.map((x) => x.id), small: true })}
            <span><strong>${esc(ph.label)}</strong>${ph.labels.length ? ` · ${esc(ph.labels.join(', '))}` : ''}<br><span class="small muted">${ph.cafeId ? esc(Store.cafe(ph.cafeId).name) : 'No café'} · ${num(shortDate(ph.day))}</span></span></li>`).join('')}</ul>` : ''}
        ${selFuture ? '' : uploadControl({ inputId: 'photo-input', day: sel, lock: 'drink', label: 'Take or add a drink photo' })}
      </div>
    </section>`;
  }

  function renderGame() {
    const inAny = (id) => PURPOSES.some((p) => Store.list(p).some((e) => e.cafeId === id));
    const stamped = DATA.cafes.filter((c) => inAny(c.id)).length;
    const counts = Object.fromEntries(PURPOSES.map((p) => [p, Store.list(p).length]));
    const allRounder = DATA.cafes.some((c) => PURPOSES.every((p) => Store.list(p).some((e) => e.cafeId === c.id))) ? 1 : 0;
    const badges = [
      ['Study Scout', 'Rank 5 cafés for Study', Math.min(counts.study, 5), 5],
      ['Social Butterfly', 'Rank 5 cafés for Social', Math.min(counts.social, 5), 5],
      ['Quick Sip', 'Rank 5 cafés for Grab-and-go', Math.min(counts.grab, 5), 5],
      ['All-Rounder', 'Rank one café in all three lists', allRounder, 1]
    ];
    const tour = (re, not) => new Set(state.visits.filter((v) => v.cafeId && re.test(v.drink || '') && !(not && not.test(v.drink || ''))).map((v) => v.cafeId)).size;
    // Matcha also counts cafés where you added a drink photo labelled Matcha
    const matchaCafes = new Set([...state.visits.filter((v) => v.cafeId && isMatcha(v.drink)).map((v) => v.cafeId),
      ...MyPhotos.all().filter((ph) => ph.cafeId && ph.category === 'drink' && ph.label === 'Matcha').map((ph) => ph.cafeId)]).size;
    const collections = [
      ['Matcha Tour', matchaCafes],
      ['Latte Loop', tour(/latte/i, /matcha/i)],
      ['Cold Brew Circuit', tour(/cold\s*brew/i)]
    ];
    // Weekly rhythm: weeks (Monday start) in a row with a visit. This week never breaks the run.
    const monday = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
    const weeks = new Set(state.visits.filter((v) => v.at).map((v) => ymdOf(monday(new Date(v.at)))));
    const w = monday(new Date());
    if (!weeks.has(ymdOf(w))) w.setDate(w.getDate() - 7);
    let run = 0;
    while (weeks.has(ymdOf(w))) { run += 1; w.setDate(w.getDate() - 7); }

    return `<h2 class="label">Game mode</h2>
      ${diary()}
      <section class="section" aria-labelledby="passport-title">
        ${sectionHead('passport-title', 'Café Passport', 'A stamp for every café you rank.', `<span class="num head-count">${stamped}/${DATA.cafes.length}</span>`)}
        <ul class="passport">${DATA.cafes.map((c) => inAny(c.id)
          ? `<li class="stamp stamped"><span class="small strong">${ICON.check}Stamped</span><span class="stamp-name">${esc(c.name)}</span></li>`
          : `<li class="stamp"><span class="small muted">Open</span><span class="stamp-name">${esc(c.name)}</span></li>`).join('')}</ul>
      </section>
      <section class="section" aria-labelledby="badges-title">
        ${sectionHead('badges-title', 'Badges')}
        <div class="rows">${badges.map(([name, desc, n, of]) => `<div class="row row-static">
          <span class="row-body"><span class="row-name">${name}</span><span class="row-sub">${desc}</span></span>
          <span class="badge-count"><span class="num">${n}/${of}</span>${n >= of ? '<span class="small strong">Earned</span>' : ''}</span></div>`).join('')}</div>
      </section>
      <section class="section" aria-labelledby="unlocks-title">
        ${sectionHead('unlocks-title', 'Score unlocks')}
        <div class="unlocks">${PURPOSES.map((p) => `<div class="unlock">${ring(p, counts[p], 'ring-lg')}
          <span class="strong">${P[p].label}</span><span class="small muted">${counts[p] >= UNLOCK_AT ? 'Scores unlocked' : 'In progress'}</span>
          <span class="sr-only">${Math.min(counts[p], UNLOCK_AT)} of ${UNLOCK_AT}</span></div>`).join('')}</div>
      </section>
      <section class="section" aria-labelledby="collections-title">
        ${sectionHead('collections-title', 'Drink collections', 'Different cafés where you noted that drink.')}
        <div class="rows">${collections.map(([name, n]) => `<div class="row row-static">
          <span class="row-body"><span class="row-name">${name}</span><span class="bar ink" aria-hidden="true"><span style="--value:${Math.min(n, 10) * 10}%"></span></span></span>
          <span class="num">${Math.min(n, 10)}/10</span></div>`).join('')}</div>
      </section>
      <section class="section" aria-labelledby="rhythm-title">
        ${sectionHead('rhythm-title', 'Weekly rhythm')}
        <p>${run ? `${num(run)} ${run === 1 ? 'week' : 'weeks'} in a row with a café visit.` : 'A café visit this week starts a new run.'}</p>
      </section>`;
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
  // closeLabel: null = no extra close button (the content has its own)
  function openModal(titleId, inner, closeLabel = 'Cancel') {
    if (!$modal.innerHTML) modalOpener = document.activeElement;   // a confirm step replaces the menu, keep the first opener
    setBackgroundInert(true);
    const body = `${inner}${closeLabel ? `<button class="btn btn-ghost" data-act="close-modal">${closeLabel}</button>` : ''}`;
    const open = $modal.querySelector('.modal-bg[data-act=close-modal] .modal');
    if (open) {   // already showing a sheet: swap its content, no second slide-in
      open.setAttribute('aria-labelledby', titleId); open.classList.remove('modal-tall'); open.innerHTML = body; open.scrollTop = 0;
    } else {
      $modal.innerHTML = `<div class="modal-bg" data-act="close-modal">
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="${titleId}" data-stop>${body}</div></div>`;
    }
    $modal.querySelector('.modal button, .modal [tabindex]').focus();
  }
  // Confirmation step before anything permanent. confirmAct runs on "yes".
  function confirmModal({ title, body, yes, act, id, k }) {
    openModal('confirm-title', `<h2 id="confirm-title">${title}</h2><p class="muted">${body}</p>
      <div class="action-row"><button class="btn btn-primary grow" data-act="${act}" data-id="${id || ''}" data-k="${k || ''}">${yes}</button>
      <button class="btn btn-ghost" data-act="close-modal">Keep it</button></div>`, null);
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
      <p class="muted small">Re-rank, move or remove. You can undo right after.</p>
      ${rows.map(({ p, s }) => `<div class="manage-row">
        <p class="strong inline-sm">${ICON.purpose(p)}${P[p].label} · ${num('#' + s.rank)} of ${num(s.of)}</p>
        <div class="chips">
          <button class="chip chip-btn" data-act="rerank" data-id="${cafeId}" data-p="${p}">Re-rank</button>
          ${PURPOSES.filter((x) => x !== p).map((x) => `<button class="chip chip-btn" data-act="move" data-id="${cafeId}" data-p="${p}" data-k="${x}">Move to ${P[x].label}</button>`).join('')}
          <button class="chip chip-btn" data-act="remove" data-id="${cafeId}" data-p="${p}">Remove from ${P[p].label}</button>
        </div></div>`).join('')}`);
  }

  // =====================================================================
  // 5. CAFÉ PROFILE EXTRAS
  // =====================================================================

  // ---------- Your photos: one store for the café page AND the Drink diary ----------
  // Each photo: { id, cafeId (or null), by, url (640-pixel JPEG data URL), at, day (visit date),
  //   category ('drink' | 'atmosphere'), label (type), labels (extra), visibility, noteId }
  // The Drink diary reads drink photos from here, so a photo is never stored twice.
  const PHOTO_STORE = 'cafeRank.cafePhotos.v1';
  const LEGACY_DIARY_KEY = 'cafeRank.photos.v1';   // older per-day diary photos, moved into the store once
  const PHOTO_CATS = {
    drink:      { label: 'Drink & food', short: 'Drink', icon: 'cup', types: ['Coffee', 'Matcha', 'Tea', 'Pastry', 'Food', 'Other drink'], extras: ['Iced', 'Hot', 'Latte art', 'Oat milk', 'Sweet', 'Seasonal'] },
    atmosphere: { label: 'Café atmosphere', short: 'Atmosphere', icon: 'chair', types: ['Interior', 'Seating', 'Workspace', 'Decor', 'Exterior'], extras: ['Natural light', 'Outlets', 'Quiet', 'Cozy', 'Plants', 'Window seat'] }
  };
  const VIS = { private: { label: 'Private', icon: 'lock', note: 'Only you' }, public: { label: 'Public', icon: 'people', note: 'Your friends can see it' } };
  const upgradePhoto = (ph) => ({ category: 'drink', label: 'Other drink', labels: [], visibility: 'private', noteId: null, day: ymdOf(ph.at), cafeId: null, ...ph });
  const MyPhotos = {
    all() { try { return (JSON.parse(localStorage.getItem(PHOTO_STORE)) || []).map(upgradePhoto); } catch (e) { return []; } },
    write(list) { localStorage.setItem(PHOTO_STORE, JSON.stringify(list)); },   // throws when storage is full
    byId: (id) => MyPhotos.all().find((ph) => ph.id === id),
    forCafe: (cafeId) => MyPhotos.all().filter((ph) => ph.cafeId === cafeId),
    drinksOn: (day) => MyPhotos.all().filter((ph) => ph.category === 'drink' && ph.day === day),
    // Adds photos; an identical picture already saved for the same café and day is skipped (no duplicates)
    add(items) {
      const all = MyPhotos.all();
      const fresh = items.filter((it) => !all.some((ph) => ph.url === it.url && ph.cafeId === it.cafeId && ph.day === it.day));
      const made = fresh.map((it, i) => ({ id: 'p' + Date.now().toString(36) + i + Math.random().toString(36).slice(2, 5), by: ME.username, at: Date.now(), ...it }));
      MyPhotos.write([...all, ...made]);
      return { added: made, skipped: items.length - fresh.length };
    },
    update(ids, patch) { MyPhotos.write(MyPhotos.all().map((ph) => (ids.includes(ph.id) ? { ...ph, ...patch } : ph))); },
    remove(id) { MyPhotos.write(MyPhotos.all().filter((ph) => ph.id !== id)); },
    detachNote(noteId) { MyPhotos.write(MyPhotos.all().map((ph) => (ph.noteId === noteId ? { ...ph, noteId: null } : ph))); },
    clear() { try { localStorage.removeItem(PHOTO_STORE); localStorage.removeItem(LEGACY_DIARY_KEY); } catch (e) { /* nothing stored */ } },
    // Older diary photos were kept per day without a café: move them in as drink photos
    migrate() {
      let old;
      try { old = JSON.parse(localStorage.getItem(LEGACY_DIARY_KEY)); } catch (e) { old = null; }
      if (!old) return;
      const items = Object.entries(old).map(([day, url]) => {
        const v = visitsOn(day)[0] || {};
        return { cafeId: v.cafeId || null, url, day, category: 'drink', label: isMatcha(v.drink) ? 'Matcha' : 'Other drink', labels: [], visibility: 'private', noteId: null };
      });
      try { MyPhotos.add(items); localStorage.removeItem(LEGACY_DIARY_KEY); } catch (e) { /* keep the old key until there's room */ }
    }
  };

  // ---------- Privacy gate ----------
  // The ONE place that decides who can see a photo or a journal entry, used by
  // every screen: the café page, profiles, "your profile as friends see it".
  // Private items are only ever shown to their owner; public items only to the
  // owner's friends. With a real backend this same rule must run on the server
  // (an API that never returns private rows); this prototype has no server, so
  // the demo accounts' data is filtered here before anything is rendered.
  const areFriends = (a, b) => {
    if (a !== 'me' && b !== 'me') return false;   // demo accounts' friendships aren't modelled
    const other = a === 'me' ? b : a;
    return other === 'friend' || state.friends.includes(other);   // 'friend' = previewing as any friend
  };
  const Visible = {
    canSee: (ownerId, item, viewer = 'me') => ownerId === viewer || (item.visibility === 'public' && areFriends(ownerId, viewer)),
    friendPhotos: (cafeId) => DATA.friendPhotos.filter((ph) => ph.cafeId === cafeId && ph.userId !== 'me' && Visible.canSee(ph.userId, ph))
      .map((ph) => ({ ...ph, day: ph.at })),
    friendNotes: (cafeId) => DATA.friendNotes.filter((n) => n.cafeId === cafeId && Visible.canSee(n.userId, n)),
    photosOf: (userId) => DATA.friendPhotos.filter((ph) => ph.userId === userId && Visible.canSee(userId, ph)).map((ph) => ({ ...ph, day: ph.at })),
    notesOf: (userId) => DATA.friendNotes.filter((n) => n.userId === userId && Visible.canSee(userId, n)),
    myPhotos: (viewer = 'me') => MyPhotos.all().filter((ph) => ph.cafeId && Visible.canSee('me', ph, viewer))
      .map((ph) => ({ ...ph, caption: ph.labels.length ? `${ph.label}, ${ph.labels[0].toLowerCase()}` : ph.label })),
    myNotes: (viewer = 'me') => Object.entries(state.notes).flatMap(([cafeId, list]) => list.map((n) => ({ ...n, cafeId, date: n.date || ymdOf(n.created) })))
      .filter((n) => Visible.canSee('me', n, viewer))
  };

  const photoState = { busy: null, error: null, cafeId: null };   // preparing photos, per café (or 'diary')
  const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
  const MAX_PHOTOS_AT_ONCE = 10;
  const privacyTag = (vis) => `<span class="privacy-tag ${vis}">${ICON[VIS[vis].icon]}${VIS[vis].label}</span>`;
  const catTag = (ph) => `<span class="photo-tag ${ph.category}">${ICON[PHOTO_CATS[ph.category].icon]}${esc(ph.label)}</span>`;

  // The upload button: a real file input (camera on phones, several photos at once)
  // context: cafeId for a café, or day + lock for the Drink diary
  function uploadControl({ inputId, cafeId = null, day = null, lock = null, label }) {
    const key = cafeId || 'diary';
    const busy = photoState.busy === key, err = photoState.cafeId === key ? photoState.error : null;
    return `<div class="upload">
      <input id="${inputId}" class="sr-only photo-input cafe-photo-input" type="file" accept="image/*" multiple data-cafe="${cafeId || ''}" data-day="${day || ''}" data-lock="${lock || ''}"${busy ? ' disabled' : ''}>
      <label class="btn btn-ghost photo-btn${busy ? ' is-busy' : ''}" for="${inputId}" aria-disabled="${busy}">${ICON.camera}${busy ? 'Preparing photos…' : label}</label>
      ${busy ? '<p class="small muted" role="status">Shrinking your photos…</p>' : ''}
      ${formError(inputId + '-error', err)}
    </div>`;
  }

  // One of your photos. In select mode it toggles selection instead of opening.
  function photoTile(ph, { list = [], small = false } = {}) {
    const sel = jp.selecting && jp.cafeId === ph.cafeId;
    const name = `${PHOTO_CATS[ph.category].short}: ${ph.label}, ${VIS[ph.visibility].label.toLowerCase()}`;
    return sel
      ? `<button class="photo${small ? ' photo-sm' : ''} selectable" data-act="toggle-select" data-k="photo" data-id="${ph.id}" aria-pressed="${jp.selected.has('photo:' + ph.id)}" aria-label="Select photo, ${esc(name)}">
          <img src="${ph.url}" alt=""><span class="photo-fallback">Photo unavailable</span><span class="select-mark" aria-hidden="true">${ICON.check}</span>${catTag(ph)}</button>`
      : `<button class="photo${small ? ' photo-sm' : ''}" data-act="view-photo" data-id="${ph.id}" data-list="${list.join(',')}" aria-label="Your photo, ${esc(name)}, open">
          <img src="${ph.url}" alt=""><span class="photo-fallback">Photo unavailable</span>${small ? '' : catTag(ph)}${ph.visibility === 'private' && !small ? `<span class="photo-lock" aria-hidden="true">${ICON.lock}</span>` : ''}</button>`;
  }

  // ---------- Your journal & photos: one timeline per café ----------
  const jp = { cafeId: null, filter: 'all', selecting: false, selected: new Set() };
  let noteEdit = null;   // { cafeId, id (null = new), text, date, labels, visibility, photoIds, error }
  const NOTE_MAX = 1000;
  const noteDay = (n) => n.date || ymdOf(n.created);

  function noteForm(n) {
    const e = noteEdit;
    const photos = MyPhotos.forCafe(e.cafeId);
    return `<form class="note-form" data-cafe="${e.cafeId}" aria-labelledby="note-form-title">
      <h4 id="note-form-title" tabindex="-1">${n ? 'Edit note' : 'New note'}</h4>
      <label class="field"><span class="small strong">Visit date <span class="normal-weight muted">(optional)</span></span>
        <input id="note-date" type="date" value="${esc(e.date || '')}" max="${ymdOf(Date.now())}"></label>
      <label class="field"><span class="small strong">Your note</span>
        <textarea id="note-text" rows="5" maxlength="${NOTE_MAX}" placeholder="What did you order? Where did you sit? Would you go back?"${e.error ? ' aria-invalid="true" aria-describedby="note-error"' : ''}>${esc(e.text)}</textarea></label>
      <p class="small muted counter"><span class="num" id="note-count">${e.text.length}</span>/${num(NOTE_MAX)}</p>
      <p class="small strong" id="note-labels-label">Labels <span class="normal-weight muted">(optional)</span></p>
      <div class="chips" role="group" aria-labelledby="note-labels-label">${DATA.premadeLabels.map((l) => `<button type="button" class="chip chip-btn" data-act="note-label" data-k="${esc(l)}" aria-pressed="${e.labels.includes(l)}">${esc(l)}</button>`).join('')}</div>
      ${photos.length ? `<p class="small strong" id="note-photos-label">Photos from this visit <span class="normal-weight muted">(optional)</span></p>
        <div class="attach" role="group" aria-labelledby="note-photos-label">${photos.map((ph) => `<button type="button" class="photo photo-sm selectable" data-act="note-photo" data-id="${ph.id}" aria-pressed="${e.photoIds.includes(ph.id)}" aria-label="Attach photo: ${esc(ph.label)}, ${num(shortDate(ph.day))}">
          <img src="${ph.url}" alt=""><span class="select-mark" aria-hidden="true">${ICON.check}</span></button>`).join('')}</div>` : ''}
      <p class="small strong" id="note-vis-label">Who can see it</p>
      <div class="chips" role="group" aria-labelledby="note-vis-label">${Object.entries(VIS).map(([k, v]) => `<button type="button" class="chip chip-btn" data-act="note-vis" data-k="${k}" aria-pressed="${e.visibility === k}">${ICON[v.icon]}${v.label} · ${v.note}</button>`).join('')}</div>
      ${formError('note-error', e.error)}
      <div class="action-row"><button type="submit" class="btn btn-primary grow" data-act="save-note">${n ? 'Save changes' : 'Save note'}</button>
        <button type="button" class="btn btn-ghost" data-act="cancel-note">Cancel</button></div>
    </form>`;
  }

  function noteCard(c, n) {
    if (noteEdit && noteEdit.cafeId === c.id && noteEdit.id === n.id) return `<li class="note">${noteForm(n)}</li>`;
    const attached = MyPhotos.forCafe(c.id).filter((ph) => ph.noteId === n.id);
    const sel = jp.selecting && jp.cafeId === c.id;
    const flip = n.visibility === 'private' ? 'public' : 'private';
    return `<li class="note${sel && jp.selected.has('note:' + n.id) ? ' is-selected' : ''}">
      <div class="note-top">
        ${sel ? `<button class="check" data-act="toggle-select" data-k="note" data-id="${n.id}" aria-pressed="${jp.selected.has('note:' + n.id)}" aria-label="Select note">${ICON.check}</button>` : ''}
        <h4 class="note-date" id="note-${n.id}" tabindex="-1">${n.date ? 'Journal entry' : 'Journal entry · no visit date'}<span class="sr-only">${n.date ? ', ' + longDay(n.date) : ''}</span></h4>
        ${privacyTag(n.visibility)}
      </div>
      <p class="note-text">${esc(n.text)}</p>
      ${n.labels.length ? `<div class="tags">${n.labels.map((l) => `<span class="tag">${esc(l)}</span>`).join('')}</div>` : ''}
      ${attached.length ? `<div class="attach">${attached.map((ph) => photoTile(ph, { list: attached.map((x) => x.id), small: true })).join('')}</div>` : ''}
      <p class="small muted">${n.updated ? `Edited ${num(shortDate(ymdOf(n.updated)))}` : `Written ${num(shortDate(ymdOf(n.created)))}`}</p>
      ${sel ? '' : `<div class="note-actions"><button class="link-btn" data-act="edit-note" data-id="${n.id}" aria-label="Edit note${n.date ? ' from ' + longDay(n.date) : ''}">Edit</button>
        <button class="link-btn" data-act="note-privacy" data-id="${n.id}" data-k="${flip}">Make ${flip}</button>
        <button class="link-btn" data-act="delete-note" data-id="${n.id}" aria-label="Delete note${n.date ? ' from ' + longDay(n.date) : ''}">Delete</button></div>`}
    </li>`;
  }

  function journalAndPhotos(c) {
    if (jp.cafeId !== c.id) Object.assign(jp, { cafeId: c.id, filter: 'all', selecting: false, selected: new Set() });
    const notes = Store.notes(c.id);
    const photos = MyPhotos.forCafe(c.id);
    const f = jp.filter;
    const showNotes = f === 'all' || f === 'notes';
    const showPhoto = (ph) => f === 'all' || f === ph.category;
    // Chronological: one group per visit day, newest first. A photo attached to a
    // shown note appears inside that note, not again on its own.
    const shownNoteIds = new Set(showNotes ? notes.map((n) => n.id) : []);
    const loose = photos.filter((ph) => showPhoto(ph) && !(ph.noteId && shownNoteIds.has(ph.noteId)));
    const days = [...new Set([...(showNotes ? notes.map(noteDay) : []), ...loose.map((ph) => ph.day)])].sort().reverse();
    const counts = { all: notes.length + photos.length, notes: notes.length, drink: photos.filter((ph) => ph.category === 'drink').length, atmosphere: photos.filter((ph) => ph.category === 'atmosphere').length };
    const editingNew = noteEdit && noteEdit.cafeId === c.id && !noteEdit.id;
    const n = jp.selected.size;
    const timeline = days.map((d) => {
      const dayNotes = showNotes ? notes.filter((x) => noteDay(x) === d) : [];
      const dayPhotos = loose.filter((ph) => ph.day === d);
      return `<li class="day-group"><h4 class="day-head">${num(longDay(d))}</h4>
        ${dayNotes.length ? `<ul class="journal">${dayNotes.map((x) => noteCard(c, x)).join('')}</ul>` : ''}
        ${dayPhotos.length ? `<div class="photo-grid">${dayPhotos.map((ph) => photoTile(ph, { list: dayPhotos.map((x) => x.id) })).join('')}</div>` : ''}
      </li>`;
    }).join('');
    return `<section class="section" aria-labelledby="jp-title">
      ${sub3('jp-title', 'Your journal & photos', 'Notes and photos from your visits, newest first. New ones are private until you make them public.')}
      ${jp.selecting ? '' : `<div class="toolbar">
        ${editingNew ? '' : `<button class="btn btn-ghost" data-act="new-note" data-id="${c.id}">${ICON.pencil}Write a note</button>`}
        ${uploadControl({ inputId: 'cafe-photo-input', cafeId: c.id, label: 'Add photos' })}
      </div>`}
      ${editingNew ? noteForm(null) : ''}
      ${counts.all ? `<div class="filter-row">
        <div class="chips" role="group" aria-label="Show">${[['all', 'All'], ['notes', 'Notes'], ['drink', 'Drinks'], ['atmosphere', 'Atmosphere']]
          .map(([k, l]) => `<button class="chip chip-btn" data-act="jp-filter" data-k="${k}" aria-pressed="${f === k}">${l} <span class="num muted">${counts[k]}</span></button>`).join('')}</div>
        ${jp.selecting ? '' : '<button class="text-link" data-act="select-start">Select</button>'}
      </div>` : ''}
      ${jp.selecting ? `<div class="bulk-bar" role="region" aria-label="Change privacy for selected items">
        <p class="bulk-count" aria-live="polite"><span class="num">${n}</span> selected</p>
        <button class="btn btn-ghost btn-sm" data-act="select-all">Select all</button>
        <button class="btn btn-primary btn-sm" data-act="bulk-vis" data-k="public"${n ? '' : ' disabled'}>${ICON.people}Make public</button>
        <button class="btn btn-ghost btn-sm" data-act="bulk-vis" data-k="private"${n ? '' : ' disabled'}>${ICON.lock}Make private</button>
        <button class="text-link" data-act="select-done">Done</button>
      </div>` : ''}
      ${timeline ? `<ul class="timeline">${timeline}</ul>`
        : `<p class="small muted">${counts.all ? 'Nothing of this kind yet.' : 'Nothing here yet. Write a note or add photos from your visit: drinks, food or the space itself.'}</p>`}
    </section>`;
  }

  // ---------- Friends' experiences (only what friends made public) ----------
  const friendView = { cafeId: null, filter: 'all', allPhotos: false, label: null, allNotes: false };
  const friendBest = (uid, cafeId, prefer) => {
    if (prefer && Store.userScore(uid, cafeId, prefer) != null) return { p: prefer, sc: Store.userScore(uid, cafeId, prefer) };
    return PURPOSES.map((p) => ({ p, sc: Store.userScore(uid, cafeId, p) })).filter((x) => x.sc != null).sort((a, b) => b.sc - a.sc)[0] || null;
  };
  function friendPhotoTile(ph, { showUser = true, list = [] } = {}) {
    const u = Store.user(ph.userId), c = Store.cafe(ph.cafeId);
    const best = friendBest(u.id, c.id, ph.purpose);
    return `<figure class="photo-card">
      <button class="photo" data-act="view-friend-photo" data-id="${ph.id}" data-list="${list.join(',')}" aria-label="${esc(u.name)}'s photo: ${esc(ph.caption)} at ${esc(c.name)}, open">
        <img src="${esc(ph.img)}" alt="" loading="lazy"><span class="photo-fallback">${esc(ph.caption)}</span>${catTag(ph)}</button>
      <figcaption>
        ${showUser ? `<a class="photo-user" href="#user-${u.id}">${avatar(u, 'avatar-sm')}${handle(u)}</a>` : `<a class="photo-user" href="#cafe-${c.id}">${esc(c.name)}</a>`}
        <span class="small muted">${esc(ph.caption)} · ${num(shortDate(ph.at))}</span>
        ${best ? `<span class="small score-line-sm">${dot(best.p)}<span>${num(best.sc.toFixed(1))} ${P[best.p].label}</span></span>` : ''}
      </figcaption></figure>`;
  }

  function friendsPhotos(c) {
    if (friendView.cafeId !== c.id) Object.assign(friendView, { cafeId: c.id, filter: 'all', allPhotos: false, label: null, allNotes: false });
    const all = Visible.friendPhotos(c.id).sort((a, b) => b.at.localeCompare(a.at));
    const shown = all.filter((ph) => friendView.filter === 'all' || ph.category === friendView.filter);
    const visible = friendView.allPhotos ? shown : shown.slice(0, 4);
    const withPhoto = new Set(all.map((ph) => ph.userId));
    // Friends who ranked it but shared no photo: a line of text, never an empty frame
    const noPhoto = state.friends.filter((id) => !withPhoto.has(id)).map((id) => { const b = friendBest(id, c.id); return b && { u: Store.user(id), ...b }; }).filter(Boolean);
    const count = (k) => all.filter((ph) => k === 'all' || ph.category === k).length;
    return `<section class="section" aria-labelledby="friend-photos-title">
      ${sub3('friend-photos-title', "Friends' photos", `Drinks, food and the space, from friends who've been. ${sampleTag('Sample photos')}`)}
      ${all.length ? `<div class="chips" role="group" aria-label="Show friends' photos">${[['all', 'All'], ['drink', 'Drinks'], ['atmosphere', 'Atmosphere']]
          .map(([k, l]) => `<button class="chip chip-btn" data-act="fp-filter" data-k="${k}" aria-pressed="${friendView.filter === k}">${l} <span class="num muted">${count(k)}</span></button>`).join('')}</div>
        <div class="photo-grid photo-grid-2">${visible.map((ph) => friendPhotoTile(ph, { list: shown.map((x) => x.id) })).join('')}</div>
        ${shown.length > visible.length ? `<button class="btn btn-ghost self-start" data-act="fp-more"><span>Show all ${num(shown.length)} photos</span></button>` : ''}` : ''}
      ${noPhoto.length ? `<ul class="visit-lines">${noPhoto.map(({ u, p, sc }) => `<li>${dot(p)}<span><a href="#user-${u.id}">${handle(u)}</a> ranked it ${num(sc.toFixed(1))} for ${P[p].label} · no photo shared</span></li>`).join('')}</ul>` : ''}
      ${!all.length && !noPhoto.length ? `<p class="small muted">${state.friends.length ? 'None of your friends have shared anything here yet.' : 'Add friends to see their photos here.'} <a href="#friends">Find friends</a></p>` : ''}
    </section>`;
  }

  function friendsNotes(c) {
    const notes = Visible.friendNotes(c.id).sort((a, b) => b.date.localeCompare(a.date));
    // Premade labels, counted across friends' public notes: tap one to filter
    const tally = {};
    notes.forEach((n) => n.labels.forEach((l) => { tally[l] = (tally[l] || 0) + 1; }));
    const labels = Object.entries(tally).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const shown = notes.filter((n) => !friendView.label || n.labels.includes(friendView.label));
    const visible = friendView.allNotes ? shown : shown.slice(0, 3);
    const card = (n) => {
      const u = Store.user(n.userId), best = friendBest(u.id, c.id);
      const ph = n.photoId && Visible.friendPhotos(c.id).find((x) => x.id === n.photoId);
      return `<li class="fnote">
        <div class="fnote-head">${avatar(u, 'avatar-sm')}<a class="photo-user" href="#user-${u.id}">${handle(u)}</a>
          <span class="small muted num">${shortDate(n.date)}</span>
          ${best ? `<span class="small score-line-sm fnote-score">${dot(best.p)}<span>${num(best.sc.toFixed(1))} ${P[best.p].label}</span></span>` : ''}</div>
        <p class="note-text">${esc(n.text)}</p>
        ${n.labels.length ? `<div class="tags">${n.labels.map((l) => `<span class="tag">${esc(l)}</span>`).join('')}</div>` : ''}
        ${ph ? `<div class="attach">${`<button class="photo photo-sm" data-act="view-friend-photo" data-id="${ph.id}" aria-label="${esc(u.name)}'s photo: ${esc(ph.caption)}, open"><img src="${esc(ph.img)}" alt="" loading="lazy"><span class="photo-fallback">${esc(ph.caption)}</span></button>`}</div>` : ''}
      </li>`;
    };
    return `<section class="section" aria-labelledby="friend-notes-title">
      ${sub3('friend-notes-title', "Friends' notes", `What they wrote, the labels they picked and how they ranked it. ${sampleTag('Sample notes')}`)}
      ${labels.length ? `<p class="small strong" id="friends-say">Friends say</p>
        <div class="chips" role="group" aria-labelledby="friends-say">${labels.map(([l, k]) => `<button class="chip chip-btn" data-act="fn-label" data-k="${esc(l)}" aria-pressed="${friendView.label === l}">${esc(l)} <span class="num muted">${k}</span></button>`).join('')}</div>` : ''}
      ${friendView.label ? `<p class="small muted">Showing notes labelled “${esc(friendView.label)}”. <button class="text-link" data-act="fn-label" data-k="${esc(friendView.label)}">Show all</button></p>` : ''}
      ${visible.length ? `<ul class="fnotes">${visible.map(card).join('')}</ul>` : `<p class="small muted">${state.friends.length ? 'None of your friends have written about this café yet.' : 'Add friends to see their notes here.'}</p>`}
      ${shown.length > visible.length ? `<button class="btn btn-ghost self-start" data-act="fn-more"><span>Show all ${num(shown.length)} notes</span></button>` : ''}
    </section>`;
  }

  // ---------- Upload sheet: label each photo before it's saved ----------
  // upload = { items: [{ url, category, label, labels }], cafeId, day, noteId, visibility, lock, edit (photo id), error }
  let upload = null;
  function openUpload(u) {
    if (!$modal.innerHTML) modalOpener = document.activeElement;
    $modal.innerHTML = '';   // replaces any open viewer
    upload = { noteId: null, visibility: 'private', error: null, lock: null, edit: null, ...u };
    setBackgroundInert(true);
    renderUpload(true);
  }
  function renderUpload(first) {
    const key = focusKey(document.activeElement);
    const u = upload;
    const cafes = u.lock ? [...new Set([...visitsOn(u.day).map((v) => v.cafeId).filter(Boolean)])] : [];
    const cafeOptions = [...cafes.map(Store.cafe), ...DATA.cafes.filter((c) => !cafes.includes(c.id)).sort((a, b) => a.name.localeCompare(b.name))];
    const notes = u.cafeId ? Store.notes(u.cafeId) : [];
    const item = (it, i) => {
      const cat = it.category && PHOTO_CATS[it.category];
      const missing = u.error && !it.category;
      return `<fieldset class="upload-item"${missing ? ' aria-invalid="true"' : ''}>
        <legend class="sr-only">Photo ${i + 1} of ${u.items.length}</legend>
        <div class="upload-top"><img class="upload-thumb" src="${it.url}" alt="Photo ${i + 1}">
          <div class="stack-xs"><p class="small strong" id="cat-${i}">${u.items.length > 1 ? `Photo ${num(i + 1)}: what` : 'What'} is it?</p>
            ${u.lock ? `<p class="small">${ICON.cup} Drink & food</p>` : `<div class="chips" role="group" aria-labelledby="cat-${i}">${Object.entries(PHOTO_CATS).map(([k, v]) => `<button type="button" class="chip chip-btn" data-act="up-cat" data-id="${i}" data-k="${k}" aria-pressed="${it.category === k}">${ICON[v.icon]}${v.label}</button>`).join('')}</div>`}
          </div>
          ${u.items.length > 1 ? `<button type="button" class="icon-btn" data-act="up-remove" data-id="${i}" aria-label="Remove photo ${i + 1}">${ICON.close}</button>` : ''}
        </div>
        ${cat ? `<p class="small strong" id="type-${i}">Type</p>
          <div class="chips" role="group" aria-labelledby="type-${i}">${cat.types.map((t) => `<button type="button" class="chip chip-btn" data-act="up-type" data-id="${i}" data-k="${t}" aria-pressed="${it.label === t}">${t}</button>`).join('')}</div>
          <p class="small strong" id="more-${i}">More labels <span class="normal-weight muted">(optional)</span></p>
          <div class="chips" role="group" aria-labelledby="more-${i}">${cat.extras.map((t) => `<button type="button" class="chip chip-btn" data-act="up-extra" data-id="${i}" data-k="${t}" aria-pressed="${it.labels.includes(t)}">${t}</button>`).join('')}</div>
          ${it.category === 'drink' ? '<p class="small muted">Drink photos also go into your Drink diary on this date.</p>' : '<p class="small muted">Atmosphere photos stay on the café page, not in your Drink diary.</p>'}` : ''}
      </fieldset>`;
    };
    const sheet = first ? null : $modal.querySelector('.modal-tall');
    const scroll = sheet ? sheet.scrollTop : 0;
    const inner = `
      <h2 id="upload-title" tabindex="-1">${u.edit ? 'Edit photo details' : u.items.length > 1 ? `Label ${u.items.length} photos` : 'Label your photo'}</h2>
      <p class="muted small">Choose Drink & food or Café atmosphere${u.items.length > 1 ? ' for each one' : ''}. You can change this later.</p>
      ${u.items.map(item).join('')}
      <div class="upload-shared">
        ${u.lock ? `<label class="field"><span class="small strong">Café</span><select id="upload-cafe">
            <option value="">No café</option>${cafeOptions.map((c) => `<option value="${c.id}"${u.cafeId === c.id ? ' selected' : ''}>${esc(c.name)}${cafes.includes(c.id) ? ' (visited this day)' : ''}</option>`).join('')}</select></label>`
          : `<p class="small"><span class="strong">Café:</span> ${esc(Store.cafe(u.cafeId).name)}</p>`}
        <label class="field"><span class="small strong">Visit date</span><input id="upload-date" type="date" value="${esc(u.day)}" max="${ymdOf(Date.now())}"></label>
        ${notes.length ? `<label class="field"><span class="small strong">Add to a journal entry <span class="normal-weight muted">(optional)</span></span><select id="upload-note">
            <option value="">None</option>${notes.map((n) => `<option value="${n.id}"${u.noteId === n.id ? ' selected' : ''}>${n.date ? longDay(n.date) : 'No date'}: ${esc(n.text.slice(0, 40))}${n.text.length > 40 ? '…' : ''}</option>`).join('')}</select></label>` : ''}
        <p class="small strong" id="up-vis-label">Who can see ${u.items.length > 1 ? 'them' : 'it'}</p>
        <div class="chips" role="group" aria-labelledby="up-vis-label">${Object.entries(VIS).map(([k, v]) => `<button type="button" class="chip chip-btn" data-act="up-vis" data-k="${k}" aria-pressed="${u.visibility === k}">${ICON[v.icon]}${v.label} · ${v.note}</button>`).join('')}</div>
      </div>
      ${formError('upload-error', u.error)}
      <div class="action-row"><button class="btn btn-primary grow" data-act="up-save">${u.edit ? 'Save changes' : `Save ${u.items.length > 1 ? num(u.items.length) + ' photos' : 'photo'}`}</button>
        <button class="btn btn-ghost" data-act="up-cancel">Cancel</button></div>`;
    // Re-draw only the sheet's content, so it doesn't slide in again or lose its scroll position
    if (sheet) { sheet.innerHTML = inner; sheet.scrollTop = scroll; }
    else $modal.innerHTML = `<div class="modal-bg"><div class="modal modal-tall" role="dialog" aria-modal="true" aria-labelledby="upload-title" data-stop>${inner}</div></div>`;
    if (first || !refocus(key)) document.getElementById('upload-title').focus({ preventScroll: !first });
  }
  function closeUpload() { upload = null; closeModal(); }
  function saveUpload() {
    const u = upload;
    const missing = u.items.findIndex((it) => !it.category);
    if (missing !== -1) {
      u.error = `Choose Drink & food or Café atmosphere for ${u.items.length > 1 ? `photo ${missing + 1}` : 'your photo'}.`;
      renderUpload(); announce(u.error); return;
    }
    if (u.day > ymdOf(Date.now())) { u.error = "The visit date can't be in the future."; renderUpload(); announce(u.error); return; }
    const meta = (it) => ({ category: it.category, label: it.label || PHOTO_CATS[it.category].types[it.category === 'drink' ? 5 : 0], labels: it.labels, day: u.day, cafeId: u.cafeId || null, noteId: u.noteId || null, visibility: u.visibility });
    let msg;
    try {
      if (u.edit) { MyPhotos.update([u.edit], meta(u.items[0])); msg = 'Photo updated'; }
      else {
        const r = MyPhotos.add(u.items.map((it) => ({ url: it.url, ...meta(it) })));
        const drinks = r.added.filter((ph) => ph.category === 'drink').length;
        const where = u.cafeId ? ` to ${Store.cafe(u.cafeId).name}` : '';
        msg = `${r.added.length === 1 ? 'Photo' : `${r.added.length} photos`} added${where}` + (drinks ? `. ${drinks === 1 ? 'Drink photo' : `${drinks} drink photos`} also in your Drink diary` : '') + (r.skipped ? `. ${r.skipped} already added, skipped` : '');
        if (!r.added.length) msg = 'Already added: nothing new to save';
      }
    } catch (err) {
      u.error = 'This device is out of room for photos. Delete a few and try again.'; renderUpload(); announce(u.error); return;
    }
    upload = null; $modal.innerHTML = ''; setBackgroundInert(!!flow);
    render(); toast(msg); announce(msg + '.');
    const btn = document.querySelector('.photo-btn'); if (btn) document.getElementById(btn.htmlFor)?.focus();
  }

  // ---------- Photo viewer: big picture, labels, privacy, prev / next ----------
  function openViewer(kind, id, list) {
    const ids = list && list.length ? list : [id];
    const i = Math.max(0, ids.indexOf(id));
    const nav = ids.length > 1 ? `<div class="viewer-nav">
        <button class="icon-btn" data-act="viewer-step" data-k="${kind}" data-id="${ids[(i - 1 + ids.length) % ids.length]}" data-list="${ids.join(',')}" aria-label="Previous photo">${ICON.earlier}</button>
        <span class="small muted"><span class="num">${i + 1}</span> of <span class="num">${ids.length}</span></span>
        <button class="icon-btn" data-act="viewer-step" data-k="${kind}" data-id="${ids[(i + 1) % ids.length]}" data-list="${ids.join(',')}" aria-label="Next photo">${ICON.later}</button></div>` : '';
    if (kind === 'mine') {
      const ph = MyPhotos.byId(id);
      if (!ph) { closeModal(); render(); return; }
      const c = ph.cafeId && Store.cafe(ph.cafeId), note = c && ph.noteId && Store.noteById(c.id, ph.noteId);
      openModal('photo-title', `<h2 id="photo-title">Your photo</h2>
        <img class="photo-large" src="${ph.url}" alt="Your ${PHOTO_CATS[ph.category].short.toLowerCase()} photo: ${esc(ph.label)}${c ? ' at ' + esc(c.name) : ''}">
        ${nav}
        <div class="tags">${catTag(ph)}${ph.labels.map((l) => `<span class="tag">${esc(l)}</span>`).join('')}</div>
        <p class="small muted">${c ? esc(c.name) : 'No café'} · visit ${num(longDay(ph.day))}${ph.category === 'drink' ? ' · in your Drink diary' : ''}${note ? ` · with your note “${esc(note.text.slice(0, 40))}${note.text.length > 40 ? '…' : ''}”` : ''}</p>
        <p class="small strong" id="vis-label">Who can see it</p>
        <div class="chips" role="group" aria-labelledby="vis-label">${Object.entries(VIS).map(([k, v]) => `<button class="chip chip-btn" data-act="photo-vis" data-id="${ph.id}" data-k="${k}" data-list="${ids.join(',')}" aria-pressed="${ph.visibility === k}">${ICON[v.icon]}${v.label} · ${v.note}</button>`).join('')}</div>
        <div class="action-row"><button class="btn btn-ghost grow" data-act="edit-photo" data-id="${ph.id}">${ICON.tag}Edit details</button>
          <button class="btn btn-ghost" data-act="ask-delete-photo" data-id="${ph.id}">${ICON.trash}Delete</button></div>`, 'Close');
    } else {
      const ph = DATA.friendPhotos.find((x) => x.id === id);
      if (!ph || !Visible.canSee(ph.userId, ph)) { closeModal(); return; }   // the gate again: never show what isn't visible
      const u = Store.user(ph.userId), c = Store.cafe(ph.cafeId), best = friendBest(u.id, c.id, ph.purpose);
      openModal('photo-title', `<h2 id="photo-title" class="viewer-user">${avatar(u, 'avatar-sm')}${handle(u)}</h2>
        <img class="photo-large" src="${esc(ph.img)}" alt="${esc(u.name)}'s photo: ${esc(ph.caption)} at ${esc(c.name)} (sample illustration)">
        ${nav}
        <div class="tags">${catTag(ph)}${ph.labels.map((l) => `<span class="tag">${esc(l)}</span>`).join('')}</div>
        <p class="small muted">${esc(ph.caption)} at ${esc(c.name)} · ${num(shortDate(ph.at))}${best ? ` · ranked it ${num(best.sc.toFixed(1))} for ${P[best.p].label}` : ''}</p>
        <p>${sampleTag('Sample photo')}</p>`, 'Close');
    }
  }

  // ---------- Events here (sample) ----------
  function eventsHere(c) {
    const list = upcoming((e) => e.cafeId === c.id);
    const past = pastEvents((e) => e.cafeId === c.id);
    return `<section class="section" aria-labelledby="events-here-title">
      ${sub3('events-here-title', 'Upcoming events', `Pop-ups, music, meetups and study sessions here. ${sampleTag('Sample events')}`)}
      ${list.length ? `<ul class="events">${list.map((e) => eventRow(e, { showCafe: false })).join('')}</ul>`
        : '<p class="small muted">Nothing announced here yet.</p>'}
      ${past.length ? `<details class="disclosure past-events"><summary><span>Past events (${num(past.length)})</span>${ICON.chevron}</summary>
        <ul class="events events-past">${past.map((e) => eventRow(e, { showCafe: false, past: true })).join('')}</ul></details>` : ''}
    </section>`;
  }

  // ---------- Friends' Take ----------
  function friendsTake(c) {
    const rows = PURPOSES.map((p) => {
      const t = Store.friendTake(c.id, p);
      const label = `<span class="ft-label">${dot(p)}${P[p].label}</span>`;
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
      return t.n ? `<li><span class="strong">${P[p].label}:</span> ${t.entries.map((e) => `<span class="nowrap">${esc(e.friend.name)} ${num(e.score.toFixed(1))}</span>`).join(' · ')}</li>` : '';
    }).join('');
    const total = new Set(PURPOSES.flatMap((p) => Store.friendTake(c.id, p).entries.map((e) => e.friend.id))).size;
    return `<section class="section" aria-labelledby="ft-title">
      ${sub3('ft-title', "Friends' rankings", `${total ? `Averaged from ${plural(total, 'friend')}' own rankings, one score per purpose.` : 'None of your friends have ranked it yet.'} ${sampleTag('Sample friends')}`)}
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

  function busyAnnouncement(cafeId) {   // reads the one-line description
    const el = document.getElementById('busy-detail-' + cafeId);
    if (el) announce(el.textContent.replace(/\s+/g, ' ').trim());
  }

  // Categories of why people are there (colors = the three purpose marks)
  const BUSY_CAT = { study: 'People studying', social: 'Friends catching up', grab: 'Quick pickups' };
  function busyBar(c) {
    const hours = DATA.busyness[c.id];
    const peak = hours.reduce((a, b) => (b.level > a.level ? b : a));
    const selH = busySelected[c.id] ?? peak.hour;   // no "now": the data isn't live
    const sel = hours.find((d) => d.hour === selH);
    const isFirst = selH === hours[0].hour, isLast = selH === hours[hours.length - 1].hour;
    const line = (d) => `${clock(d.hour)}: ${busyWord(d.level)}, mostly ${BUSY_CAT[mainReason(d.mix)].toLowerCase()}. ${advice(d)}.`;
    // Bars are a tap shortcut for pointer users; keyboard and screen readers use
    // the Earlier / Later buttons and the hour-by-hour text list.
    const bars = hours.map((d) => `<button tabindex="-1" class="busy-col" aria-pressed="${d.hour === selH}" data-act="busy-hour" data-id="${c.id}" data-h="${d.hour}">
        <span class="busy-bar ${mainReason(d.mix)}" style="--level:${d.level}%"></span></button>`).join('');
    const first = hours[0].hour;
    return `<section class="section" aria-labelledby="busy-title">
      ${sub3('busy-title', 'How busy, and why', `A typical day, not a live count. The real app would build this from check-ins. ${sampleTag()}`)}
      <div class="busy-chart" aria-hidden="true">
        <div class="busy-scale"><span>Full</span><span>Half</span><span>Empty</span></div>
        <div class="busy-plot"><div class="busy">${bars}</div></div>
      </div>
      <div class="busy-axis" aria-hidden="true">${[7, 10, 13, 16, 19].map((h) => `<span style="--col:${h - first + 1}">${clock(h)}</span>`).join('')}</div>
      <div class="busy-step">
        <button class="icon-btn" data-act="busy-step" data-id="${c.id}" data-dir="-1" aria-label="Earlier hour"${isFirst ? ' aria-disabled="true"' : ''}>${ICON.earlier}</button>
        <p class="busy-detail" id="busy-detail-${c.id}"><strong>${num(clock(sel.hour))}:</strong> ${busyWord(sel.level)}, mostly ${BUSY_CAT[mainReason(sel.mix)].toLowerCase()}. <span class="busy-advice">${advice(sel)}.</span></p>
        <button class="icon-btn" data-act="busy-step" data-id="${c.id}" data-dir="1" aria-label="Later hour"${isLast ? ' aria-disabled="true"' : ''}>${ICON.later}</button>
      </div>
      <div class="legend" aria-hidden="true">${PURPOSES.map((p) => `<span><span class="swatch ${p}"></span>${BUSY_CAT[p]}</span>`).join('')}</div>
      <div class="sr-only" data-busy-summary>
        <p>Sample data, a typical day. Busiest at ${clock(peak.hour)}, mostly ${BUSY_CAT[mainReason(peak.mix)].toLowerCase()}. Hour by hour:</p>
        <ul>${hours.map((d) => `<li>${line(d)} (${PURPOSES.map((p) => `${d.mix[p]}% ${BUSY_CAT[p].toLowerCase()}`).join(', ')})</li>`).join('')}</ul>
      </div>
    </section>`;
  }

  // ---------- At a glance: essentials, then amenities (sample details labelled) ----------
  function atAGlance(c) {
    const { seats, outlets } = planCounts(c.layout);
    const d = c.details;
    const hasWc = DATA.floorPlans[c.layout].some((it) => it.k === 'restroom');
    const amen = [
      [ICON.bolt, `${num(outlets)} outlets`], [null, `About ${num(seats)} seats`], [hasWc ? null : null, hasWc ? 'Restroom' : 'No restroom'],
      [ICON.wifi, d.wifi ? 'Free Wi-Fi' : 'No Wi-Fi'], [null, d.outdoor ? 'Outdoor seating' : 'Indoor only'], [null, `${NOISE[c.noise]}`], [ICON.clock, `About ${num(c.wait)} min wait`]
    ];
    return `<section class="section" aria-labelledby="facts-title">
      ${sub3('facts-title', 'At a glance', `The essentials. Hours, price and amenities are sample data. ${sampleTag()}`)}
      <dl class="facts">
        <div><dt>Outlets</dt><dd>${num(outlets)}</dd></div>
        <div><dt>Seats</dt><dd>About ${num(seats)}</dd></div>
        <div><dt>Noise</dt><dd>${NOISE[c.noise]}</dd></div>
      </dl>
      <dl class="glance">
        <div><dt>${ICON.pin}Address</dt><dd>${numify(c.address)}</dd></div>
        <div><dt>${ICON.clock}Hours</dt><dd>${numify(d.hours)} <span class="muted small">(sample)</span></dd></div>
        <div><dt>${ICON.tag}Price</dt><dd><span class="num">${esc(d.price)}</span> <span class="muted small">(sample)</span></dd></div>
        <div><dt>${ICON.phone}Phone & website</dt><dd><a class="maps-link" href="${esc(mapsUrl(c))}" target="_blank" rel="noreferrer">On Google Maps<span class="sr-only"> (opens in a new tab)</span></a>
          <span class="muted small">with today's real hours</span></dd></div>
      </dl>
      <p class="small strong" id="amen-${c.id}">Amenities</p>
      <ul class="tags" aria-labelledby="amen-${c.id}">${amen.map(([, t]) => `<li class="tag">${t}</li>`).join('')}</ul>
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

    const g = c.seating;
    const outletSpots = spots('outlet'), windowSpots = spots('window');
    const guide = [
      ['Best for studying', g.study], ['Best for catching up', g.social],
      ['Window seats', windowSpots.length ? `Along the ${[...new Set(windowSpots)].join(' and ')}` : 'No window seating'],
      ['Outlets', outlets ? `${outlets}: ${[...new Set(outletSpots)].join(', ')}` : 'None'],
      ['Quiet corner', g.quiet], ['Communal table', g.communal || 'None'], ['Outdoor seating', g.outdoor || 'None']
    ];
    return `<section class="section" aria-labelledby="plan-title">
      ${sub3('plan-title', 'Where to sit', `Where to go for what, then the room itself. ${sampleTag('Sample layout')}`)}
      <dl class="glance seat-guide">${guide.map(([k, v]) => `<div><dt>${k}</dt><dd>${numify(v)}</dd></div>`).join('')}</dl>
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
  // rerank: update an existing ranking without counting a new visit
  // returnTo: where to land afterwards (the café page when you started there)
  function openFlow({ cafeId, purpose, second = false, ranked = [], moveFrom = null, rerank = false, returnTo = null } = {}) {
    flowOpener = { el: document.activeElement, key: focusKey(document.activeElement) };
    const back = returnTo || (second && justPlaced ? justPlaced.returnTo : null) || (route.name === 'cafe' && cafeId === route.id ? '#cafe-' + cafeId : null);
    if (!second) justPlaced = null;
    const habit = second || moveFrom || rerank ? null : Store.habitPurpose();
    flow = {
      step: cafeId ? 'visit' : 'pick',
      cafeId: cafeId || null,
      purpose: purpose || habit || null,
      autoPurpose: !purpose && !!habit,   // one-way user: skip the "why" question
      showPicker: !!purpose || !habit,
      fromPick: false, feel: null, session: null,
      ranked, second, moveFrom, rerank, returnTo: back, query: ''
    };
    if (rerank) flow.showPicker = false;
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

  // Back arrow on the left, X on the right (both close from the first step)
  function flowHeader(title, backAct) {
    return `<div class="topbar">
      <button class="icon-btn" data-act="${backAct || 'close-flow'}" aria-label="Back">${ICON.back}</button>
      <p class="topbar-title">${title}</p>
      <button class="icon-btn" data-act="close-flow" aria-label="Close">${ICON.close}</button></div>`;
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
      return `<button class="row" data-act="pick-cafe" data-id="${c.id}">
        <span class="row-body"><span class="row-name">${esc(c.name)}</span><span class="row-sub">${esc(c.area)}${lists.length ? ` · ranked for ${lists.map((p) => P[p].label).join(', ')}` : ''}</span></span>
        ${ICON.next}</button>`;
    };
    const group = (title, list) => list.length ? `<h2 class="group-label">${title}</h2><div class="rows">${list.map(row).join('')}</div>` : '';
    return `<div class="screen">
      ${flowHeader('')}
      <h1>Which café?</h1>
      <label class="search">${ICON.search}<input id="cafe-q" data-act="search" type="search" placeholder="Search cafés" aria-label="Search cafés" value="${esc(flow.query)}" autocomplete="off"></label>
      ${cafes.length ? group("You've been", been) + group('New to you', fresh)
        : `<div class="empty">
            <p>No café called “${esc(flow.query.trim())}”. This demo has ${num(DATA.cafes.length)} cafés. In the real app you could add a new one here.</p>
            <button class="btn btn-ghost" data-act="clear-search">Clear search</button>
          </div>`}
    </div>`;
  }

  function flowVisit() {
    const c = Store.cafe(flow.cafeId);
    const p = flow.purpose;
    let purposeBlock;
    if (flow.rerank) {
      const s = Store.standing(c.id, p);
      purposeBlock = `<div class="habit ${p}" role="note">${dot(p)}<p><strong>Updating your ${P[p].label} ranking</strong> (now ${num('#' + s.rank)} of ${num(s.of)}). This doesn't count as a new visit.</p></div>`;
    } else if (flow.autoPurpose && !flow.showPicker) {
      purposeBlock = `<div class="habit ${p}" role="note">
        ${dot(p)}<p><strong>Adding to ${P[p].label}.</strong> Your last ${num(HABIT_RUN)} visits were all ${P[p].label.toLowerCase()}, so we skipped the question.</p>
        <button class="link-btn" data-act="show-picker">Change</button></div>`;
    } else {
      const options = flow.second ? PURPOSES.filter((x) => !flow.ranked.includes(x))
        : flow.moveFrom ? PURPOSES.filter((x) => x !== flow.moveFrom) : PURPOSES;
      const title = flow.second ? 'Also rank it for' : flow.moveFrom ? `Move from ${P[flow.moveFrom].label} to` : 'What was this visit for?';
      purposeBlock = `<p class="label" id="purpose-label">${title}</p>
        <div class="chips" role="group" aria-labelledby="purpose-label">
          ${options.map((x) => `<button class="chip chip-btn" aria-pressed="${x === p}" data-act="pick-purpose" data-p="${x}">${dot(x)}${P[x].label}</button>`).join('')}
        </div>`;
    }
    const existing = p ? Store.standing(c.id, p) : null;
    const feelBlock = p
      ? `<p class="label" id="feel-label">How was it ${P[p].for}?</p>
        <div class="feel" role="group" aria-labelledby="feel-label">${FEELS.map((f) => `<button data-act="pick-feel" data-f="${f.id}"><span class="face">${ICON.face(f.mouth)}</span>${f.label}</button>`).join('')}</div>
        ${existing && !flow.rerank ? `<p class="muted small">Already ${num('#' + existing.rank)} in your ${P[p].label} list. This visit re-ranks it.</p>` : ''}`
      : '<p class="muted small">Pick one, then say how it was.</p>';
    const back = flow.fromPick ? 'back-pick' : null;
    const header = flow.second ? 'Rank another purpose' : flow.moveFrom ? 'Move a ranking' : flow.rerank ? 'Re-rank' : 'This visit';
    return `<div class="screen">
      ${flowHeader(header, back)}
      ${pageHead(esc(c.name), esc(c.area))}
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
        <button class="purpose-pill" data-act="change-purpose" aria-label="${P[p].label}, change purpose">${dot(p)}${P[p].label}${ICON.chevron}</button>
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
    const newStamp = !PURPOSES.some((x) => Store.list(x).some((e) => e.cafeId === cafeId));   // new to every list
    const before = Store.standing(cafeId, p);   // already in this list: show where it was
    const realVisit = !flow.second && !flow.moveFrom && !flow.rerank;   // only real visits count toward the habit
    const r = Store.commit(flow.session, realVisit);
    if (flow.moveFrom) Store.remove(cafeId, flow.moveFrom);
    const habitAfter = Store.habitPurpose();
    const habitNote = !habitBefore && habitAfter
      ? `Your last ${HABIT_RUN} visits were all ${P[p].label.toLowerCase()}, so next time we'll skip the "what for" question.`
      : habitBefore && !habitAfter ? 'Back to asking what each visit was for.' : '';
    justPlaced = { ...r, cafeId, purpose: p, undo, habitNote, newStamp, moved: flow.moveFrom, was: before && before.rank !== r.rank || (before && flow.rerank) ? before.rank : null,
      returnTo: flow.returnTo, ranked: [...new Set([...flow.ranked, ...PURPOSES.filter((x) => Store.standing(cafeId, x))])],
      visitId: realVisit ? state.visits[state.visits.length - 1].id : null, drinkOpen: false };
    announce(`${Store.cafe(cafeId).name} ${before ? 'updated to' : 'placed'} number ${r.rank} ${P[p].for}, out of ${r.of}${before ? `, was number ${before.rank}` : ''}. ` +
      (r.justUnlocked ? `Scores unlocked for ${P[p].label}.` : r.unlocked ? `Score ${r.score.toFixed(1)}.` : `${Store.needToUnlock(p)} more to unlock scores.`) +
      (habitNote ? ' ' + habitNote : '') + (newStamp && state.gameMode ? ' New stamp in your Café Passport.' : ''));
    pendingFocusId = 'placed-title';
    closeFlow(flow.returnTo || '#lists-' + p);
  }

  // =====================================================================
  // 7. EVENTS
  // =====================================================================
  const actions = {
    // navigation
    'list-tab': (t) => go('#lists-' + t.dataset.p),
    'explore-tab': (t) => go(t.dataset.p === 'all' ? '#explore' : '#explore-' + t.dataset.p),
    'open-cafe': (t) => go('#cafe-' + t.dataset.id),
    'go-list': (t) => go('#lists-' + t.dataset.p),
    // Back goes to the previous in-app screen; opened directly, it goes up a level
    'back': () => { if (prevRoute) history.back(); else go(route.name === 'user' ? '#friends' : '#explore'); },
    'see-all-study': () => { pendingScrollId = 'all-cafes'; go('#explore-study'); },
    'open-demo': () => openDemoMenu(),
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
      MyPhotos.clear(); diaryMonth = null; diaryDay = null; upload = null;
      Object.assign(jp, { cafeId: null, selecting: false, selected: new Set() }); friendView.cafeId = null;
      noteEdit = null; friendQuery = ''; Object.assign(photoState, { busy: null, error: null, cafeId: null });
      Object.values(friendTimers).forEach(clearTimeout);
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

    // friends
    'clear-friend-search': () => { friendQuery = ''; render(); document.getElementById('friend-q').focus(); },
    'friend-add': (t) => {
      const u = Store.user(t.dataset.id);
      Store.sendRequest(u.id); render();
      toast(`Friend request sent to @${u.username}`); announce(`Request sent to @${u.username}.`);
      if (u.autoAccept) scheduleAccept(u.id);
    },
    'friend-cancel': (t) => {
      const u = Store.user(t.dataset.id);
      clearTimeout(friendTimers[u.id]); Store.cancelRequest(u.id); render();
      toast(`Request to @${u.username} cancelled`); announce('Request cancelled.');
    },
    'friend-accept': (t) => {
      const u = Store.user(t.dataset.id);
      Store.acceptRequest(u.id); render();
      toast(`You and @${u.username} are now friends`); announce(`You and ${u.name} are now friends. Their scores now count in your averages.`);
    },
    'friend-decline': (t) => {
      const u = Store.user(t.dataset.id), undo = Store.snapshot();
      Store.declineRequest(u.id); render();
      toast(`Declined @${u.username}`, undo); announce('Request declined. Undo is available for a few seconds.');
    },
    'friend-remove': (t) => {
      const u = Store.user(t.dataset.id);
      confirmModal({ title: `Remove @${u.username}?`, body: `${esc(u.name)}'s scores and photos leave your Explore averages and café pages. You can add them again later.`, yes: 'Remove friend', act: 'confirm-remove-friend', id: u.id });
    },
    'confirm-remove-friend': (t) => {
      const u = Store.user(t.dataset.id);
      Store.removeFriend(u.id); closeModal(); render();
      toast(`Removed @${u.username}`); announce(`Removed ${u.name} from your friends.`);
    },

    // photos: view, privacy, edit, delete
    'view-photo': (t) => openViewer('mine', t.dataset.id, (t.dataset.list || '').split(',').filter(Boolean)),
    'view-friend-photo': (t) => openViewer('friend', t.dataset.id, (t.dataset.list || '').split(',').filter(Boolean)),
    'viewer-step': (t) => openViewer(t.dataset.k, t.dataset.id, t.dataset.list.split(',')),
    'photo-vis': (t) => {
      MyPhotos.update([t.dataset.id], { visibility: t.dataset.k });
      render(); openViewer('mine', t.dataset.id, t.dataset.list.split(',').filter(Boolean));
      const msg = t.dataset.k === 'public' ? 'Photo is public: your friends can see it' : 'Photo is private: only you can see it';
      toast(msg); announce(msg + '.');
    },
    'edit-photo': (t) => {
      const ph = MyPhotos.byId(t.dataset.id);
      openUpload({ edit: ph.id, items: [{ url: ph.url, category: ph.category, label: ph.label, labels: ph.labels.slice() }], cafeId: ph.cafeId, day: ph.day,
        noteId: ph.noteId, visibility: ph.visibility, lock: ph.cafeId ? null : 'drink' });
    },
    'ask-delete-photo': (t) => confirmModal({ title: 'Delete this photo?', body: "It's removed from this device, your journal and your Drink diary, and can't be undone.", yes: 'Delete photo', act: 'confirm-delete-photo', id: t.dataset.id }),
    'confirm-delete-photo': (t) => {
      MyPhotos.remove(t.dataset.id); closeModal({ refocusOpener: false }); render(); focusHeading($view);
      toast('Photo deleted'); announce('Photo deleted.');
    },
    // upload sheet
    'up-cat': (t) => { const it = upload.items[+t.dataset.id]; if (it.category !== t.dataset.k) Object.assign(it, { category: t.dataset.k, label: null, labels: [] }); upload.error = null; renderUpload(); },
    'up-type': (t) => { const it = upload.items[+t.dataset.id]; it.label = it.label === t.dataset.k ? null : t.dataset.k; renderUpload(); },
    'up-extra': (t) => { const it = upload.items[+t.dataset.id]; it.labels = it.labels.includes(t.dataset.k) ? it.labels.filter((x) => x !== t.dataset.k) : [...it.labels, t.dataset.k]; renderUpload(); },
    'up-remove': (t) => { upload.items.splice(+t.dataset.id, 1); renderUpload(true); announce('Photo removed from this upload.'); },
    'up-vis': (t) => { upload.visibility = t.dataset.k; renderUpload(); },
    'up-save': () => saveUpload(),
    'up-cancel': () => { closeUpload(); announce('Photos not added.'); },
    // journal & photos: filters, selection and bulk privacy
    'jp-filter': (t) => { jp.filter = t.dataset.k; render(); },
    'select-start': () => { jp.selecting = true; jp.selected = new Set(); render(); document.querySelector('[data-act=select-all]').focus(); announce('Select notes and photos, then make them public or private.'); },
    'select-done': () => { jp.selecting = false; jp.selected = new Set(); render(); document.querySelector('[data-act=select-start]')?.focus(); },
    'select-all': () => {
      jp.selected = new Set([...Store.notes(jp.cafeId).map((n) => 'note:' + n.id), ...MyPhotos.forCafe(jp.cafeId).map((ph) => 'photo:' + ph.id)]);
      render(); announce(`${jp.selected.size} selected.`);
    },
    'toggle-select': (t) => { const k = t.dataset.k + ':' + t.dataset.id; if (jp.selected.has(k)) jp.selected.delete(k); else jp.selected.add(k); render(); },
    'bulk-vis': (t) => {
      const ids = [...jp.selected];
      const noteIds = ids.filter((k) => k.startsWith('note:')).map((k) => k.slice(5));
      const photoIds = ids.filter((k) => k.startsWith('photo:')).map((k) => k.slice(6));
      if (noteIds.length) Store.setNoteVisibility(jp.cafeId, noteIds, t.dataset.k);
      if (photoIds.length) MyPhotos.update(photoIds, { visibility: t.dataset.k });
      jp.selecting = false; jp.selected = new Set(); render();
      const msg = `${ids.length} ${ids.length === 1 ? 'item is' : 'items are'} now ${t.dataset.k}`;
      toast(msg); announce(msg + '.'); document.getElementById('jp-title').setAttribute('tabindex', '-1'); document.getElementById('jp-title').focus();
    },
    'note-privacy': (t) => {
      Store.setNoteVisibility(route.id, [t.dataset.id], t.dataset.k); pendingFocusId = 'note-' + t.dataset.id; render();
      const msg = t.dataset.k === 'public' ? 'Note is public: your friends can see it' : 'Note is private: only you can see it';
      toast(msg); announce(msg + '.');
    },
    // friends' experiences: filters
    'fp-filter': (t) => { friendView.filter = t.dataset.k; friendView.allPhotos = false; render(); },
    'fp-more': () => { friendView.allPhotos = true; render(); announce('Showing all photos.'); },
    'fn-label': (t) => { friendView.label = friendView.label === t.dataset.k ? null : t.dataset.k; friendView.allNotes = false; render(); },
    'fn-more': () => { friendView.allNotes = true; render(); announce('Showing all notes.'); },
    'jump': (t) => { const el = document.getElementById(t.dataset.k); el.setAttribute('tabindex', '-1'); el.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' }); el.focus({ preventScroll: true }); },

    // journal
    'new-note': (t) => { noteEdit = { cafeId: t.dataset.id, id: null, text: '', date: ymdOf(Date.now()), labels: [], visibility: 'private', photoIds: [], error: null }; render(); document.getElementById('note-text').focus(); },
    'edit-note': (t) => {
      const n = Store.noteById(route.id, t.dataset.id);
      noteEdit = { cafeId: route.id, id: n.id, text: n.text, date: n.date, labels: n.labels.slice(), visibility: n.visibility, error: null,
        photoIds: MyPhotos.forCafe(route.id).filter((ph) => ph.noteId === n.id).map((ph) => ph.id) };
      render(); document.getElementById('note-text').focus();
    },
    'note-label': (t) => { const l = t.dataset.k; noteEdit.labels = noteEdit.labels.includes(l) ? noteEdit.labels.filter((x) => x !== l) : [...noteEdit.labels, l]; render(); },
    'note-vis': (t) => { noteEdit.visibility = t.dataset.k; render(); },
    'note-photo': (t) => { const id = t.dataset.id; noteEdit.photoIds = noteEdit.photoIds.includes(id) ? noteEdit.photoIds.filter((x) => x !== id) : [...noteEdit.photoIds, id]; render(); },
    'cancel-note': () => { const id = noteEdit && noteEdit.id; noteEdit = null; render(); (document.getElementById(id ? 'note-' + id : 'jp-title') || {}).focus?.(); announce('Note not saved.'); },
    'save-note': (t, e) => { e.preventDefault(); saveNote(); },
    'delete-note': (t) => confirmModal({ title: 'Delete this note?', body: "It's removed from your journal and can't be undone. Its photos stay in your photos.", yes: 'Delete note', act: 'confirm-delete-note', id: t.dataset.id }),
    'confirm-delete-note': (t) => {
      Store.deleteNote(route.id, t.dataset.id); MyPhotos.detachNote(t.dataset.id);
      if (noteEdit && noteEdit.id === t.dataset.id) noteEdit = null;
      closeModal({ refocusOpener: false }); pendingFocusId = 'jp-title'; render();
      toast('Note deleted'); announce('Note deleted.');
    },
    'dismiss-tip': () => { Store.set('tipSeen', true); render(); focusHeading($view); },
    'toggle-ask': () => { Store.set('alwaysAsk', !state.alwaysAsk); render(); },
    'toggle-game': () => {
      Store.set('gameMode', !state.gameMode); render();
      announce(state.gameMode ? 'Game mode on. Your diary, passport and badges are below.' : 'Game mode off. Your progress is kept.');
    },
    'diary-month': (t) => {
      if (t.disabled) return;
      const now = new Date(), cur = diaryMonth || { y: now.getFullYear(), m: now.getMonth() };
      const d = new Date(cur.y, cur.m + Number(t.dataset.dir), 1);
      diaryMonth = { y: d.getFullYear(), m: d.getMonth() };
      render();
      announce(d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }));
    },
    'diary-day': (t) => { diaryDay = t.dataset.k; photoState.error = null; render(); announce(document.getElementById('day-title').textContent); },

    // café profile: move or remove a ranking
    'manage': (t) => openManage(t.dataset.id),
    'rerank': (t) => { closeModal({ refocusOpener: false }); openFlow({ cafeId: t.dataset.id, purpose: t.dataset.p, rerank: true }); },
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
    if (id === 'note-text' || id === 'note-date') {   // journal draft: keep it, no re-render
      if (!noteEdit) return;
      if (id === 'note-text') { noteEdit.text = e.target.value; document.getElementById('note-count').textContent = e.target.value.length; }
      else noteEdit.date = e.target.value || null;
      return;
    }
    if (id !== 'cafe-q' && id !== 'explore-q' && id !== 'friend-q') return;
    const pos = e.target.selectionStart;
    if (id === 'cafe-q') {
      if (!flow) return;
      flow.query = e.target.value;
      renderFlow();
    } else if (id === 'friend-q') {
      friendQuery = e.target.value;
      render();
      clearTimeout(searchAnnounceTimer);
      searchAnnounceTimer = setTimeout(() => {
        const n = Store.findUsers(friendQuery).length;
        announce(friendQuery.trim() ? (n ? `${n} ${n === 1 ? 'person' : 'people'} found.` : 'No one found.') : 'Showing your friends.');
      }, 600);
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

  // Photos picked on a café page, in the just-placed banner or in the Drink diary:
  // check them, shrink each to a 640-pixel JPEG, then ask for labels before saving.
  async function preparePhotos(input) {
    const files = [...input.files], cafeId = input.dataset.cafe || null, day = input.dataset.day || ymdOf(Date.now()), lock = input.dataset.lock || null;
    const key = cafeId || 'diary';
    input.value = '';   // picking the same files again still fires "change"
    Object.assign(photoState, { cafeId: key, error: null, busy: null });
    const ok = files.filter((f) => f.type.startsWith('image/') && f.size <= MAX_PHOTO_BYTES).slice(0, MAX_PHOTOS_AT_ONCE);
    const notes = [];
    if (files.some((f) => !f.type.startsWith('image/'))) notes.push(files.length > 1 ? "Some files weren't photos and were left out." : "That file isn't a photo. Pick a JPG or PNG image.");
    if (files.some((f) => f.type.startsWith('image/') && f.size > MAX_PHOTO_BYTES)) notes.push('Photos over 20 MB were left out.');
    if (files.filter((f) => f.type.startsWith('image/')).length > MAX_PHOTOS_AT_ONCE) notes.push(`Up to ${MAX_PHOTOS_AT_ONCE} photos at a time.`);
    if (!ok.length) { photoState.error = notes.join(' ') || 'No photos picked.'; render(); announce(photoState.error); return; }
    photoState.busy = key; render(); announce('Preparing photos…');
    const items = [];
    for (const f of ok) {
      try { items.push({ url: await shrinkPhoto(f), category: lock, label: null, labels: [] }); } catch (err) { notes.push(`${f.name || 'A photo'} couldn't be opened. Try a JPG or PNG.`); }
    }
    photoState.busy = null; photoState.error = notes.length ? notes.join(' ') : null;
    const lastVisit = !cafeId && lock ? visitsOn(day)[0] : null;
    render();
    if (items.length) openUpload({ items, cafeId: cafeId || (lastVisit && lastVisit.cafeId) || null, day, lock, noteId: null });
    else announce(photoState.error);
  }
  // Journal: Enter in the date field submits the form; never reload the page
  document.addEventListener('submit', (e) => { if (e.target.classList.contains('note-form')) { e.preventDefault(); saveNote(); } });
  function saveNote() {
    if (!noteEdit) return;
    const e0 = noteEdit;
    const text = noteEdit.text.trim();
    if (!text) { noteEdit.error = 'Write something before saving.'; render(); document.getElementById('note-text').focus(); announce(noteEdit.error); return; }
    if (noteEdit.date && noteEdit.date > ymdOf(Date.now())) { noteEdit.error = "The visit date can't be in the future."; render(); document.getElementById('note-date').focus(); announce(noteEdit.error); return; }
    const wasEdit = !!noteEdit.id;
    const id = Store.saveNote(noteEdit.cafeId, { id: noteEdit.id, text: text.slice(0, NOTE_MAX), date: noteEdit.date, labels: e0.labels, visibility: e0.visibility });
    // attach / detach photos: a photo belongs to at most one note
    const mine = MyPhotos.forCafe(e0.cafeId);
    MyPhotos.update(mine.filter((ph) => ph.noteId === id && !e0.photoIds.includes(ph.id)).map((ph) => ph.id), { noteId: null });
    MyPhotos.update(e0.photoIds, { noteId: id });
    noteEdit = null; pendingFocusId = 'note-' + id; render();
    toast(wasEdit ? 'Note updated' : 'Note saved'); announce(wasEdit ? 'Note updated.' : 'Note saved to your journal.');
  }
  // Pictures that fail to load show their caption text instead of a broken frame
  document.addEventListener('error', (e) => {
    const box = e.target.tagName === 'IMG' && e.target.closest('.photo');
    if (box) box.classList.add('broken');
  }, true);
  // Demo accounts with autoAccept say yes after a moment, like a friend tapping Accept
  function scheduleAccept(id) {
    clearTimeout(friendTimers[id]);
    friendTimers[id] = setTimeout(() => {
      if (Store.relation(id) !== 'outgoing') return;
      const u = Store.user(id);
      Store.acceptRequest(id);
      if (!flow) render();
      toast(`@${u.username} accepted your friend request`); announce(`${u.name} accepted your friend request.`);
    }, 1500);
  }

  // File pickers and the upload sheet's fields
  document.addEventListener('change', async (e) => {
    if (e.target.classList.contains('cafe-photo-input') && e.target.files && e.target.files[0]) { preparePhotos(e.target); return; }
    if (upload && ['upload-cafe', 'upload-date', 'upload-note'].includes(e.target.id)) {   // upload sheet fields: keep, no re-render
      const k = { 'upload-cafe': 'cafeId', 'upload-date': 'day', 'upload-note': 'noteId' }[e.target.id];
      upload[k] = e.target.value || (k === 'day' ? ymdOf(Date.now()) : null);
      if (k === 'cafeId') { upload.noteId = null; renderUpload(); document.getElementById('upload-cafe').focus(); }   // its journal entries change
      return;
    }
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
    if (upload) closeUpload();
    else if ($modal.innerHTML) closeModal();
    else if (flow) closeFlow();
  });

  // Each history entry remembers its scroll position, so Back returns you to where you were
  let scrollSaveTimer;
  history.scrollRestoration = 'manual';   // we restore it ourselves, after the screen is drawn
  window.addEventListener('scroll', () => {
    clearTimeout(scrollSaveTimer);
    scrollSaveTimer = setTimeout(() => history.replaceState({ ...(history.state || {}), y: Math.round(window.scrollY) }, ''), 150);
  }, { passive: true });

  window.addEventListener('hashchange', () => {
    clearTimeout(scrollSaveTimer);   // a pending save belongs to the screen we're leaving
    // Leaving a screen (a link, Back or Forward) closes anything open on top of it
    if (flow) { flow = null; flowOpener = null; $overlay.innerHTML = ''; document.body.style.overflow = ''; }
    if ($modal.innerHTML) { upload = null; $modal.innerHTML = ''; modalOpener = null; }
    setBackgroundInert(false);
    prevRoute = route;
    route = parseHash();   // may open the demo menu
    const sameScreen = prevRoute.name === route.name && prevRoute.id === route.id;   // e.g. switching a tab or an events filter
    const scrollWanted = pendingScrollId;   // e.g. "All study spots" jumps to the list
    const savedY = history.state && history.state.y;   // set when we come back with Back / Forward
    if (!scrollWanted) window.scrollTo(0, 0);
    render({ moveFocus: !sameScreen });
    if (!scrollWanted && savedY) window.scrollTo(0, savedY);
  });

  // start
  Store.load();
  MyPhotos.migrate();   // older per-day diary photos join the one photo store
  state.requests.outgoing.filter((id) => (Store.user(id) || {}).autoAccept).forEach(scheduleAccept);   // a request sent before a reload
  route = parseHash();
  render();
  if (history.state && history.state.y) window.scrollTo(0, history.state.y);   // a reload keeps your place
})();
