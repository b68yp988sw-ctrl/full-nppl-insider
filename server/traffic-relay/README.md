# Traffic relay for Plan a Flight (not deployed)

The Plan a Flight screen reads live traffic from [adsb.lol](https://www.adsb.lol) (data under the Open Database Licence (ODbL) 1.0,
provided as is). adsb.lol sends no cross-origin resource sharing (CORS) header, so a web page on `github.io` cannot read it directly.
This small Cloudflare Worker forwards only the "aircraft around a point" request (`/v2/point/{lat}/{lon}/{radius}`), allows
only the app's own address (`https://b68yp988sw-ctrl.github.io`), and caches each answer for 10 seconds.

## Deploy (about 5 minutes, free Cloudflare account)

```bash
npm install -g wrangler
cd server/traffic-relay
wrangler login                      # opens a browser to sign in to Cloudflare
wrangler deploy                     # prints the address, e.g. https://nppl-traffic-relay.<you>.workers.dev
# optional: a free adsb.lol key raises the daily limit (https://www.adsb.lol/request)
wrangler secret put ADSBLOL_API_KEY
```

Then in the app: Plan a Flight > Live traffic > Traffic relay address, paste the address and tap Save.

## Limits

- The app asks for traffic every 15 seconds while the traffic layer is on and the screen is open (about 240 requests an hour).
- adsb.lol limits: 500 requests a day per IP address without a key, 1,000 a day with a free "adhoc" key, 7,200 a day with a
  feeder key (adsb.lol API description, December 2026). Over the limit it answers 429 and the app waits as asked.
- Cloudflare Workers free plan: 100,000 requests a day.
