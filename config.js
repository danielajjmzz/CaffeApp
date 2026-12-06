/* =====================================================================
   config.js: settings that differ per deployment. Loaded before app.js.

   Google Maps key (optional). Leave it empty and the app still works:
   maps are replaced by "The map did not load here…" plus each café's
   address and an "Open in Google Maps" link.

   To turn maps on:
   1. Google Cloud Console → APIs & Services → enable "Maps JavaScript API".
   2. Credentials → Create credentials → API key.
   3. Restrict the key (REQUIRED before committing it, because this file is public):
        - Application restrictions → Websites (HTTP referrers):
            https://danielajjmzz.github.io/*
            http://localhost:*
        - API restrictions → Restrict key → Maps JavaScript API only.
   4. Paste the key between the quotes below.

   Never commit a key without those restrictions.
   ===================================================================== */
window.MAPS_KEY = '';
