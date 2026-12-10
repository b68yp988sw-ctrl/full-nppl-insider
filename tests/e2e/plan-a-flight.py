"""v72 end-to-end: Plan a Flight (moving map, live traffic, favourites, recent routes) on a 390x844 phone and 1280x800 desktop.
Run against a local static server of the repo:  python3 tests/e2e/plan-a-flight.py http://127.0.0.1:8767/index.html
Traffic comes from fixtures here (the relay and adsb.lol are intercepted), GPS from Playwright's geolocation."""
import base64, json, sys, time
from playwright.sync_api import sync_playwright
BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8767/index.html'
passed, failed = 0, 0
def check(name, cond, info=''):
    global passed, failed
    if cond: passed += 1; print('ok  ', name)
    else: failed += 1; print('FAIL', name, info)

def feed(now_ms):
    return {"now": now_ms, "total": 5, "ac": [
        {"hex": "406b2c", "flight": "GABCD   ", "r": "G-ABCD", "t": "C42", "alt_baro": 2300, "gs": 78, "track": 140, "baro_rate": 600, "lat": 51.33, "lon": -0.64, "seen_pos": 1, "category": "B4"},
        {"hex": "4071aa", "flight": "EZY12AB ", "r": "G-EZAA", "t": "A320", "alt_baro": 7000, "gs": 250, "track": 300, "lat": 51.25, "lon": -0.50, "seen_pos": 40},
        {"hex": "43c6f1", "r": "G-XYZA", "alt_baro": "ground", "lat": 51.31, "lon": -0.62, "seen_pos": 1},
        {"hex": "4ca123", "flight": "TWR", "alt_baro": 0, "lat": 51.30, "lon": -0.61, "category": "C2", "seen_pos": 1},
        {"hex": "400fff", "flight": "OLD1", "alt_baro": 3000, "lat": 51.28, "lon": -0.60, "seen_pos": 120}]}

def gdl_crc(b):
    t = []
    for i in range(256):
        c = i << 8
        for _ in range(8): c = ((c << 1) ^ 0x1021) if c & 0x8000 else (c << 1)
        t.append(c & 0xFFFF)
    c = 0
    for x in b: c = (t[c >> 8] ^ (c << 8) ^ x) & 0xFFFF
    return c
def gdl_traffic(addr, lat, lon, alt_ft, gs, trk, cs):
    s24 = lambda v: [(v >> 16) & 255, (v >> 8) & 255, v & 255]
    la = int(round(lat * 8388608 / 180)) & 0xFFFFFF; lo = int(round(lon * 8388608 / 180)) & 0xFFFFFF
    a = int((alt_ft + 1000) / 25)
    m = [20, 0] + s24(addr) + s24(la) + s24(lo) + [a >> 4, ((a & 15) << 4) | 0x09, 0xA9, gs >> 4, ((gs & 15) << 4) | 0, 0, int(trk * 256 / 360) & 255, 1] + [ord(c) for c in cs.ljust(8)] + [0]
    c = gdl_crc(m); body = m + [c & 255, c >> 8]; out = [0x7E]
    for x in body: out += [0x7D, x ^ 0x20] if x in (0x7E, 0x7D) else [x]
    return bytes(out + [0x7E])

ROUTE = {"wps": [], "alt": 2000, "legAlts": [], "tas": 80, "wind": {"dir": 0, "kt": 0, "ref": "T"}}
for (W, H, mob) in ((390, 844, True), (1280, 800, False)):
  tag = '%dx%d' % (W, H)
  with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': W, 'height': H}, device_scale_factor=1, is_mobile=mob, has_touch=mob, service_workers='block', timezone_id='Europe/London',
                        geolocation={'latitude': 51.30, 'longitude': -0.62, 'accuracy': 15}, permissions=['geolocation'])
    ctx.add_init_script("if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');localStorage.clear();localStorage.setItem('nppl_ios_install_hint_dismissed','1');localStorage.setItem('nppl_uk_chart_route_v1'," + json.dumps(json.dumps(ROUTE)) + ");"
                        "localStorage.setItem('nppl_fly_prefs_v1',JSON.stringify({traffic:false,follow:true,relay:''}));}")
    state = {'relay': 'ok', 'hits': 0, 'direct': 0}
    def relay(route):
        state['hits'] += 1
        if state['relay'] == '429':
            route.fulfill(status=429, headers={'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Retry-After', 'Retry-After': '120'}, body='{}'); return
        route.fulfill(status=200, headers={'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json'}, body=json.dumps(feed(int(time.time() * 1000))))
    ctx.route('https://relay.example.test/**', relay)
    # the direct read goes to the real adsb.lol, which sends no CORS header: the browser must refuse it
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('request', lambda r: 'api.adsb.lol' in r.url and state.__setitem__('direct', state['direct'] + 1))
    pg.goto(BASE); pg.wait_for_timeout(1500)
    def clickif(sel):
        el = pg.query_selector(sel)
        if el and el.is_visible(): el.click(); pg.wait_for_timeout(400)
    if pg.query_selector('#gate-ack'): pg.check('#gate-ack'); pg.click('#gate-enter'); pg.wait_for_timeout(500)
    clickif('[data-lang="en"]'); clickif('#lang-continue'); clickif('[data-ac-variant]'); clickif('#ac-continue')
    pg.evaluate("document.querySelectorAll('#pwa-install-hint,#splash').forEach(e=>e.remove())")
    check(tag + ': Home has a Plan a Flight tile', pg.is_visible('[data-go="fly"]'))
    pg.click('[data-go="fly"]')
    pg.wait_for_function("()=>window.FlyNav && FlyNav._t.A && RouteChartUI._t.S && RouteChartUI._t.S.data", timeout=40000); pg.wait_for_timeout(800)
    check(tag + ': title Plan a Flight', pg.inner_text('#page-title').strip() == 'Plan a Flight')
    tabs = pg.evaluate("()=>[...document.querySelectorAll('.rc-tabs [data-rc-tab]')].map(b=>b.textContent.trim())")
    check(tag + ': map modes are 1:500,000 chart, Satellite, Simple only (no radio sim or script)', tabs == ['1:500,000 chart', 'Satellite', 'Simple'], tabs)
    check(tag + ': "Not for primary navigation" shows above the map and on it', pg.is_visible('.rc-safety') and 'Not for primary navigation' in pg.inner_text('.rc-safety') and pg.is_visible('#rc-stamp') and 'Not for primary navigation' in pg.inner_text('#rc-stamp'))
    check(tag + ': no simulator controls visible', not pg.is_visible('#rc-simfab') and not pg.is_visible('#rc-sim') and not pg.is_visible('#rc-script'))
    check(tag + ': north-up marker on the map', pg.is_visible('.fn-north'))
    # plan: From and To by search
    def pick(sel, q):
        pg.fill(sel, ''); pg.type(sel, q, delay=20); pg.wait_for_timeout(500)
        box = pg.evaluate("(s)=>document.querySelector(s).closest('.rc-search').querySelector('.rc-suggest').id", sel)
        pg.click('#' + box + ' .rc-sug'); pg.wait_for_timeout(500)
    pick('#rc-q-dep', 'EGTB'); pick('#rc-q-arr', 'EGKA')
    w = pg.evaluate("()=>RouteChartUI._t.S.route.wps.map(p=>p.icao)")
    check(tag + ': From and To by search give the route Booker to Shoreham', w == ['EGTB', 'EGKA'], w)
    pick('#rc-q-via', 'EGHP')
    w = pg.evaluate("()=>RouteChartUI._t.S.route.wps.map(p=>[p.icao,!!p.stop])")
    check(tag + ': Add a waypoint puts it before the arrival, flown over (not a stop-off)', w == [['EGTB', False], ['EGHP', False], ['EGKA', False]], w)
    check(tag + ': the chart\'s own route editor is in use (same route store as the UK route chart)', 'EGHP' in pg.evaluate("()=>localStorage.getItem('nppl_uk_chart_route_v1')"))
    # favourites
    pg.click('[data-fn-star="arr"]'); pg.wait_for_timeout(300)
    favs = pg.evaluate("()=>JSON.parse(localStorage.getItem('nppl_fly_favs_v1')||'[]')")
    check(tag + ': ☆ beside To saves Shoreham as a favourite (localStorage)', len(favs) == 1 and favs[0]['icao'] == 'EGKA' and pg.inner_text('[data-fn-star="arr"]') == '★', favs)
    check(tag + ': the favourite shows in Favourites', 'Shoreham' in pg.inner_text('#fn-favs'))
    # recents (recorded 4 s after the last change)
    pg.wait_for_timeout(4500)
    rec = pg.evaluate("()=>JSON.parse(localStorage.getItem('nppl_fly_recents_v1')||'[]')")
    check(tag + ': the route is kept in Recent routes', len(rec) == 1 and rec[0]['title'].startswith('Wycombe Air Park (Booker) to Shoreham') and len(rec[0]['wps']) == 3, rec[:1])
    pg.evaluate("()=>RouteChartUI._t.clearRoute()"); pg.wait_for_timeout(300)
    check(tag + ': cleared', pg.evaluate("()=>RouteChartUI._t.S.route.wps.length") == 0)
    pg.click('[data-fn-recent="0"]'); pg.wait_for_timeout(500)
    w = pg.evaluate("()=>RouteChartUI._t.S.route.wps.map(p=>p.icao)")
    check(tag + ': tapping the recent route plots it again', w == ['EGTB', 'EGHP', 'EGKA'], w)
    # favourite -> Fly here (To)
    pg.click('[data-fn-fav="0"]'); pg.wait_for_timeout(200)
    check(tag + ': tapping a favourite offers Fly here / Start here / Remove', pg.is_visible('#fn-favact') and 'Fly here (To)' in pg.inner_text('#fn-favact'))
    pg.click('[data-fn-favdo="from"]'); pg.wait_for_timeout(400)
    check(tag + ': Start here (From) puts the favourite at the start', pg.evaluate("()=>RouteChartUI._t.S.route.wps[0].icao") == 'EGKA')
    pg.evaluate("()=>RouteChartUI._t.undo()"); pg.wait_for_timeout(300)
    check(tag + ': Undo brings the route back', pg.evaluate("()=>RouteChartUI._t.S.route.wps.map(p=>p.icao)") == ['EGTB', 'EGHP', 'EGKA'])
    # map tap adds a turning point (route editing reused) before GPS starts
    n0 = pg.evaluate("()=>RouteChartUI._t.S.route.wps.length")
    pg.evaluate("()=>{const S=RouteChartUI._t.S;S.map.fire('click',{latlng:L.latLng(51.0,-0.6)});}"); pg.wait_for_timeout(300)
    check(tag + ': with Tap adds point on, a map tap adds a turning point', pg.evaluate("()=>RouteChartUI._t.S.route.wps.length") == n0 + 1)
    pg.evaluate("()=>RouteChartUI._t.undo()"); pg.wait_for_timeout(300)
    check(tag + ': no "Point removed" pop-up anywhere', 'Point removed' not in pg.inner_text('body'))
    # GPS
    pg.click('#fn-gps'); pg.wait_for_timeout(2000)
    ctx.set_geolocation({'latitude': 51.299, 'longitude': -0.6195, 'accuracy': 10}); pg.wait_for_timeout(2500)
    ctx.set_geolocation({'latitude': 51.298, 'longitude': -0.6190, 'accuracy': 10}); pg.wait_for_timeout(2500)
    s = pg.evaluate("()=>{const A=FlyNav._t.A;return {own:!!A.own, mk:!!document.querySelector('.fn-own'), nav:document.getElementById('fn-nav').innerText, hidden:document.getElementById('fn-nav').hidden, follow:A.follow, add:RouteChartUI._t.S.addMode, c:A.map.getCenter(), next:A.next}}")
    check(tag + ': Start GPS shows our aircraft and the next-waypoint panel', s['own'] and s['mk'] and not s['hidden'] and 'NEXT' in s['nav'].upper() and 'NM' in s['nav'], s)
    check(tag + ': next waypoint after Booker is Popham (on the second leg it would be Shoreham)', s['next'] in (1, 2) and ('Popham' in s['nav'] or 'Shoreham' in s['nav']), s['nav'][:120])
    check(tag + ': ground speed, track and time to go from the GPS fixes', 'kt' in s['nav'] and '°T' in s['nav'] and 'min' in s['nav'], s['nav'])
    check(tag + ': follow me keeps the aircraft in the middle', s['follow'] and abs(s['c']['lat'] - 51.298) < 0.01 and abs(s['c']['lng'] + 0.619) < 0.01, s['c'])
    check(tag + ': while the GPS is on, a map tap shows information instead of adding a point', s['add'] is False)
    check(tag + ': locate button shows following', 'on' in pg.get_attribute('#fn-locate', 'class'))
    pg.evaluate("()=>{const m=FlyNav._t.A.map;m.fire('dragstart');m.panBy([200,0],{animate:false});}"); pg.wait_for_timeout(300)
    check(tag + ': moving the map yourself stops following', not pg.evaluate("()=>FlyNav._t.A.follow") and 'on' not in pg.get_attribute('#fn-locate', 'class'))
    pg.click('#fn-locate'); pg.wait_for_timeout(600)
    check(tag + ': the arrow button follows again', pg.evaluate("()=>FlyNav._t.A.follow"))
    # traffic: no relay -> direct adsb.lol is blocked by CORS
    pg.click('#fn-traffic'); pg.wait_for_timeout(2500)
    net = pg.evaluate("()=>FlyNav._t.A.net")
    check(tag + ': without a relay, the direct adsb.lol read is blocked (no CORS) and the panel says so', state['direct'] >= 1 and net['state'] == 'error' and 'CORS' in net['msg'] and pg.evaluate("()=>document.querySelectorAll('.fn-tgt').length") == 0, net)
    check(tag + ': traffic note on the map says not for collision avoidance', pg.is_visible('#fn-tfcnote') and 'not for collision avoidance' in pg.inner_text('#fn-tfcnote').lower())
    # relay
    pg.evaluate("()=>{document.querySelector('.fn-relay').open=true}")
    pg.fill('#fn-relay', 'http://insecure.example'); pg.click('#fn-relay-save'); pg.wait_for_timeout(200)
    check(tag + ': a relay address must be https', 'https://' in pg.inner_text('#fn-src-net'))
    pg.fill('#fn-relay', 'https://relay.example.test/'); pg.click('#fn-relay-save'); pg.wait_for_timeout(2500)
    t = pg.evaluate("()=>({n:document.querySelectorAll('.fn-tgt').length, ids:Object.keys(FlyNav._t.A.targets).sort(), ops:Object.fromEntries(Object.values(FlyNav._t.A.tfcMarks).map(m=>[m._fnT.id, getComputedStyle(m.getElement().querySelector('.fn-tgt')).opacity])), lab:[...document.querySelectorAll('.fn-tgt-l')].map(e=>e.innerText), cnt:document.getElementById('fn-count').textContent})")
    check(tag + ': through the relay: two airborne aircraft shown; on-ground, vehicle and 2-minute-old reports left off', t['ids'] == ['406b2c', '4071aa'] and t['n'] == 2 and t['cnt'] == '2', t)
    check(tag + ': labels show callsign and altitude with a climb arrow', any('GABCD' in l and '2,300 ft' in l and '↑' in l for l in t['lab']), t['lab'])
    check(tag + ': a fresh target is solid, a 40-second-old one is fading', float(t['ops']['406b2c']) == 1 and 0.25 < float(t['ops']['4071aa']) < 0.75, t['ops'])
    rot = pg.evaluate("()=>FlyNav._t.A.tfcMarks['406b2c'].getElement().querySelector('.fn-tgt-p').style.transform")
    check(tag + ': the target points along its track', 'rotate(140deg)' in rot, rot)
    pg.evaluate("()=>FlyNav._t.A.tfcMarks['406b2c'].openPopup()"); pg.wait_for_timeout(300)
    pop = pg.inner_text('.fn-pop')
    check(tag + ': tapping a target shows callsign, type, pressure altitude, and not for collision avoidance', 'GABCD' in pop and 'C42' in pop and '1013' in pop and 'Not for collision avoidance' in pop, pop)
    pg.evaluate("()=>FlyNav._t.A.map.closePopup()")
    check(tag + ': source panel says receiving from adsb.lol through the relay, with the licence', 'receiving' in pg.inner_text('#fn-src-net') and 'ODbL' in pg.inner_text('#fn-src-net'))
    # stale: age the targets
    pg.evaluate("()=>{Object.values(FlyNav._t.A.targets).forEach(t=>t.ts-=95000);FlyNav._t.renderTargets();}")
    check(tag + ': after 90 seconds without a report, targets disappear', pg.evaluate("()=>document.querySelectorAll('.fn-tgt').length") == 0)
    # 429
    state['relay'] = '429'; pg.evaluate("()=>FlyNav._t.poll()"); pg.wait_for_timeout(1500)
    check(tag + ': when adsb.lol says too many requests, the app waits as asked', 'slow down' in pg.evaluate("()=>FlyNav._t.A.net.msg") and '120 seconds' in pg.evaluate("()=>FlyNav._t.A.net.msg"))
    state['relay'] = 'ok'
    # PilotAware through a native bridge (GDL90 datagram)
    b64 = base64.b64encode(gdl_traffic(0x4010AB, 51.32, -0.60, 1800, 75, 90, 'G-PAWX') + gdl_traffic(0x4010AC, 51.33, -0.58, 2500, 70, 180, 'G-PAWY')).decode()
    n = pg.evaluate("(b)=>window.NPPLTraffic.pushGdl90(b)", b64); pg.wait_for_timeout(300)
    pt = pg.evaluate("()=>Object.values(FlyNav._t.A.targets).filter(t=>t.src==='pilotaware').map(t=>[t.cs,t.altFt,t.trk])")
    check(tag + ': PilotAware GDL90 from an app bridge appears as traffic (orange)', n == 2 and sorted(pt) == [['G-PAWX', 1800, 90], ['G-PAWY', 2500, 180]], (n, pt))
    check(tag + ': PilotAware shows as connected', 'connected' in pg.inner_text('#fn-src-paw') and 'not connected' not in pg.inner_text('#fn-src-paw'))
    pg.click('#fn-paw-test'); pg.wait_for_timeout(4500)
    pm = pg.inner_text('#fn-src-paw')
    check(tag + ': Check PilotAware Wi-Fi explains the result (on https: the browser blocks it)', ('blocked the check' in pm and 'https' in pm) if BASE.startswith('https:') else '192.168.1.1' in pm, pm)
    # modes
    for tb in ('sat', 'simple', 'caa'):
        pg.evaluate("(t)=>RouteChartUI._t.setTab(t)", tb); pg.wait_for_timeout(700)
    check(tag + ': changing map mode keeps our aircraft and traffic', pg.evaluate("()=>!!document.querySelector('.fn-own') && document.querySelectorAll('.fn-tgt').length>0"))
    pg.evaluate("()=>RouteChartUI._t.setExpanded(true)"); pg.wait_for_timeout(800)
    ov = pg.evaluate("""()=>{const r=id=>document.getElementById(id).getBoundingClientRect();const hit=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
      const nav=r('fn-nav'), fab=document.querySelector('.fn-fabs').getBoundingClientRect(), key=r('rc-keybtn'), x=r('rc-expand'), st=r('rc-stamp'), bar=r('rc-fsbar');
      return {navKey:hit(nav,key), navStamp:hit(nav,st), navBar:hit(nav,bar), fabKey:hit(fab,key), fabX:hit(fab,x), fabNav:hit(fab,nav)}}""")
    check(tag + ': full screen: the next-waypoint panel and buttons do not cover Key, Close, chart modes or the disclaimer', not any(ov.values()), ov)
    pg.evaluate("()=>RouteChartUI._t.setExpanded(false)"); pg.wait_for_timeout(300)
    pg.click('#fn-gps'); pg.wait_for_timeout(300)
    check(tag + ': Stop GPS hides the panel', pg.evaluate("()=>document.getElementById('fn-nav').hidden && FlyNav._t.A.watch==null"))
    # the plain UK route chart is unchanged
    pg.evaluate("()=>{location.hash='';}"); pg.click('#btn-back') if pg.is_visible('#btn-back') else None; pg.wait_for_timeout(600)
    if pg.query_selector('[data-go="uk-chart"]') is None:
        pg.goto(BASE); pg.wait_for_timeout(1500); pg.evaluate("document.querySelectorAll('#pwa-install-hint,#splash').forEach(e=>e.remove())")
    pg.click('[data-go="uk-chart"]')
    pg.wait_for_function("()=>RouteChartUI._t.S && RouteChartUI._t.S.data", timeout=40000); pg.wait_for_timeout(500)
    tabs = pg.evaluate("()=>[...document.querySelectorAll('.rc-tabs [data-rc-tab]')].map(b=>b.getAttribute('data-rc-tab'))")
    check(tag + ': the UK route chart still has its five views and no moving-map parts', tabs == ['caa', 'sat', 'simple', 'sim', 'script'] and not pg.query_selector('#fn-nav') and not pg.evaluate("()=>FlyNav._t.A"), tabs)
    check(tag + ': no page errors', not errs, errs)
    b.close()
print('\n%d passed, %d failed' % (passed, failed))
sys.exit(1 if failed else 0)
