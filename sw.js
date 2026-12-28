/* FULL NPPL INSIDER — service worker
   Network-first for pages/CSS/JS/data (cache fallback offline); cache-first for images;
   network-first for live weather/NOTAM APIs. Cross-origin requests (rain radar, map and satellite tiles,
   Open-Meteo, MET Norway, Windy) are not handled here at all, so they always come live from the network. */
/* LIVE build. Live and preview share the same github.io origin, so this worker only
   deletes its own caches: older live caches ('nppl-live-*') and the pre-2026-10-30 live
   caches ('nppl-insider-*'). Preview caches ('nppl-preview-*') are left alone. */
const CACHE_PREFIX = 'nppl-live-';
const OLD_LIVE_PREFIXES = [CACHE_PREFIX, 'nppl-insider-'];
const CACHE_VERSION = CACHE_PREFIX + 'v101-20261228-study-tiles-crp1-swap';
/* v66: farm strips, microlight and gliding sites mapped only in OpenStreetMap (data/uk-airstrips.js). */
/* v64: recorded radio voice clips. Their file names are content hashes in a versioned folder, so they never change:
   cache-first in their own cache that survives app updates (only a new voice set, a new folder, replaces it). */
const VOICE_CACHE = 'nppl-voice-v1';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest?v=v89',
  './css/styles.css',
  './css/logbook.css',
  './assets/icons/icon-192.png?v=v89',
  './assets/icons/icon-512.png?v=v89',
  './assets/icons/apple-touch-icon.png?v=v89',
  './assets/icons/icon-maskable-512.png?v=v89',
  './assets/icons/favicon-32.png?v=v89',
  './assets/icons/splash-logo.jpg?v=v89',
  './assets/img/splash-portrait.jpg?v=v89',
  './assets/img/splash-landscape.jpg?v=v89',
  './assets/img/logo-small.jpg?v=v89',
  './assets/img/web.svg',
  './assets/img/space-opt-c.webp',
  './assets/img/logo-plane.png',
  './assets/img/logo-plane-stbd.png',
  './assets/img/c42/ext-elec.svg',
  './assets/img/c42/ext-prop.svg',
  './assets/img/c42/ext-fuel.svg',
  './assets/img/c42/dep-power.svg',
  './assets/video/circuit-poster.jpg',
  './data/lessons.js',
  './data/flashcards.js',
  './data/questions.js',
  './data/videos.js',
  './data/emergencies.js',
  './data/landing.js',
  './data/circuits.js',
  './data/c42-checks.js',
  './data/trip-plan.js',
  './data/glossary.js',
  './data/aircraft.js',
  './data/chart-legend.js',
  './data/flight-prep.js',
  './data/i18n.js',
  './data/i18n-content/index.js',
  './js/i18n.js',
  './js/storage.js',
  './js/backup.js',
  './js/aircraft-pref.js',
  './js/audio.js',
  './js/animations.js',
  './js/youtube.js',
  './js/skills.js',
  './js/logbook-core.js',
  './js/logbook-ui.js',
  './js/c42-checks-ui.js',
  './js/trip-plan-ui.js',
  './js/glossary-ui.js',
  './js/search-ui.js',
  './js/aircraft-ui.js',
  './js/chart-ui.js',
  './js/flight-prep-ui.js',
  './js/app.js',
  './js/fx-plane.js',
  './js/vendor/three/three.module.min.js',
  './js/vendor/three/three.core.js',
  './js/vendor/three/GLTFLoader.js',
  './js/vendor/three/BufferGeometryUtils.js',
  './js/vendor/three/SkeletonUtils.js',
  './assets/models/c172-kog-thorns.glb',
  './js/airfield-hours.js',
  './js/glossary.js',
  './js/airfield-weather.js',
  './js/wx-warnings.js',
  './js/wx-airfield.js',
  './js/fly-check.js',
  './js/live-weather-ui.js',
  './js/notams-geom.js',
  './js/notams-ui.js',
  './js/help-terms.js',
  './js/nav-calc.js',
  './js/route-chart-core.js',
  './js/fly-nav-core.js',
  './js/fly-nav.js',
  './js/route-chart-ui.js',
  './js/radio-voice-text.js',
  './js/radio-voice.js',
  './audio/radio/manifest.json',
  './js/chart500.js',
  './js/airfield-layout.js',
  './js/aerodromes.js',
  './js/circuits.js',
  './assets/fonts/RobotoCondensed-var.woff2',
  './data/uk-chart-data.js',
  './data/uk-runways.js',
  './data/uk-circuits.js',
  './data/uk-aerodromes.js',
  './data/uk-windsocks.js',
  './data/uk-airstrips.js',
  './data/chart-mef.js',
  './data/chart-obstacles.js',
  './css/fly-check.css',
  './js/vendor/leaflet/leaflet.js',
  './js/vendor/leaflet/leaflet.css',
  './js/airfields-ui.js',
  './css/flight-computer.css',
  './js/flight-computer-core.js',
  './js/flight-computer-ui.js',
  './js/crp-drills-ui.js',
  './js/frtol-drills-ui.js',
  './js/daily-packs-ui.js',
  './data/signs-signals.js',
  './data/law-currency.js',
  './data/met-daily.js',
  './js/app-clock.js',
  './js/pwa.js',
  './data/crp-drills.js',
  './data/frtol-drills.js',
  './data/airfields.js',
  './data/airfields-detail.js',
  './data/airfields-geo.js',
  './data/wx-airfields.js',
  './data/taxi-diagrams.js',
  './data/circuit-diagrams.js',
  './js/taxi-ui.js',
  './css/lesson-content.css',
  './assets/img/c42/ext-oil.svg',
  './assets/img/c42/ext-nose.svg',
  './assets/img/c42/ext-doors.svg',
  './assets/img/c42/ext-wings.svg',
  './assets/img/c42/ext-ail.svg',
  './assets/img/c42/ext-bag.svg',
  './assets/img/c42/ext-fuse.svg',
  './assets/img/c42/ext-hs.svg',
  './assets/img/c42/ext-elev.svg',
  './assets/video/c42-circuit-poster.jpg',
  './js/lesson-widgets.js',
  './js/vfrchart-data.js',
  './img/chart-relief.jpg',
  './assets/img/tiles/study.webp',
  './assets/img/tiles/exams.webp',
  './assets/img/tiles/airfields.webp',
  './assets/img/tiles/plan.webp',
  './assets/img/tiles/chart.webp',
  './assets/img/tiles/log.webp',
  './assets/img/tiles/weather.webp',
  './assets/img/tiles/notam.webp',
  './assets/img/tiles/bg/study-law.webp',
  './assets/img/tiles/bg/aidfull-flashcards-v101.webp',
  './assets/img/tiles/bg/aidfull-computer-v101.webp',
  './assets/img/tiles/bg/aidfull-crp-v101.webp',
  './assets/img/tiles/bg/aidfull-frtol-v101.webp',
  './assets/img/tiles/bg/aidfull-metar-v101.webp',
  './assets/img/tiles/bg/aidfull-lawcurrency-v101.webp',
  './assets/img/tiles/bg/aidfull-signs-v101.webp',
  './assets/img/tiles/bg/aidfull-chart-v101.webp',
  './assets/img/tiles/bg/aidfull-glossary-v101.webp',
  './assets/img/tiles/bg/study-met.webp',
  './assets/img/tiles/bg/study-nav.webp',
  './assets/img/tiles/bg/study-hpl.webp',
  './assets/img/tiles/bg/study-tech.webp',
  './assets/img/tiles/bg/study-radio.webp',
  './assets/img/tiles/bg/study-mixed.webp',
  './assets/img/tiles/bg/exam-law.webp',
  './assets/img/tiles/bg/exam-met.webp',
  './assets/img/tiles/bg/exam-nav.webp',
  './assets/img/tiles/bg/exam-hpl.webp',
  './assets/img/tiles/bg/exam-tech.webp',
  './assets/img/tiles/bg/exam-radio.webp',
  './assets/img/tiles/bg/airfield-tarmac.webp',
  './assets/img/tiles/bg/lbm-above.webp',
  './assets/img/tiles/bg/lbm-below.webp',
  './assets/img/tiles/bg/lbm-swapup.webp',
  './assets/img/tiles/bg/lbm-swapdown.webp',
  './assets/img/tiles/bg/lbm-move.webp',
  './assets/img/tiles/bg/lbm-reset.webp',
  './assets/img/tiles/bg/lbm-delete.webp',
  './assets/img/tiles/bg/airfield-grass.webp',
  './assets/img/tiles/bg/airfield-dusk.webp',
  './assets/img/tiles/subj-law.webp',
  './assets/img/tiles/subj-met.webp',
  './assets/img/tiles/subj-nav.webp',
  './assets/img/tiles/subj-hpl.webp',
  './assets/img/tiles/subj-tech.webp',
  './assets/img/tiles/subj-radio.webp',
  './assets/img/tiles/aid-flashcards.webp',
  './assets/img/tiles/aid-computer.webp',
  './assets/img/tiles/aid-crp.webp',
  './assets/img/tiles/aid-frtol.webp',
  './assets/img/tiles/aid-metar.webp',
  './assets/img/tiles/aid-signs.webp',
  './assets/img/tiles/aid-glossary.webp',
  './assets/img/tiles/aid-lawcurrency.webp',
  './data/uk-aerodrome-coords.js',
  './js/vendor/coast-uk.js'
];

const LANG_FILES = ['cy', 'pl', 'fr', 'de', 'es', 'pt', 'ro'].map(
  (l) => `./data/i18n-content/${l}.js`
);

function fresh(urls) {
  return urls.map((u) => new Request(u, { cache: 'reload' }));
}

/* Background refresh of a cached file: revalidate with the server instead of
   trusting the HTTP cache (navigation requests can't be cloned with options). */
function revalidate(req) {
  return req.mode === 'navigate'
    ? new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' })
    : new Request(req, { cache: 'no-cache' });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) =>
      /* cache:'reload' bypasses the browser HTTP cache, so a new version never
         stores stale copies of the previous version's files. */
      cache.addAll(fresh([...SHELL, ...LANG_FILES])).catch(() =>
        cache.addAll(fresh(SHELL))
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => (k !== CACHE_VERSION && OLD_LIVE_PREFIXES.some((p) => k.startsWith(p))) || (k.startsWith('nppl-voice-') && k !== VOICE_CACHE)).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Base path the SW is served from (e.g. /full-nppl-insider/ on GitHub Pages, / locally)
const BASE = new URL('./', self.location).pathname;
function rel(url) {
  return url.pathname.startsWith(BASE) ? '/' + url.pathname.slice(BASE.length) : url.pathname;
}

function isApi(url) {
  return rel(url).startsWith('/api/');
}

/* Pages, styles, scripts and data: anything that changes from build to build. */
function isCode(url) {
  const p = rel(url);
  return p === '/' || p.endsWith('.html') || /\.(js|css|webmanifest)$/i.test(p);
}

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'get-version' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ version: CACHE_VERSION });
  }
});

function isStatic(url) {
  const p = rel(url);
  return /\.(js|css|png|jpg|jpeg|webp|svg|webmanifest|woff2?)$/i.test(p) ||
    p === '/' || p.endsWith('.html') ||
    p.startsWith('/data/') || p.startsWith('/assets/') ||
    p.startsWith('/js/') || p.startsWith('/css/');
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Video: never cached (20 MB, Range requests / 206 responses). Straight to network.
  if (/\.(mp4|webm|m4v)$/i.test(url.pathname)) return;

  // Live weather / NOTAM — network first, no stale operational data from cache as primary
  if (isApi(url)) {
    event.respondWith(
      fetch(req)
        .then((res) => res)
        .catch(() =>
          new Response(
            JSON.stringify({
              ok: false,
              offline: true,
              error: 'Needs connection — live METAR/TAF/NOTAM unavailable offline.'
            }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          )
        )
    );
    return;
  }

  // App code (pages, CSS, JS, data) — NETWORK FIRST so a new build shows straight away;
  // falls back to the cached copy when offline.
  if (isCode(url)) {
    event.respondWith(
      fetch(revalidate(req))
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(req, copy));
            return res;
          }
          return caches.open(CACHE_VERSION).then((c) => c.match(req)).then((cached) => cached || res);
        })
        .catch(() =>
          caches.open(CACHE_VERSION).then((c) =>
            c.match(req).then((r) => r || (req.mode === 'navigate' ? c.match('./index.html') : undefined))
          ).then((r) => r || Response.error())
        )
    );
    return;
  }

  // Radio voice clips: cache first, no revalidation (immutable, content-hashed names); fetched only when needed
  if (rel(url).startsWith('/audio/radio/') && /\.m4a$/i.test(url.pathname)) {
    event.respondWith(
      caches.open(VOICE_CACHE).then((c) => c.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res && res.ok && res.status === 200) c.put(req, res.clone());
        return res;
      })))
    );
    return;
  }

  // Images / icons / other static files — cache first, then network; update cache in background
  if (isStatic(url)) {
    event.respondWith(
      caches.open(CACHE_VERSION).then((c) => c.match(req)).then((cached) => {
        const net = fetch(revalidate(req))
          .then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(CACHE_VERSION).then((c) => c.put(req, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || net;
      })
    );
    return;
  }

  // Default: network with cache fallback
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.open(CACHE_VERSION).then((c) => c.match(req).then((r) => r || c.match('./index.html'))))
  );
});
