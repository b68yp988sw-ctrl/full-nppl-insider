"""v72/v73 end-to-end: Plan a Flight, a full-screen map like Apple Maps (bottom sheet, floating buttons, navigation mode),
with the moving map, live traffic, favourites and recent routes, on a 390x844 phone and 1280x800 desktop.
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
    R = lambda sel: pg.evaluate("(s)=>{const e=document.querySelector(s);if(!e)return null;const r=e.getBoundingClientRect();return {l:r.left,t:r.top,r:r.right,b:r.bottom,w:r.width,h:r.height,d:getComputedStyle(e).display}}", sel)
    onscreen = lambda sel: (lambda r: bool(r) and r['d'] != 'none' and r['w'] > 0 and r['t'] < H - 2 and r['b'] > 2)(R(sel))
    hit = lambda a, b: bool(a and b and a['w'] and b['w'] and a['l'] < b['r'] and a['r'] > b['l'] and a['t'] < b['b'] and a['b'] > b['t'])
    det = lambda: pg.get_attribute('#fp-sheet', 'data-detent')
    sheet = lambda d: (pg.evaluate("(d)=>FlyNav.sheet(d)", d), pg.wait_for_timeout(450))
    # Home: one "Plan a flight" tile (no separate gold tile) opens straight into the full-screen map
    check(tag + ': Home has no separate Plan a Flight tile', pg.query_selector('[data-go="fly"]') is None)
    check(tag + ': Home "Plan a flight" tile says map, route and checks', 'Map, route and checks' in pg.inner_text('.th-tile[data-go="plan"]'))
    pg.click('.th-tile[data-go="plan"]')
    pg.wait_for_function("()=>window.FlyNav && FlyNav._t.A && RouteChartUI._t.S && RouteChartUI._t.S.data", timeout=40000); pg.wait_for_timeout(900)
    check(tag + ': the Home tile opens the full-screen map', pg.evaluate("()=>document.documentElement.classList.contains('fp-open') && !!document.querySelector('#rc.fp')"))
    check(tag + ': no page header, clock or bottom tab bar on the map', not pg.is_visible('.topbar') and not pg.is_visible('#bottom-nav') and not pg.is_visible('#app-clock'))
    m = R('#rc-map')
    check(tag + ': the map fills the whole screen edge to edge', abs(m['l']) < 1 and abs(m['t']) < 1 and abs(m['r'] - W) < 1 and abs(m['b'] - H) < 1, m)
    check(tag + ': no big disclaimer block and no mode-button row', pg.query_selector('.rc-safety') is None and pg.query_selector('.rc-tabs') is None)
    check(tag + ': small "Not for primary navigation" stamp stays on the map', onscreen('#rc-stamp') and 'Not for primary navigation' in pg.inner_text('#rc-stamp'))
    check(tag + ': small back button', onscreen('.fp-back'))
    st = R('.fp-stack')
    check(tag + ': floating buttons top right: layers, Key, follow me, north up, traffic', all(onscreen(x) for x in ('#fp-layers', '#rc-keybtn', '#fn-locate', '.fn-north', '#fn-traffic')) and st['r'] > W - 20 and st['t'] < 80, st)
    check(tag + ': Circuits button is in the floating stack', pg.evaluate("()=>!!document.querySelector('.fp-stack #rc-circbtn')"))
    check(tag + ': no simulator controls', pg.query_selector('#rc-simfab') is None and pg.query_selector('#rc-script') is None)
    # v74: Simple map by default, no route restored, new labels
    check(tag + ': the map opens on the Simple style', pg.evaluate("()=>RouteChartUI._t.S.tab") == 'simple' and pg.evaluate("()=>document.getElementById('rc-map').classList.contains('rc-t-simple')"))
    check(tag + ': the layers popover marks Simple as chosen', 'on' in (pg.get_attribute('#fp-layerpop [data-rc-tab="simple"]', 'class') or ''))
    stored = pg.evaluate("""()=>{localStorage.setItem('nppl_uk_chart_route_v1', JSON.stringify({wps:[{lat:51.6117,lon:-0.8083,name:'Wycombe Air Park (Booker)',short:'Wycombe Air Park (Booker)',icao:'EGTB',src:'UK AIP',stop:false},{lat:50.8356,lon:-0.2972,name:'Shoreham',short:'Shoreham',icao:'EGKA',src:'UK AIP',stop:false}],alt:2000,legAlts:[],tas:80,wind:{dir:0,kt:0,ref:'T'}})); return localStorage.getItem('nppl_uk_chart_route_v1')}""")
    pg.reload(); pg.wait_for_timeout(1500)
    if pg.query_selector('#gate-ack') and pg.is_visible('#gate-ack'): pg.check('#gate-ack'); pg.click('#gate-enter'); pg.wait_for_timeout(500)
    clickif('[data-lang="en"]'); clickif('#lang-continue'); clickif('[data-ac-variant]'); clickif('#ac-continue')
    pg.evaluate("document.querySelectorAll('#pwa-install-hint,#splash').forEach(e=>e.remove())")
    pg.click('.th-tile[data-go="plan"]')
    pg.wait_for_function("()=>window.FlyNav && FlyNav._t.A && RouteChartUI._t.S && RouteChartUI._t.S.data", timeout=40000); pg.wait_for_timeout(1500)
    check(tag + ': after a relaunch, Plan a Flight starts with no route even though a route was stored', pg.evaluate("()=>RouteChartUI._t.S.route.wps.length") == 0 and pg.evaluate("()=>document.getElementById('rc-q-arr').value") == '', pg.evaluate("()=>RouteChartUI._t.S.route.wps"))
    check(tag + ': the stored route is left untouched for the UK route chart', 'EGKA' in (pg.evaluate("()=>localStorage.getItem('nppl_uk_chart_route_v1')") or ''))
    check(tag + ': still on the Simple style after a relaunch', pg.evaluate("()=>RouteChartUI._t.S.tab") == 'simple')
    labs = pg.evaluate("()=>[document.querySelector('.fp-tolab').textContent.trim(), document.querySelector('.fp-fromlab').textContent.trim()]")
    check(tag + ': labels say Flying to and Flying from', labs == ['Flying to', 'Flying from'] and 'Where to' not in pg.inner_text('#fp-sheet'), labs)
    # bottom sheet: collapsed = Flying to only
    check(tag + ': with no route the sheet opens collapsed', det() == 'collapsed', det())
    check(tag + ': collapsed shows the Flying to search and its label', onscreen('#rc-q-arr') and onscreen('.fp-tolab'))
    check(tag + ': collapsed hides everything else (From is below the screen)', not onscreen('#rc-q-dep') and not onscreen('#fn-recents'), R('#rc-q-dep'))
    # layers popover
    pg.click('#fp-layers'); pg.wait_for_timeout(300)
    tabs = pg.evaluate("()=>[...document.querySelectorAll('#fp-layerpop [data-rc-tab]')].map(b=>b.textContent.trim())")
    check(tag + ': layers button opens map modes 1:500,000 chart, Satellite, Simple only', pg.is_visible('#fp-layerpop') and tabs == ['1:500,000 chart', 'Satellite', 'Simple'], tabs)
    check(tag + ': the full disclaimer and Help & terms are in the layers popover', 'Not for primary navigation' in pg.inner_text('#fp-layerpop') and 'Civil Aviation Authority (CAA)' in pg.inner_text('#fp-layerpop') and pg.is_visible('#fp-layerpop [data-go="help-terms"]'))
    pg.click('#fp-layerpop [data-rc-tab="sat"]'); pg.wait_for_timeout(600)
    check(tag + ': choosing Satellite switches the map', pg.evaluate("()=>RouteChartUI._t.S.tab") == 'sat' and 'on' in pg.get_attribute('#fp-layerpop [data-rc-tab="sat"]', 'class'))
    pg.click('#fp-layerpop [data-rc-tab="caa"]'); pg.wait_for_timeout(500)
    pg.mouse.click(W // 2, H // 3); pg.wait_for_timeout(300)
    check(tag + ': a tap on the map closes the popover', not pg.is_visible('#fp-layerpop'))
    pg.evaluate("()=>RouteChartUI._t.undo()"); pg.wait_for_timeout(200)
    pg.click('#rc-keybtn'); pg.wait_for_timeout(300)
    check(tag + ': Key opens the chart key', pg.is_visible('#rc-key'))
    pg.click('#rc-keybtn'); pg.wait_for_timeout(200)
    # dragging the sheet by its handle
    g = R('#fp-handle'); x0, y0 = g['l'] + g['w'] / 2, g['t'] + g['h'] / 2
    pg.mouse.move(x0, y0); pg.mouse.down(); pg.mouse.move(x0, y0 - 60, steps=4); pg.mouse.move(x0, y0 - (H * 0.4), steps=8); pg.wait_for_timeout(120); pg.mouse.up(); pg.wait_for_timeout(500)
    check(tag + ': dragging the handle up snaps the sheet to half', det() == 'half', det())
    check(tag + ': at half, From and favourites show', onscreen('#rc-q-dep'))
    g = R('#fp-handle'); x0, y0 = g['l'] + g['w'] / 2, g['t'] + g['h'] / 2
    pg.mouse.move(x0, y0); pg.mouse.down(); pg.mouse.move(x0, y0 + 60, steps=4); pg.mouse.move(x0, H - 20, steps=8); pg.wait_for_timeout(120); pg.mouse.up(); pg.wait_for_timeout(500)
    check(tag + ': dragging it down snaps back to collapsed', det() == 'collapsed', det())
    pg.click('#fp-handle'); pg.wait_for_timeout(450)
    check(tag + ': tapping the handle opens it (half)', det() == 'half', det())
    pg.click('#fp-handle'); pg.wait_for_timeout(450)
    check(tag + ': tapping again opens it full', det() == 'full' and R('#fp-sheet')['t'] < 120, (det(), R('#fp-sheet')))
    sheet('collapsed')
    pg.click('#rc-q-arr'); pg.wait_for_timeout(450)
    check(tag + ': tapping the Flying to search opens the sheet full for searching', det() == 'full', det())
    # plan: From and To by search
    def pick(sel, q):
        if det() != 'full': sheet('full')
        pg.fill(sel, ''); pg.type(sel, q, delay=20); pg.wait_for_timeout(500)
        box = pg.evaluate("(s)=>document.querySelector(s).closest('.rc-search').querySelector('.rc-suggest').id", sel)
        pg.click('#' + box + ' .rc-sug'); pg.wait_for_timeout(500)
    pick('#rc-q-dep', 'EGTB'); pick('#rc-q-arr', 'EGKA')
    w = pg.evaluate("()=>RouteChartUI._t.S.route.wps.map(p=>p.icao)")
    check(tag + ': From and To by search give the route Booker to Shoreham', w == ['EGTB', 'EGKA'], w)
    check(tag + ': choosing To drops the sheet to half with the route card', det() == 'half' and onscreen('#fp-routecard') and onscreen('#fp-routecard [data-fn-go]'), det())
    rc = pg.inner_text('#fp-routecard')
    check(tag + ': route card shows From to To, distance, flying time and legs', 'Wycombe' in rc and 'Shoreham' in rc and 'NM' in rc and 'flying time' in rc and 'leg' in rc and 'EGTB → EGKA' in rc, rc)
    pick('#rc-q-via', 'EGHP')
    w = pg.evaluate("()=>RouteChartUI._t.S.route.wps.map(p=>[p.icao,!!p.stop])")
    check(tag + ': Add a waypoint puts it before the arrival, flown over (not a stop-off)', w == [['EGTB', False], ['EGHP', False], ['EGKA', False]], w)
    check(tag + ': the route card lists 2 legs', '2' in pg.inner_text('#fp-routecard .fp-rc-stats') and pg.evaluate("()=>document.querySelectorAll('#fp-routecard .fp-legs li').length") == 2)
    check(tag + ': the chart\'s own route editor is in use (same route store as the UK route chart)', 'EGHP' in pg.evaluate("()=>localStorage.getItem('nppl_uk_chart_route_v1')"))
    # favourites
    pg.click('[data-fn-star="arr"]'); pg.wait_for_timeout(300)
    favs = pg.evaluate("()=>JSON.parse(localStorage.getItem('nppl_fly_favs_v1')||'[]')")
    check(tag + ': ☆ in the Flying to box saves Shoreham as a favourite (localStorage)', len(favs) == 1 and favs[0]['icao'] == 'EGKA' and pg.inner_text('[data-fn-star="arr"]') == '★', favs)
    check(tag + ': the favourite shows in Favourites', 'Shoreham' in pg.inner_text('#fn-favs'))
    # recents (recorded 4 s after the last change)
    pg.wait_for_timeout(4500)
    rec = pg.evaluate("()=>JSON.parse(localStorage.getItem('nppl_fly_recents_v1')||'[]')")
    check(tag + ': the route is kept in Recent routes', len(rec) == 1 and rec[0]['title'].startswith('Wycombe Air Park (Booker) to Shoreham') and len(rec[0]['wps']) == 3, rec[:1])
    pg.evaluate("()=>RouteChartUI._t.clearRoute()"); pg.wait_for_timeout(300)
    check(tag + ': cleared', pg.evaluate("()=>RouteChartUI._t.S.route.wps.length") == 0)
    check(tag + ': with no route the route card goes away', not onscreen('#fp-routecard'))
    sheet('full')
    pg.click('[data-fn-recent="0"]'); pg.wait_for_timeout(500)
    w = pg.evaluate("()=>RouteChartUI._t.S.route.wps.map(p=>p.icao)")
    check(tag + ': tapping the recent route plots it again', w == ['EGTB', 'EGHP', 'EGKA'], w)
    pg.click('[data-fn-fav="0"]'); pg.wait_for_timeout(200)
    check(tag + ': tapping a favourite offers Fly here / Start here / Remove', pg.is_visible('#fn-favact') and 'Fly here (To)' in pg.inner_text('#fn-favact'))
    pg.click('[data-fn-favdo="from"]'); pg.wait_for_timeout(400)
    check(tag + ': Start here (From) puts the favourite at the start', pg.evaluate("()=>RouteChartUI._t.S.route.wps[0].icao") == 'EGKA')
    pg.evaluate("()=>RouteChartUI._t.undo()"); pg.wait_for_timeout(300)
    check(tag + ': Undo brings the route back', pg.evaluate("()=>RouteChartUI._t.S.route.wps.map(p=>p.icao)") == ['EGTB', 'EGHP', 'EGKA'])
    # map tap adds a turning point; compact Undo and Clear float above the sheet
    sheet('half')
    n0 = pg.evaluate("()=>RouteChartUI._t.S.route.wps.length")
    pg.evaluate("()=>{const S=RouteChartUI._t.S;S.map.fire('click',{latlng:L.latLng(51.0,-0.6)});}"); pg.wait_for_timeout(300)
    check(tag + ': with Tap adds point on, a map tap adds a turning point', pg.evaluate("()=>RouteChartUI._t.S.route.wps.length") == n0 + 1)
    e, sh = R('#rc-moderow'), R('#fp-sheet')
    check(tag + ': Tap adds point, Undo and Clear float just above the sheet', onscreen('#rc-mode') and onscreen('#rc-fsundo') and onscreen('#rc-fsclear') and e['b'] <= sh['t'] and sh['t'] - e['b'] < 90, (e, sh))
    pg.click('#rc-fsundo'); pg.wait_for_timeout(300)
    check(tag + ': floating Undo removes it', pg.evaluate("()=>RouteChartUI._t.S.route.wps.length") == n0)
    check(tag + ': no "Point removed" pop-up anywhere', 'Point removed' not in pg.inner_text('body'))
    # Checks and prep from the sheet; bottom tab Plan comes back to the map
    sheet('full')
    pg.click('#fp-body [data-go="plan-hub"]'); pg.wait_for_timeout(800)
    hub = pg.inner_text('#main')
    check(tag + ': "Checks and prep" in the sheet opens the old checks hub', pg.inner_text('#page-title').strip() == 'Checks and prep' and 'Flight preparation' in hub and 'Emergencies' in hub and 'Take-off and landing' in hub, hub[:200])
    check(tag + ': the hub has the normal header and tab bar again, Plan tab lit', pg.is_visible('.topbar') and pg.is_visible('#bottom-nav') and 'active' in pg.get_attribute('#bottom-nav [data-route="plan"]', 'class') and not pg.evaluate("()=>document.documentElement.classList.contains('fp-open')"))
    check(tag + ': the hub has no Plan a Flight entry (the map is the Plan tab)', pg.query_selector('#main [data-go="fly"]') is None)
    pg.click('#btn-back'); pg.wait_for_function("()=>window.FlyNav && FlyNav._t.A && RouteChartUI._t.S && RouteChartUI._t.S.data", timeout=40000); pg.wait_for_timeout(700)
    check(tag + ': back from Checks and prep returns to the map', pg.evaluate("()=>document.documentElement.classList.contains('fp-open')") and pg.evaluate("()=>RouteChartUI._t.S.route.wps.length") == 3)
    pg.click('.fp-back'); pg.wait_for_timeout(700)
    check(tag + ': the back button goes Home', pg.evaluate("()=>document.body.dataset.route") == 'home' and pg.is_visible('#bottom-nav'))
    pg.click('#bottom-nav [data-route="plan"]')
    pg.wait_for_function("()=>window.FlyNav && FlyNav._t.A && RouteChartUI._t.S && RouteChartUI._t.S.data", timeout=40000); pg.wait_for_timeout(900)
    check(tag + ': the Plan tab in the bottom bar opens straight into the full-screen map', pg.evaluate("()=>document.documentElement.classList.contains('fp-open')") and not pg.is_visible('#bottom-nav'))
    check(tag + ': with a route the sheet opens at half with Go', det() == 'half' and onscreen('#fp-routecard [data-fn-go]'), det())
    # Go: navigation mode
    pg.click('#fp-routecard [data-fn-go]'); pg.wait_for_timeout(2000)
    ctx.set_geolocation({'latitude': 51.299, 'longitude': -0.6195, 'accuracy': 10}); pg.wait_for_timeout(2500)
    ctx.set_geolocation({'latitude': 51.298, 'longitude': -0.6190, 'accuracy': 10}); pg.wait_for_timeout(2500)
    s = pg.evaluate("()=>{const A=FlyNav._t.A;return {own:!!A.own, mk:!!document.querySelector('.fn-own'), nav:document.getElementById('fn-nav').innerText, bar:document.getElementById('fn-navbar').innerText, follow:A.follow, add:RouteChartUI._t.S.addMode, c:A.map.getCenter(), next:A.next, navOn:document.getElementById('rc').classList.contains('fp-nav')}}")
    check(tag + ': Go starts navigation: our aircraft, the top banner and the bottom bar', s['own'] and s['mk'] and s['navOn'] and onscreen('#fn-nav') and onscreen('#fn-navbar') and 'NEXT' in s['nav'].upper() and 'NM' in s['nav'], s)
    check(tag + ': the sheet goes away while navigating', R('#fp-sheet')['t'] >= H - 2, R('#fp-sheet'))
    check(tag + ': banner: next waypoint, distance, bearing, time to go and arrival time (ETA)', s['next'] in (1, 2) and ('Popham' in s['nav'] or 'Shoreham' in s['nav']) and '°T' in s['nav'] and 'min' in s['nav'] and 'ETA' in s['nav'], s['nav'][:160])
    check(tag + ': bottom bar: ground speed, track and GPS altitude with End', 'kt' in s['bar'] and '°T' in s['bar'] and 'GPS alt' in s['bar'] and 'End' in s['bar'], s['bar'])
    nv, nb, stp = R('#fn-nav'), R('#fn-navbar'), R('#rc-stamp')
    check(tag + ': banner sits at the top between the back button and the buttons', nv['t'] < 80 and not hit(nv, R('.fp-back')) and not hit(nv, R('.fp-stack')), (nv, R('.fp-stack')))
    check(tag + ': bottom bar at the bottom; the stamp stays visible above it', nb['b'] >= H - 1 and onscreen('#rc-stamp') and stp['b'] <= nb['t'] and not hit(stp, nv), (nb, stp))
    check(tag + ': follow me keeps the aircraft in the middle', s['follow'] and abs(s['c']['lat'] - 51.298) < 0.01 and abs(s['c']['lng'] + 0.619) < 0.01, s['c'])
    check(tag + ': while navigating, a map tap shows information instead of adding a point', s['add'] is False)
    check(tag + ': locate button shows following', 'on' in pg.get_attribute('#fn-locate', 'class'))
    pg.evaluate("()=>{const m=FlyNav._t.A.map;m.fire('dragstart');m.panBy([200,0],{animate:false});}"); pg.wait_for_timeout(300)
    check(tag + ': moving the map yourself stops following', not pg.evaluate("()=>FlyNav._t.A.follow") and 'on' not in pg.get_attribute('#fn-locate', 'class'))
    pg.click('#fn-locate'); pg.wait_for_timeout(600)
    check(tag + ': the arrow button follows again', pg.evaluate("()=>FlyNav._t.A.follow"))
    pg.click('#fn-navbar [data-fn-end]'); pg.wait_for_timeout(500)
    check(tag + ': End stops the GPS, hides the banner and bar, and brings the sheet back at half', pg.evaluate("()=>FlyNav._t.A.watch==null && document.getElementById('fn-nav').hidden && document.getElementById('fn-navbar').hidden && !document.getElementById('rc').classList.contains('fp-nav')") and det() == 'half' and onscreen('#rc-q-arr'))
    # traffic: no relay -> direct adsb.lol is blocked by CORS
    pg.click('#fn-traffic'); pg.wait_for_timeout(2500)
    net = pg.evaluate("()=>FlyNav._t.A.net")
    check(tag + ': without a relay, the direct adsb.lol read is blocked (no CORS) and the panel says so', state['direct'] >= 1 and net['state'] == 'error' and 'CORS' in net['msg'] and pg.evaluate("()=>document.querySelectorAll('.fn-tgt').length") == 0, net)
    check(tag + ': traffic note on the map says not for collision avoidance', onscreen('#fn-tfcnote') and 'not for collision avoidance' in pg.inner_text('#fn-tfcnote').lower())
    sheet('full')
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
    pg.evaluate("()=>{Object.values(FlyNav._t.A.targets).forEach(t=>t.ts-=95000);FlyNav._t.renderTargets();}")
    check(tag + ': after 90 seconds without a report, targets disappear', pg.evaluate("()=>document.querySelectorAll('.fn-tgt').length") == 0)
    state['relay'] = '429'; pg.evaluate("()=>FlyNav._t.poll()"); pg.wait_for_timeout(1500)
    check(tag + ': when adsb.lol says too many requests, the app waits as asked', 'slow down' in pg.evaluate("()=>FlyNav._t.A.net.msg") and '120 seconds' in pg.evaluate("()=>FlyNav._t.A.net.msg"))
    state['relay'] = 'ok'
    b64 = base64.b64encode(gdl_traffic(0x4010AB, 51.32, -0.60, 1800, 75, 90, 'G-PAWX') + gdl_traffic(0x4010AC, 51.33, -0.58, 2500, 70, 180, 'G-PAWY')).decode()
    n = pg.evaluate("(b)=>window.NPPLTraffic.pushGdl90(b)", b64); pg.wait_for_timeout(300)
    pt = pg.evaluate("()=>Object.values(FlyNav._t.A.targets).filter(t=>t.src==='pilotaware').map(t=>[t.cs,t.altFt,t.trk])")
    check(tag + ': PilotAware GDL90 from an app bridge appears as traffic (orange)', n == 2 and sorted(pt) == [['G-PAWX', 1800, 90], ['G-PAWY', 2500, 180]], (n, pt))
    check(tag + ': PilotAware shows as connected', 'connected' in pg.inner_text('#fn-src-paw') and 'not connected' not in pg.inner_text('#fn-src-paw'))
    pg.click('#fn-paw-test'); pg.wait_for_timeout(4500)
    pm = pg.inner_text('#fn-src-paw')
    check(tag + ': Check PilotAware Wi-Fi explains the result (on https: the browser blocks it)', ('blocked the check' in pm and 'https' in pm) if BASE.startswith('https:') else '192.168.1.1' in pm, pm)
    # navigation again, with traffic, through the map modes
    sheet('half')
    pg.click('#fp-routecard [data-fn-go]'); pg.wait_for_timeout(1500)
    n = pg.evaluate("(b)=>window.NPPLTraffic.pushGdl90(b)", b64); pg.wait_for_timeout(300)
    for tb in ('sat', 'simple', 'caa'):
        pg.evaluate("(t)=>RouteChartUI._t.setTab(t)", tb); pg.wait_for_timeout(700)
    check(tag + ': changing map mode keeps our aircraft and traffic', pg.evaluate("()=>!!document.querySelector('.fn-own') && document.querySelectorAll('.fn-tgt').length>0"))
    check(tag + ': traffic labels and collision-avoidance note still show while navigating', onscreen('#fn-tfcnote') and not hit(R('#fn-tfcnote'), R('#fn-navbar')) and not hit(R('#fn-tfcnote'), R('#rc-stamp')))
    pg.click('#fn-navbar [data-fn-end]'); pg.wait_for_timeout(300)
    # the plain UK route chart is unchanged
    pg.click('.fp-back'); pg.wait_for_timeout(600)
    if pg.query_selector('[data-go="uk-chart"]') is None:
        pg.goto(BASE); pg.wait_for_timeout(1500); pg.evaluate("document.querySelectorAll('#pwa-install-hint,#splash').forEach(e=>e.remove())")
    pg.click('[data-go="uk-chart"]')
    pg.wait_for_function("()=>RouteChartUI._t.S && RouteChartUI._t.S.data", timeout=40000); pg.wait_for_timeout(500)
    tabs = pg.evaluate("()=>[...document.querySelectorAll('.rc-tabs [data-rc-tab]')].map(b=>b.getAttribute('data-rc-tab'))")
    check(tag + ': the UK route chart still has its five views and no moving-map parts', tabs == ['caa', 'sat', 'simple', 'sim', 'script'] and not pg.query_selector('#fn-nav') and not pg.evaluate("()=>FlyNav._t.A"), tabs)
    check(tag + ': the UK route chart keeps the normal header (not full screen)', pg.is_visible('.topbar') and not pg.evaluate("()=>document.documentElement.classList.contains('fp-open')"))
    check(tag + ': no page errors', not errs, errs)
    b.close()
print('\n%d passed, %d failed' % (passed, failed))
sys.exit(1 if failed else 0)
