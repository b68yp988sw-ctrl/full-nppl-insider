/* NPPL INSIDER server: a small Cloudflare Worker (free plan) for the static GitHub Pages app.
 *
 *   GET  /warnings          Met Office Weather Warnings (NSWWS API v1.1, Met Office Weather DataHub), passed through
 *                           unchanged as GeoJSON. Keeps the DataHub key secret. Cached for 60 seconds.
 *   POST /summary/warning   Grok (xAI API) writes a short plain-English summary of one live Met Office warning. The app sends only
 *                           the warning ID; the server looks the warning up itself. Cached per warning version.
 *   GET  /health            {"ok":true} plus which secrets are set (never their values).
 *
 * The go / caution / no-go flying check does NOT use this server or Grok: the app works it out and writes its own summary
 * (Christopher's choice, 27 Nov 2026).
 *
 * Secrets (wrangler secret put ...): XAI_API_KEY, METOFFICE_API_KEY
 * Vars (wrangler.toml): ALLOWED_ORIGINS, XAI_MODEL, DAILY_AI_CAP
 * Bindings (wrangler.toml): AI_LIMIT (rate limit), optional KV namespace USAGE for a daily cap on Grok calls.
 */

const NSWWS_FEED = 'https://data.hub.api.metoffice.gov.uk/nswws/v1.1/objects/feed';
const XAI_URL = 'https://api.x.ai/v1/responses';
const WARN_TTL = 60;          // seconds; NSWWS Open Licence: average delay under 5 minutes, never over 10
const MAX_BODY = 4096;        // bytes
const MAX_OUT_TOKENS = 220;

/* ---------- helpers ---------- */
function corsHeaders(env, req) {
  const origin = req.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin);
  return { ok, h: ok ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : { Vary: 'Origin' } };
}
function json(obj, status, extra) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...(extra || {}) } });
}
async function sha(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
const cacheReq = key => new Request('https://nppl-cache.invalid/' + key);
async function cacheGet(key) { const r = await caches.default.match(cacheReq(key)); return r ? r.json() : null; }
async function cachePut(key, obj, ttl) { await caches.default.put(cacheReq(key), new Response(JSON.stringify(obj), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${ttl}` } })); }
const ukDT = iso => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).replace(',', '');

/* ---------- Met Office Weather Warnings ---------- */
async function fetchWarnings(env) {
  const hit = await cacheGet('warnings-v1');
  if (hit) return hit;
  if (!env.METOFFICE_API_KEY) throw Object.assign(new Error('METOFFICE_API_KEY is not set'), { status: 503 });
  const h = { apikey: env.METOFFICE_API_KEY, Accept: 'application/atom+xml, application/json' };
  const feed = await fetch(NSWWS_FEED, { headers: h });
  if (!feed.ok) throw Object.assign(new Error('Met Office feed HTTP ' + feed.status), { status: 502 });
  const xml = await feed.text();
  // <link rel="related" href="..."/> = "Latest version of all issued warnings" (GeoJSON snapshot); attribute order varies
  const link = (xml.match(/<link\b[^>]*>/g) || []).find(l => /rel=["']related["']/.test(l));
  const href = link && (link.match(/href=["']([^"']+)["']/) || [])[1];
  const updated = (xml.match(/<updated>([^<]+)<\/updated>/) || [])[1] || null;
  let data = { type: 'FeatureCollection', features: [] };
  if (href) {
    const g = await fetch(new URL(href.replace(/&amp;/g, '&'), NSWWS_FEED).toString(), { headers: { apikey: env.METOFFICE_API_KEY, Accept: 'application/json' } });
    if (!g.ok) throw Object.assign(new Error('Met Office warnings HTTP ' + g.status), { status: 502 });
    data = await g.json();
  }
  const out = { source: 'Met Office Weather Warnings (NSWWS API v1.1, Met Office Weather DataHub)', feedUpdated: updated, fetchedAt: new Date().toISOString(), data };
  await cachePut('warnings-v1', out, WARN_TTL);
  return out;
}

/* ---------- Grok (xAI Responses API) ---------- */
async function grok(env, system, user) {
  if (!env.XAI_API_KEY) throw Object.assign(new Error('XAI_API_KEY is not set'), { status: 503 });
  const r = await fetch(XAI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.XAI_API_KEY },
    body: JSON.stringify({ model: env.XAI_MODEL || 'grok-4.20-0309-non-reasoning', instructions: system, input: user, max_output_tokens: MAX_OUT_TOKENS, temperature: 0.2, store: false })
  });
  if (!r.ok) throw Object.assign(new Error('xAI HTTP ' + r.status), { status: 502 });
  const j = await r.json();
  const text = (j.output || []).flatMap(o => o.content || []).filter(c => c.type === 'output_text').map(c => c.text).join(' ').trim();
  if (!text) throw Object.assign(new Error('xAI empty reply'), { status: 502 });
  return { text: text.slice(0, 900), model: j.model || env.XAI_MODEL, usage: j.usage || null };
}

async function dailyCapOk(env) {
  if (!env.USAGE) return true; // KV not bound: rely on rate limit + cache only
  const day = new Date().toISOString().slice(0, 10), key = 'grok-' + day;
  const n = Number(await env.USAGE.get(key)) || 0;
  if (n >= Number(env.DAILY_AI_CAP || 300)) return false;
  await env.USAGE.put(key, String(n + 1), { expirationTtl: 60 * 60 * 48 });
  return true;
}

const STYLE = `Write for a UK microlight pilot holding a National Private Pilot Licence (NPPL). Use plain British English.
Write each abbreviation in full the first time with the short form in brackets, for example knots (kt), feet (ft), nautical miles (NM), above mean sea level (AMSL).
Give wind directions in degrees true. Times are UK time. Use only the facts given. Never invent or estimate anything that is not given.
Do not add a disclaimer, greeting, heading, bullet points or emoji; the app shows its own disclaimer.`;

const WARN_SYSTEM = `${STYLE}
Summarise one official Met Office Weather Warning in at most 2 short sentences (under 50 words) for a pilot: the level, the weather, the areas and the UK times, and the main risk to light aircraft flying if the warning text gives one. Keep to what the warning says. Do not add advice the warning does not give.`;

/* ---------- router ---------- */
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const { ok: originOk, h: cors } = corsHeaders(env, req);
    if (req.method === 'OPTIONS') return new Response(null, { status: originOk ? 204 : 403, headers: cors });
    if (url.pathname === '/health') return json({ ok: true, xaiKey: !!env.XAI_API_KEY, metofficeKey: !!env.METOFFICE_API_KEY, model: env.XAI_MODEL || 'grok-4.20-0309-non-reasoning' }, 200, cors);
    if (!originOk) return json({ error: 'origin not allowed' }, 403, cors);

    try {
      if (url.pathname === '/warnings' && req.method === 'GET') {
        return json(await fetchWarnings(env), 200, cors);
      }

      if (url.pathname === '/summary/warning' && req.method === 'POST') {
        const raw = await req.text();
        if (raw.length > MAX_BODY) return json({ error: 'too large' }, 413, cors);
        let body; try { body = JSON.parse(raw); } catch (_) { return json({ error: 'bad json' }, 400, cors); }
        if (typeof body.warningId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.warningId)) return json({ error: 'bad id' }, 400, cors);
        // The app sends only the ID; the warning text comes from the server's own copy of the Met Office data
        const w = await fetchWarnings(env);
        const f = (w.data.features || []).find(x => x.properties && x.properties.warningId === body.warningId);
        if (!f) return json({ error: 'not found' }, 404, cors);
        const p = f.properties;
        const key = 'warn-' + await sha(p.warningId + '|' + p.modifiedDate + '|' + p.warningVersion);
        const ttl = Math.max(300, Math.min(7 * 86400, Math.round((Date.parse(p.validToDate) - Date.now()) / 1000)));
        const prompt = [`Level: ${p.warningLevel}`, `Weather: ${(p.weatherType || []).join(', ')}`, `Valid: ${ukDT(p.validFromDate)} to ${ukDT(p.validToDate)} UK time`,
          `Areas: ${(p.affectedAreas || []).map(a => a.regionName + (a.subRegions && a.subRegions.length ? ' (' + a.subRegions.join(', ') + ')' : '')).join('; ')}`,
          `Headline: ${p.warningHeadline || ''}`, `Further details: ${String(p.warningFurtherDetails || '').slice(0, 1500)}`].join('\n');

        const hit = await cacheGet(key);
        if (hit) return json({ ...hit, cached: true }, 200, cors);

        const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
        if (env.AI_LIMIT) { const { success } = await env.AI_LIMIT.limit({ key: ip }); if (!success) return json({ error: 'rate limited' }, 429, cors); }
        if (!(await dailyCapOk(env))) return json({ error: 'daily limit reached' }, 429, cors);

        const g = await grok(env, WARN_SYSTEM, prompt);
        // Light sanity check: the summary must name the same warning level as the Met Office data
        if (!new RegExp('\\b' + String(p.warningLevel || '').toLowerCase() + '\\b', 'i').test(g.text)) return json({ error: 'reply rejected' }, 502, cors);
        const out = { text: g.text, model: g.model, writtenAt: new Date().toISOString() };
        ctx.waitUntil(cachePut(key, out, ttl));
        return json({ ...out, cached: false }, 200, cors);
      }

      return json({ error: 'not found' }, 404, cors);
    } catch (e) {
      return json({ error: String(e && e.message || e) }, e && e.status || 500, cors);
    }
  }
};
