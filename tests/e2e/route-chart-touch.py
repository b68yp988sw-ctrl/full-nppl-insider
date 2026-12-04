"""Playwright touch tests for the UK route chart (SkyDemon-style rubber-band editing and full screen).
Run against a local static server of the repo:  python3 tests/e2e/route-chart-touch.py http://127.0.0.1:8817/index.html [screenshot-dir]
Uses real touch events (Chrome DevTools Protocol), a 390x844 phone viewport and the Booker to Shoreham sample route."""
import json, sys, math
from playwright.sync_api import sync_playwright
BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8817/index.html'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
ROUTE = {"wps": [{"lat": 51.61167, "lon": -0.80833, "name": "Wycombe Air Park (Booker)", "short": "Wycombe", "icao": "EGTB"},
                 {"lat": 50.83556, "lon": -0.29722, "name": "Shoreham", "short": "Shoreham", "icao": "EGKA"}],
         "alt": 2000, "legAlts": [], "tas": 80, "wind": {"dir": 230, "kt": 15, "ref": "T"}}
passed, failed = 0, 0
def check(name, cond, info=''):
    global passed, failed
    if cond: passed += 1; print('ok  ', name)
    else: failed += 1; print('FAIL', name, info)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=3, is_mobile=True, has_touch=True, service_workers='block', timezone_id='Europe/London')
    ctx.add_init_script("localStorage.setItem('nppl_ios_install_hint_dismissed','1');localStorage.setItem('nppl_uk_chart_route_v1'," + json.dumps(json.dumps(ROUTE)) + ")")
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE); pg.wait_for_timeout(1500)
    pg.add_style_tag(content=':root{--safe-t:47px !important}')
    def clickif(sel):
        el = pg.query_selector(sel)
        if el and el.is_visible(): el.click(); pg.wait_for_timeout(400)
    if pg.query_selector('#gate-ack'): pg.check('#gate-ack'); pg.click('#gate-enter'); pg.wait_for_timeout(500)
    clickif('[data-lang="en"]'); clickif('#lang-continue'); clickif('[data-ac-variant]'); clickif('#ac-continue')
    pg.evaluate("document.querySelectorAll('#pwa-install-hint,#splash').forEach(e=>e.remove())")
    pg.click('[data-go="uk-chart"]')
    pg.wait_for_function("()=>window.RouteChartUI && RouteChartUI._t.S && RouteChartUI._t.S.data && RouteChartUI._t.S.analysis", timeout=40000)
    pg.wait_for_timeout(1500)
    cdp = ctx.new_cdp_session(pg)
    def touch(kind, x, y):
        cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [] if kind == 'touchEnd' else [{'x': x, 'y': y, 'radiusX': 6, 'radiusY': 6, 'force': 1, 'id': 1}]})
    def drag(x0, y0, x1, y1, steps=14, hold_end=False, shot=None):
        touch('touchStart', x0, y0); pg.wait_for_timeout(60)
        for k in range(1, steps + 1):
            touch('touchMove', x0 + (x1 - x0) * k / steps, y0 + (y1 - y0) * k / steps); pg.wait_for_timeout(25)
        pg.wait_for_timeout(120)
        if shot: pg.screenshot(path=shot)
        touch('touchEnd', x1, y1); pg.wait_for_timeout(500)
    def centre(el):
        r = el.bounding_box(); return r['x'] + r['width'] / 2, r['y'] + r['height'] / 2
    S = lambda js: pg.evaluate("()=>{const S=RouteChartUI._t.S;return " + js + "}")
    # ---- full screen ----
    pg.click('#rc-expand'); pg.wait_for_timeout(700)
    box = pg.evaluate("()=>{const r=document.getElementById('rc-stage').getBoundingClientRect();return [r.left,r.top,r.width,r.height]}")
    check('full screen covers nearly the whole screen', box[2] >= 389 and box[3] >= 844 - 47 - 40, box)
    check('full screen keeps the five tabs on the map (1:500,000 chart, Satellite, Simple, Radio sim, Radio script)', pg.locator('#rc-fsbar [data-rc-tab]').count() == 5 and pg.locator('#rc-fsbar').is_visible())
    check('close button visible below the safe area', pg.evaluate("()=>{const r=document.getElementById('rc-expand').getBoundingClientRect();return r.top>=47 && r.height>=44}"))
    check('altitude control on the map in full screen', pg.locator('#rc-fsalt').is_visible())
    sizes = pg.evaluate("()=>[...document.querySelectorAll('.rc-wp,.rc-mid,.rc-fstab,.rc-fsstep,#rc-expand')].map(e=>{const r=e.getBoundingClientRect();return Math.min(r.width,r.height)})")
    check('touch targets at least 44 px', min(sizes) >= 44, sizes)
    S("(S.map.invalidateSize(),0)"); pg.evaluate("()=>RouteChartUI._t.fitRoute()"); pg.wait_for_timeout(1200)
    if SHOTS: pg.screenshot(path=SHOTS + '/06-fullscreen-caa.png')
    pg.click('#rc-fsbar [data-rc-tab="sat"]'); pg.wait_for_timeout(2500)
    check('tab switch inside full screen', S("S.tab") == 'sat' and S("S.expanded") is True)
    if SHOTS: pg.screenshot(path=SHOTS + '/06b-fullscreen-satellite.png')
    pg.click('#rc-fsbar [data-rc-tab="caa"]'); pg.wait_for_timeout(1200)
    pg.click('#rc-fsalt [data-rc-alt="500"]'); pg.wait_for_timeout(400)
    check('altitude + in full screen', S("S.route.alt") == 2500 and '2,500' in pg.inner_text('#rc-fs-alt-v'))
    pg.click('#rc-fsalt [data-rc-alt="-500"]'); pg.wait_for_timeout(400)
    # ---- insert: drag the + in the middle of the leg ----
    mids = pg.query_selector_all('.rc-mid')
    check('leg handle shown', len(mids) == 1, len(mids))
    x0, y0 = centre(mids[0])
    x1, y1 = x0 + 95, y0 - 20
    drag(x0, y0, x1, y1, shot=(SHOTS + '/07-mid-drag-insert.png') if SHOTS else None)
    n = S("S.route.wps.length")
    check('insert: dragging the leg handle adds a turning point', n == 3, n)
    exp = pg.evaluate("([x,y])=>{const S=RouteChartUI._t.S;const r=S.map.getContainer().getBoundingClientRect();const ll=S.map.containerPointToLatLng([x-r.left,y-r.top]);return [ll.lat,ll.lng]}", [x1, y1])
    got = S("[S.route.wps[1].lat,S.route.wps[1].lon]")
    check('insert: new point is where the finger let go (< 0.3 NM)', math.hypot((exp[0] - got[0]) * 60, (exp[1] - got[1]) * 60 * math.cos(math.radians(exp[0]))) < 0.3, (exp, got))
    check('insert: two legs, each re-worked (geodesic, WMM, wind)', pg.evaluate("""()=>{const S=RouteChartUI._t.S;const L=S.analysis.legs;if(L.length!==2)return false;
        return L.every(l=>{const g=NavCalc.inverse(l.from.lat,l.from.lon,l.to.lat,l.to.lon);const mid=NavCalc.along(l.from,l.to,0.5);const v=NavCalc.magnetic(mid.lat,mid.lon,l.alt,new Date()).dec;
        const w=NavCalc.windTriangle(g.azi1,80,230,15);return Math.abs(l.dist-g.m/1852)<1e-9&&Math.abs(l.variation-v)<0.01&&Math.abs(l.headingT-w.headingT)<1e-9&&Math.abs(l.gs-w.gs)<1e-9})}"""))
    check('insert: radio script re-sequenced', S("S.calls.length>0 && S.calls.every((c,i,a)=>i===0||c.s>=a[i-1].s) && S.calls[S.calls.length-1].s<=S.analysis.total"))
    check('insert: nav log shows 2 legs', pg.locator('.rc-navlog .rc-leg').count() == 2)
    # ---- move: drag the new turning point ----
    wps = pg.query_selector_all('.rc-wp')
    check('three waypoint markers', len(wps) == 3, len(wps))
    before = S("[S.route.wps[1].lat,S.route.wps[1].lon, S.analysis.legs[0].trackM]")
    x0, y0 = centre(wps[1])
    drag(x0, y0, x0 - 40, y0 + 70, shot=(SHOTS + '/08-mid-drag-move.png') if SHOTS else None)
    after = S("[S.route.wps[1].lat,S.route.wps[1].lon, S.analysis.legs[0].trackM]")
    check('move: dragging a point moves it', S("S.route.wps.length") == 3 and abs(after[0] - before[0]) > 0.01, (before, after))
    check('move: magnetic track re-worked', abs(after[2] - before[2]) > 0.5, (before[2], after[2]))
    check('move: ends untouched', S("S.route.wps[0].icao==='EGTB' && S.route.wps[2].icao==='EGKA'"))
    # ---- pan: a finger on empty map pans and does not move the route ----
    c0 = S("[S.map.getCenter().lat,S.map.getCenter().lng]"); w0 = S("JSON.stringify(S.route.wps)")
    drag(330, 560, 250, 500)
    c1 = S("[S.map.getCenter().lat,S.map.getCenter().lng]")
    check('pan: map moves, route does not', c0 != c1 and S("JSON.stringify(S.route.wps)") == w0, (c0, c1))
    # ---- delete: press and hold the turning point, then undo ----
    pg.evaluate("()=>RouteChartUI._t.fitRoute()"); pg.wait_for_timeout(600)
    wps = pg.query_selector_all('.rc-wp'); x0, y0 = centre(wps[1])
    touch('touchStart', x0, y0); pg.wait_for_timeout(900); touch('touchEnd', x0, y0); pg.wait_for_timeout(600)
    check('delete: press and hold removes the point', S("S.route.wps.length") == 2, S("S.route.wps.map(w=>w.name)"))
    check('delete: no Point-removed undo pop-up', not pg.locator('#rc-undobar').is_visible() and pg.locator('#rc-undobar').count() == 0)
    if SHOTS: pg.screenshot(path=SHOTS + '/09-hold-delete-undo.png')
    pg.evaluate("()=>RouteChartUI._t.undo()"); pg.wait_for_timeout(600)
    check('delete: the Your-route Undo restores the point', S("S.route.wps.length") == 3 and S("S.analysis.legs.length") == 2, S("S.route.wps.map(w=>w.name)"))
    # tap on a point opens the remove popup
    wps = pg.query_selector_all('.rc-wp'); x0, y0 = centre(wps[1])
    pg.touchscreen.tap(x0, y0); pg.wait_for_timeout(600)
    check('tap a point: remove button offered', pg.locator('.leaflet-popup .rc-pop-del').count() == 1)
    pg.click('.leaflet-popup .rc-pop-del'); pg.wait_for_timeout(600)
    check('tap a point: remove works', S("S.route.wps.length") == 2, S("S.route.wps.map(w=>w.name)"))
    # ---- plotting by tap works in full screen ----
    pg.touchscreen.tap(120, 600); pg.wait_for_timeout(600)
    check('tap adds a point in full screen', S("S.route.wps.length") == 3, S("S.route.wps.map(w=>w.name)"))
    pg.evaluate("()=>RouteChartUI._t.undo()")
    pg.wait_for_timeout(400)
    # ---- v12: Clear route on the full-screen map (no modal, no undo pop-up; Undo restores) ----
    check('Clear route is on the map when the route has two or more points', pg.locator('#rc-fsclear').is_visible() and 'Clear' in pg.inner_text('#rc-fsclear'))
    boxes = pg.evaluate("""()=>{
      const box=id=>{const e=document.getElementById(id);if(!e||e.hidden||e.getClientRects().length===0)return null;return e.getBoundingClientRect();}
      const z=document.querySelector('.leaflet-control-zoom');
      const ids={clear:box('rc-fsclear'),key:box('rc-keybtn'),close:box('rc-expand'),alt:box('rc-fsalt'),mode:box('rc-mode'),zoom:z&&z.getBoundingClientRect()};
      const hit=(a,b)=>!!(a&&b&&a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top);
      return {ids, overlapKey:hit(ids.clear,ids.key), overlapClose:hit(ids.clear,ids.close), overlapAlt:hit(ids.clear,ids.alt), overlapMode:hit(ids.clear,ids.mode), overlapZoom:hit(ids.clear,ids.zoom),
        inView: ids.clear && ids.clear.left>=0 && ids.clear.right<=390 && ids.clear.top>=47 && ids.clear.bottom<=844};
    }""")
    check('Clear route does not cover the Key, Close, altitude, Tap-adds-point or zoom controls', not any([boxes['overlapKey'], boxes['overlapClose'], boxes['overlapAlt'], boxes['overlapMode'], boxes['overlapZoom']]) and boxes['inView'], boxes)
    pg.click('#rc-fsclear'); pg.wait_for_timeout(200)
    check('first tap asks to tap again and does not clear', S("S.route.wps.length") == 2 and 'Tap again' in pg.inner_text('#rc-fsclear') and S("S.clearArmed") is True)
    pg.wait_for_timeout(3200)
    check('the confirm wait ends after 3 seconds and the route is still there', S("S.route.wps.length") == 2 and S("S.clearArmed") is False and 'Clear' in pg.inner_text('#rc-fsclear') and 'Tap again' not in pg.inner_text('#rc-fsclear'))
    pg.click('#rc-fsclear'); pg.wait_for_timeout(150)
    pg.click('#rc-fsclear'); pg.wait_for_timeout(500)
    check('second tap clears the shared route on the map', S("S.route.wps.length") == 0)
    check('Clear route hides once the route is empty', not pg.locator('#rc-fsclear').is_visible())
    check('clearing from the map does not show an undo pop-up', not pg.locator('#rc-undobar').is_visible() and pg.locator('#rc-undobar').count() == 0)
    pg.evaluate("()=>RouteChartUI._t.undo()"); pg.wait_for_timeout(500)
    check('Undo brings the route back after a map clear', S("S.route.wps.length===2 && S.route.wps[0].icao==='EGTB' && S.route.wps[S.route.wps.length-1].icao==='EGKA'"))
    check('Clear route returns once the route is restored', pg.locator('#rc-fsclear').is_visible() and 'Clear' in pg.inner_text('#rc-fsclear'))
    # still no pop-up after undo
    check('undo after a map clear still has no pop-up bar', not pg.locator('#rc-undobar').is_visible() and pg.locator('#rc-undobar').count() == 0)
    # ---- close ----
    pg.click('#rc-expand'); pg.wait_for_timeout(500)
    check('close returns to the page', S("S.expanded") is False and not pg.locator('#rc-fsbar').is_visible())
    check('Clear route is not shown on the collapsed map (Your route already has Clear)', not pg.locator('#rc-fsclear').is_visible())
    # ---- v8: Departing from / Arriving at / stop-off ----
    pg.locator('#rc-q-dep').scroll_into_view_if_needed()
    pg.wait_for_timeout(200)
    check('Departing from and Arriving at search boxes are there', pg.locator('#rc-q-dep').count() == 1 and pg.locator('#rc-q-arr').count() == 1)
    check('boxes show Booker and Shoreham', (('Booker' in pg.input_value('#rc-q-dep') or 'Wycombe' in pg.input_value('#rc-q-dep')) and 'Shoreham' in pg.input_value('#rc-q-arr')))
    check('Add stop-off is enabled with a departure and an arrival', pg.locator('#rc-addstop').is_enabled())
    # a turning point already on the route (if any) is not a stop
    check('map-tap / mid-handle points are not stop-offs', S("S.route.wps.every((p,i)=>i===0||i===S.route.wps.length-1||!p.stop)"))
    pg.click('#rc-addstop'); pg.wait_for_timeout(250)
    check('Add stop-off shows a search box', pg.locator('#rc-q-stop').is_visible())
    pg.fill('#rc-q-stop', 'Popham'); pg.wait_for_timeout(400)
    check('search results include Popham', pg.locator('#rc-suggest-stop .rc-sug').count() >= 1 and 'Popham' in pg.inner_text('#rc-suggest-stop'))
    pg.locator('#rc-suggest-stop .rc-sug').first.click(); pg.wait_for_timeout(900)
    check('stop-off added as a landing between A and B', S("S.route.wps.length>=3 && S.route.wps.filter(p=>p.stop).length===1 && S.route.wps.find(p=>p.stop).icao==='EGHP' && S.route.wps[0].icao==='EGTB' && S.route.wps[S.route.wps.length-1].icao==='EGKA'"))
    check('two trip legs in the summary', 'Leg 1:' in pg.inner_text('#rc-summary') and 'Popham' in pg.inner_text('#rc-summary') and 'Leg 2:' in pg.inner_text('#rc-summary') and pg.locator('.rc-sector').count() == 2)
    pg.click('[data-rc-tab="script"]'); pg.wait_for_timeout(800)
    script = pg.inner_text('#rc-script')
    check('Radio script names both legs', 'Leg 1:' in script and 'Leg 2:' in script and 'Popham' in script)
    check('Radio script has two departures', script.lower().count('before departure') >= 2 or script.lower().count('radio check') >= 2, script.lower().count('before departure'))
    check('Radio script still ends at Shoreham', 'Shoreham' in script)
    pg.click('[data-rc-tab="caa"]'); pg.wait_for_timeout(700)
    check('stop marker on the 1:500,000 map', S("S.route.wps.some(p=>p.stop)") and pg.locator('.rc-wp-stop').count() >= 1)
    pg.locator('#rc-undo').scroll_into_view_if_needed(); pg.click('#rc-undo'); pg.wait_for_timeout(400)
    check('Undo removes the stop-off', S("!S.route.wps.some(p=>p.stop) && S.route.wps[0].icao==='EGTB' && S.route.wps[S.route.wps.length-1].icao==='EGKA'"))
    check('no page errors', not errs, errs)
    b.close()
print(f'\n{passed} passed, {failed} failed')
sys.exit(1 if failed else 0)
