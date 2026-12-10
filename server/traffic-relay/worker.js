/* NPPL INSIDER traffic relay (Cloudflare Worker), v72, 10 Dec 2026. NOT DEPLOYED BY THE APP: Christopher deploys it to his
 * own free Cloudflare account, then pastes its address into Plan a Flight > Live traffic > Traffic relay address.
 *
 * Why: adsb.lol (Open Database Licence 1.0) sends no CORS header, so a web page on github.io cannot read it. This relay
 * forwards ONLY the adsb.lol "aircraft around a point" request, adds CORS for the app's own address, and caches each
 * answer for 10 seconds so several phones (or a fast poll) share one upstream request.
 *
 * Optional secret ADSBLOL_API_KEY (wrangler secret put ADSBLOL_API_KEY): an adsb.lol key raises the daily quota
 * (no key: 500 requests a day per IP; free "adhoc" key: 1,000 a day; feeder key: 7,200 a day, figures from the adsb.lol
 * API description, December 2026). */
const UPSTREAM = 'https://api.adsb.lol';
const ALLOWED_ORIGINS = ['https://b68yp988sw-ctrl.github.io'];
const CACHE_S = 10;
const PATH = /^\/v2\/point\/(-?\d{1,2}(?:\.\d+)?)\/(-?\d{1,3}(?:\.\d+)?)\/(\d{1,3})$/;

function cors(origin) {
  const ok = ALLOWED_ORIGINS.includes(origin);
  return ok ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : { Vary: 'Origin' };
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: cors(origin) });
    if (origin && !ALLOWED_ORIGINS.includes(origin)) return new Response('Origin not allowed', { status: 403, headers: cors(origin) });
    const url = new URL(request.url);
    const m = url.pathname.match(PATH);
    if (!m) return new Response('Not found', { status: 404, headers: cors(origin) });
    /* round the point to about 1 NM so nearby requests share the cache; radius at most 60 NM */
    const lat = Math.round(Number(m[1]) * 60) / 60, lon = Math.round(Number(m[2]) * 60) / 60, r = Math.min(60, Number(m[3]));
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return new Response('Bad position', { status: 400, headers: cors(origin) });
    const up = `${UPSTREAM}/v2/point/${lat.toFixed(4)}/${lon.toFixed(4)}/${r}`;
    const cache = caches.default, key = new Request(up);
    let res = await cache.match(key);
    if (!res) {
      const headers = { Accept: 'application/json', 'User-Agent': 'NPPL-INSIDER-traffic-relay/1.0' };
      if (env && env.ADSBLOL_API_KEY) headers['x-api-key'] = env.ADSBLOL_API_KEY;
      const u = await fetch(up, { headers });
      if (u.status === 429) {
        return new Response(await u.text(), { status: 429, headers: Object.assign({ 'Retry-After': u.headers.get('Retry-After') || '60', 'Content-Type': 'application/json' }, cors(origin)) });
      }
      if (!u.ok) return new Response('Upstream error ' + u.status, { status: 502, headers: cors(origin) });
      res = new Response(await u.text(), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${CACHE_S}` } });
      ctx.waitUntil(cache.put(key, res.clone()));
    }
    const out = new Response(res.body, res);
    Object.entries(cors(origin)).forEach(([k, v]) => out.headers.set(k, v));
    out.headers.set('Cache-Control', 'no-store');
    return out;
  }
};
