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
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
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
    check('route panel has no help paragraph or "No points yet"', 'Search for a departure' not in pg.inner_text('#rc') and 'No points yet' not in pg.inner_text('#rc') and pg.locator('.rc-hint').count()==0)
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
    # ---- v12b: press and hold a point no longer removes it; hold then drag moves it ----
    pg.evaluate("()=>RouteChartUI._t.fitRoute()"); pg.wait_for_timeout(600)
    wps = pg.query_selector_all('.rc-wp'); x0, y0 = centre(wps[1])
    touch('touchStart', x0, y0); pg.wait_for_timeout(900); touch('touchEnd', x0, y0); pg.wait_for_timeout(600)
    check('hold a point: it is not removed', S("S.route.wps.length") == 3, S("S.route.wps.map(w=>w.name)"))
    pg.evaluate("()=>RouteChartUI._t.S.map.closePopup()"); pg.wait_for_timeout(200)
    before = S("[S.route.wps[1].lat,S.route.wps[1].lon,S.analysis.legs[0].dist,S.analysis.legs[1].headingM]")
    wps = pg.query_selector_all('.rc-wp'); x0, y0 = centre(wps[1])
    touch('touchStart', x0, y0); pg.wait_for_timeout(450)
    for k in range(1, 15): touch('touchMove', x0 + 3 * k, y0 - 4 * k); pg.wait_for_timeout(25)
    touch('touchEnd', x0 + 42, y0 - 56); pg.wait_for_timeout(600)
    after = S("[S.route.wps[1].lat,S.route.wps[1].lon,S.analysis.legs[0].dist,S.analysis.legs[1].headingM]")
    check('hold then drag a point moves it, distances and headings re-worked', S("S.route.wps.length") == 3 and abs(after[0] - before[0]) > 0.005 and abs(after[2] - before[2]) > 0.1 and abs(after[3] - before[3]) > 0.1, (before, after))
    check('no Point-removed undo pop-up', not pg.locator('#rc-undobar').is_visible() and pg.locator('#rc-undobar').count() == 0)
    # ---- v12b: Undo button on the map, right beside Clear, in the Tap-adds-point row ----
    check('Undo button shows on the map after an edit', pg.locator('#rc-fsundo').is_visible() and 'Undo' in pg.inner_text('#rc-fsundo'))
    pg.click('#rc-fsundo'); pg.wait_for_timeout(500)
    got = S("[S.route.wps[1].lat,S.route.wps[1].lon]")
    check('map Undo puts the moved point back', abs(got[0] - before[0]) < 1e-6 and abs(got[1] - before[1]) < 1e-6, (before, got))
    # ---- v12b: press and hold the route line, then drag: a new point goes in and follows the finger ----
    pg.evaluate("()=>RouteChartUI._t.fitRoute()"); pg.wait_for_timeout(600)
    pt = pg.evaluate("""()=>{const S=RouteChartUI._t.S;const r=S.map.getContainer().getBoundingClientRect();const pts=S.legPts[1];const q=pts[Math.round(pts.length*0.3)];
      const c=S.map.latLngToContainerPoint(q);return [c.x+r.left,c.y+r.top]}""")
    n0 = S("S.route.wps.length"); c0 = S("[S.map.getCenter().lat,S.map.getCenter().lng]")
    touch('touchStart', pt[0], pt[1]); pg.wait_for_timeout(480)
    for k in range(1, 15): touch('touchMove', pt[0] + 5 * k, pt[1] + 2 * k); pg.wait_for_timeout(25)
    pg.wait_for_timeout(100)
    check('leg hold-drag: a new point follows the finger while dragging', pg.locator('.rc-wp-new').count() == 1 and S("S.dragging") is True)
    if SHOTS: pg.screenshot(path=SHOTS + '/10-leg-hold-drag.png')
    touch('touchEnd', pt[0] + 70, pt[1] + 28); pg.wait_for_timeout(700)
    c1 = S("[S.map.getCenter().lat,S.map.getCenter().lng]")
    check('leg hold-drag: a point is put in on that leg', S("S.route.wps.length") == n0 + 1 and S("S.route.wps[2].tp===true && !S.route.wps[2].name"), S("S.route.wps.map(w=>w.name)"))
    exp = pg.evaluate("([x,y])=>{const S=RouteChartUI._t.S;const r=S.map.getContainer().getBoundingClientRect();const ll=S.map.containerPointToLatLng([x-r.left,y-r.top]);return [ll.lat,ll.lng]}", [pt[0] + 70, pt[1] + 28])
    got = S("[S.route.wps[2].lat,S.route.wps[2].lon]")
    check('leg hold-drag: new point is where the finger let go (< 0.3 NM)', math.hypot((exp[0] - got[0]) * 60, (exp[1] - got[1]) * 60 * math.cos(math.radians(exp[0]))) < 0.3, (exp, got))
    check('leg hold-drag: the map did not pan', abs(c0[0] - c1[0]) < 1e-6 and abs(c0[1] - c1[1]) < 1e-6, (c0, c1))
    check('leg hold-drag: legs, distances and times re-worked', S("S.analysis.legs.length") == n0 and S("Math.abs(S.analysis.legs.reduce((a,l)=>a+l.dist,0)-S.analysis.total)<1e-6") and S("S.analysis.legs.every(l=>l.dist>0&&isFinite(l.headingM)&&isFinite(l.gs))"))
    check('leg hold-drag: no stray click point added', S("S.route.wps.length") == n0 + 1)
    pg.click('#rc-fsundo'); pg.wait_for_timeout(500)
    check('map Undo takes the inserted point out again', S("S.route.wps.length") == n0)
    # a quick swipe on the line pans the map and does not put a point in
    pt = pg.evaluate("""()=>{const S=RouteChartUI._t.S;const r=S.map.getContainer().getBoundingClientRect();const pts=S.legPts[1];const q=pts[Math.round(pts.length*0.3)];
      const c=S.map.latLngToContainerPoint(q);return [c.x+r.left,c.y+r.top]}""")
    c0 = S("[S.map.getCenter().lat,S.map.getCenter().lng]")
    drag(pt[0], pt[1], pt[0] - 80, pt[1] - 40, steps=8)
    c1 = S("[S.map.getCenter().lat,S.map.getCenter().lng]")
    check('quick swipe on the line pans the map, no point added', S("S.route.wps.length") == n0 and c0 != c1, (c0, c1))
    pg.evaluate("()=>RouteChartUI._t.fitRoute()"); pg.wait_for_timeout(600)
    # tap on a point opens the remove popup
    wps = pg.query_selector_all('.rc-wp'); x0, y0 = centre(wps[1])
    pg.touchscreen.tap(x0, y0); pg.wait_for_timeout(600)
    check('tap a point: remove button offered', pg.locator('.leaflet-popup .rc-pop-del').count() == 1)
    pg.click('.leaflet-popup .rc-pop-del'); pg.wait_for_timeout(600)
    check('tap a point: remove works', S("S.route.wps.length") == 2, S("S.route.wps.map(w=>w.name)"))
    # ---- plotting by tap works in full screen ----
    pg.touchscreen.tap(120, 600); pg.wait_for_timeout(600)
    check('tap adds a point in full screen', S("S.route.wps.length") == 3, S("S.route.wps.map(w=>w.name)"))
    # ---- v12b: no "Turning point" text and no decimal coordinates anywhere in the route UI ----
    txt = pg.evaluate("""()=>{const r=document.getElementById('rc');const a=[...r.querySelectorAll('[aria-label],[title]')].map(e=>(e.getAttribute('aria-label')||'')+' '+(e.getAttribute('title')||'')).join(' ');
      return r.innerText+' '+a}""")
    import re as _re
    check('no "Turning point" text in the route list, labels or aria', 'turning point' not in txt.lower(), [m.start() for m in _re.finditer('(?i)turning point', txt)][:3])
    check('no decimal latitude/longitude in the route list', not _re.search(r'\b-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}', pg.inner_text('#rc-wps')), pg.inner_text('#rc-wps'))
    check('a map point is listed by its number', 'Point 1' in pg.inner_text('#rc-wps'), pg.inner_text('#rc-wps'))
    wps = pg.query_selector_all('.rc-wp'); x0, y0 = centre(wps[1])
    pg.touchscreen.tap(x0, y0); pg.wait_for_timeout(500)
    pop = pg.inner_text('.leaflet-popup') if pg.locator('.leaflet-popup').count() else ''
    check('point popup has no "Turning point" text or coordinates', 'turning point' not in pop.lower() and not _re.search(r'\d+\.\d{3}', pop) and 'Point 1' in pop, pop)
    pg.evaluate("()=>RouteChartUI._t.S.map.closePopup()")
    # ---- v12b: altitude per leg on the Simple profile strip: slide a finger up or down ----
    pg.click('#rc-fsbar [data-rc-tab="simple"]'); pg.wait_for_timeout(1500)
    check('profile strip shows on Simple', pg.locator('#rc-mprof').is_visible())
    sb = pg.locator('#rc-mprof').bounding_box()
    lx = pg.evaluate("""()=>{const S=RouteChartUI._t.S,g=S._mp,el=document.getElementById('rc-mprof').getBoundingClientRect();const l=g.legs[1];const s=(l[0]+l[1])/2;
      return el.left+(g.padL+(g.W-g.padL-g.padR)*s/g.total)*el.width/g.W}""")
    a1 = S("RouteChartCore.legAlt(S.route,1)"); a0 = S("RouteChartCore.legAlt(S.route,0)"); u0 = S("S.undo.length")
    ys = sb['y'] + sb['height'] / 2
    touch('touchStart', lx, ys); pg.wait_for_timeout(80)
    for k in range(1, 11): touch('touchMove', lx, ys - 4 * k); pg.wait_for_timeout(30)
    pg.wait_for_timeout(120)
    live = pg.inner_text('#rc-mprof') if False else pg.evaluate("()=>document.getElementById('rc-mprof').textContent")
    check('altitude strip: live value in feet shows while sliding', 'Leg 2:' in live and 'ft' in live, live[:200])
    if SHOTS: pg.screenshot(path=SHOTS + '/12-alt-strip-drag.png')
    touch('touchEnd', lx, ys - 40); pg.wait_for_timeout(600)
    a1b = S("RouteChartCore.legAlt(S.route,1)")
    check('altitude strip: sliding up 40 px raises that leg by 1,000 ft (100 ft steps)', a1b == a1 + 1000 and a1b % 100 == 0, (a1, a1b))
    check('altitude strip: other legs unchanged', S("RouteChartCore.legAlt(S.route,0)") == a0)
    check('altitude strip: analysis uses the new leg altitude', S("S.analysis.legs[1].alt") == a1b)
    check('altitude strip: one undo step per slide', S("S.undo.length") == u0 + 1)
    pg.click('#rc-fsundo'); pg.wait_for_timeout(500)
    check('map Undo restores the leg altitude', S("RouteChartCore.legAlt(S.route,1)") == a1)
    pg.click('#rc-fsbar [data-rc-tab="caa"]'); pg.wait_for_timeout(900)
    pg.evaluate("()=>RouteChartUI._t.undo()")
    pg.wait_for_timeout(400)
    # ---- v12: Clear route on the full-screen map (no modal, no undo pop-up; Undo restores) ----
    check('Clear route is on the map when the route has two or more points', pg.locator('#rc-fsclear').is_visible() and 'Clear' in pg.inner_text('#rc-fsclear'))
    boxes = pg.evaluate("""()=>{
      const box=id=>{const e=document.getElementById(id);if(!e||e.hidden||e.getClientRects().length===0)return null;return e.getBoundingClientRect();}
      const z=document.querySelector('.leaflet-control-zoom');
      const ids={clear:box('rc-fsclear'),undo:box('rc-fsundo'),key:box('rc-keybtn'),close:box('rc-expand'),alt:box('rc-fsalt'),mode:box('rc-mode'),zoom:z&&z.getBoundingClientRect()};
      const hit=(a,b)=>!!(a&&b&&a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top);
      const any=(a)=>['key','close','alt','mode','zoom'].some(k=>hit(a,ids[k]));
      const mid=r=>r.top+r.height/2;
      return {ids, overlapClear:any(ids.clear), overlapUndo:any(ids.undo)||hit(ids.clear,ids.undo),
        clearRightOfMode: !!(ids.clear&&ids.mode&&ids.clear.left>=ids.mode.right&&ids.clear.left-ids.mode.right<=12&&Math.abs(mid(ids.clear)-mid(ids.mode))<3),
        undoRightOfClear: !!(ids.undo&&ids.clear&&ids.undo.left>=ids.clear.right&&ids.undo.left-ids.clear.right<=12&&Math.abs(mid(ids.undo)-mid(ids.clear))<3),
        inView: !!(ids.clear && ids.undo && ids.clear.left>=0 && ids.undo.right<=390 && ids.clear.top>=47 && ids.clear.bottom<=844)};
    }""")
    check('Clear sits immediately right of Tap adds point, same row', boxes['clearRightOfMode'], boxes['ids'])
    check('Undo sits immediately right of Clear, same row', boxes['undoRightOfClear'], boxes['ids'])
    check('Clear and Undo do not cover the Key, Close, altitude, Tap-adds-point or zoom controls', not boxes['overlapClear'] and not boxes['overlapUndo'] and boxes['inView'], boxes)
    if SHOTS: pg.screenshot(path=SHOTS + '/11-button-row.png')
    pg.click('#rc-fsclear'); pg.wait_for_timeout(200)
    check('first tap asks to tap again and does not clear', S("S.route.wps.length") == 2 and 'Tap again' in pg.inner_text('#rc-fsclear') and S("S.clearArmed") is True)
    pg.wait_for_timeout(3200)
    check('the confirm wait ends after 3 seconds and the route is still there', S("S.route.wps.length") == 2 and S("S.clearArmed") is False and 'Clear' in pg.inner_text('#rc-fsclear') and 'Tap again' not in pg.inner_text('#rc-fsclear'))
    pg.click('#rc-fsclear'); pg.wait_for_timeout(150)
    pg.click('#rc-fsclear'); pg.wait_for_timeout(500)
    check('second tap clears the shared route on the map', S("S.route.wps.length") == 0)
    check('cleared list is blank: no "No points yet" and no help paragraph', pg.inner_text('#rc-wps').strip()=='' and 'No points yet' not in pg.inner_text('#rc') and 'Search for a departure' not in pg.inner_text('#rc') and pg.locator('.rc-hint').count()==0)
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
    # ---- v12c: Clear and Undo also sit on the smaller inline map, beside Tap adds point ----
    check('Clear is on the inline map when the route has two or more points', pg.locator('#rc-fsclear').is_visible() and 'Clear' in pg.inner_text('#rc-fsclear'))
    check('Undo is on the inline map', pg.locator('#rc-fsundo').is_visible() and 'Undo' in pg.inner_text('#rc-fsundo'))
    inline = pg.evaluate("""()=>{
      const box=id=>{const e=document.getElementById(id);if(!e||e.hidden||e.getClientRects().length===0)return null;return e.getBoundingClientRect();}
      const z=document.querySelector('.leaflet-control-zoom');
      const wrap=document.getElementById('rc-mapwrap').getBoundingClientRect();
      const ids={clear:box('rc-fsclear'),undo:box('rc-fsundo'),key:box('rc-keybtn'),close:box('rc-expand'),alt:box('rc-fsalt'),mode:box('rc-mode'),zoom:z&&z.getBoundingClientRect()};
      const hit=(a,b)=>!!(a&&b&&a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top);
      const any=(a)=>['key','close','alt','mode','zoom'].some(k=>hit(a,ids[k]));
      const mid=r=>r.top+r.height/2;
      const inside=r=>!!(r&&r.left>=wrap.left-1&&r.right<=wrap.right+1&&r.top>=wrap.top-1&&r.bottom<=wrap.bottom+1);
      return {ids, overlapClear:any(ids.clear), overlapUndo:any(ids.undo)||hit(ids.clear,ids.undo),
        clearRightOfMode: !!(ids.clear&&ids.mode&&ids.clear.left>=ids.mode.right-0.5&&ids.clear.left-ids.mode.right<=12&&Math.abs(mid(ids.clear)-mid(ids.mode))<3),
        undoRightOfClear: !!(ids.undo&&ids.clear&&ids.undo.left>=ids.clear.right-0.5&&ids.undo.left-ids.clear.right<=12&&Math.abs(mid(ids.undo)-mid(ids.clear))<3),
        inMap: inside(ids.clear)&&inside(ids.undo)&&inside(ids.mode)};
    }""")
    check('inline: Clear sits immediately right of Tap adds point, same row', inline['clearRightOfMode'], inline['ids'])
    check('inline: Undo sits immediately right of Clear, same row', inline['undoRightOfClear'], inline['ids'])
    check('inline: Clear and Undo do not cover Key, Close, altitude or zoom, and stay on the map', not inline['overlapClear'] and not inline['overlapUndo'] and inline['inMap'], inline)
    if SHOTS: pg.screenshot(path=SHOTS + '/13-inline-button-row.png')
    # two-tap confirm still works on the inline map
    n0 = S("S.route.wps.length")
    pg.click('#rc-fsclear'); pg.wait_for_timeout(200)
    check('inline: first tap asks to tap again and does not clear', S("S.route.wps.length") == n0 and 'Tap again' in pg.inner_text('#rc-fsclear') and S("S.clearArmed") is True)
    pg.click('#rc-fsclear'); pg.wait_for_timeout(500)
    check('inline: second tap clears the route', S("S.route.wps.length") == 0)
    check('inline: Clear hides once the route is empty, Undo stays (enabled)', (not pg.locator('#rc-fsclear').is_visible()) and pg.locator('#rc-fsundo').is_visible() and pg.evaluate("()=>!document.getElementById('rc-fsundo').disabled"))
    pg.click('#rc-fsundo'); pg.wait_for_timeout(500)
    check('inline: map Undo brings the route back', S("S.route.wps.length") == n0 and S("S.route.wps[0].icao==='EGTB'"))
    # disabled Undo when the history is empty (syncMapClear runs from setExpanded)
    pg.evaluate("()=>{RouteChartUI._t.S.undo.length=0;RouteChartUI._t.setExpanded(false);}")
    pg.wait_for_timeout(200)
    check('inline: Undo is disabled when there is nothing to undo', pg.locator('#rc-fsundo').is_visible() and pg.evaluate("()=>document.getElementById('rc-fsundo').disabled") is True)
    # Clear and Undo stay on Satellite and Simple (inline)
    pg.click('[data-rc-tab="sat"]'); pg.wait_for_timeout(800)
    check('inline Satellite: Clear and Undo still in the row', pg.locator('#rc-fsclear').is_visible() and pg.locator('#rc-fsundo').is_visible())
    pg.click('[data-rc-tab="simple"]'); pg.wait_for_timeout(800)
    check('inline Simple: Clear and Undo still in the row', pg.locator('#rc-fsclear').is_visible() and pg.locator('#rc-fsundo').is_visible())
    if SHOTS: pg.screenshot(path=SHOTS + '/14-inline-simple.png')
    pg.click('[data-rc-tab="caa"]'); pg.wait_for_timeout(600)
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
    st = pg.evaluate("""()=>{
      const row=document.querySelector('.rc-stop-row'); if(!row) return null;
      const cs=getComputedStyle(row), lab=getComputedStyle(row.querySelector('label')), inp=getComputedStyle(row.querySelector('.rc-q'));
      const xb=row.querySelector('.rc-x').getBoundingClientRect(), btn=getComputedStyle(document.getElementById('rc-addstop'));
      const nums=s=>(s.replace(/[^0-9.]+/g,' ').trim().split(' ').map(Number));
      const close=(a,b,t=12)=>a.length>=3 && b.length>=3 && [0,1,2].every(i=>Math.abs(a[i]-b[i])<=t);
      const lum=c=>c && c.length>=3 && 0.2126*c[0]+0.7152*c[1]+0.0722*c[2];
      return {rowBg:cs.backgroundColor,rowBd:cs.borderTopColor,lab:lab.color,inpBd:inp.borderTopColor,inpFg:inp.color,xW:xb.width,xH:xb.height,btnBg:btn.backgroundColor,
        okBd:close(nums(cs.borderTopColor),nums(btn.backgroundColor))||close(nums(cs.borderTopColor),[245,158,11]),
        labLum:lum(nums(lab.color)),inpLum:lum(nums(inp.color)),rowLum:lum(nums(cs.backgroundColor))};
    }""")
    check('Stop-off 1 row is amber like the + Stop-off button', st and st['okBd'] and st['rowBg'] not in ('rgba(0, 0, 0, 0)', 'rgb(11, 16, 32)'), st)
    check('Stop-off 1 label is amber or yellow (brighter than the tinted row)', st and st['labLum'] is not None and st['labLum'] > 140, st)
    check('Stop-off 1 field text is light and readable', st and st['inpLum'] is not None and st['inpLum'] > 160, st)
    check('Stop-off 1 remove button is at least 44 px', st and st['xW'] >= 44 and st['xH'] >= 44, st)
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
    # ---- v60: Departing from / Arriving at side by side, Add stop-off between, Route check sections, lessons card ----
    pg.locator('#rc-q-dep').scroll_into_view_if_needed(); pg.wait_for_timeout(300)
    g = pg.evaluate("()=>{const r=id=>{const b=document.getElementById(id).getBoundingClientRect();return [b.left,b.right,b.top,b.width,b.height]};const cs=id=>getComputedStyle(document.getElementById(id)).backgroundColor;return {d:r('rc-q-dep'),a:r('rc-q-arr'),b:r('rc-addstop'),bgB:cs('rc-addstop'),bgQ:cs('rc-q-dep')}}")
    check('Departing from and Arriving at are on one row', abs(g['d'][2] - g['a'][2]) < 2, g)
    check('Add stop-off sits between them, not overlapping', g['d'][1] <= g['b'][0] + 1 and g['b'][1] <= g['a'][0] + 1, g)
    check('Add stop-off is at least 44 px tall and has a name for screen readers', g['b'][4] >= 44 and 'stop-off' in (pg.get_attribute('#rc-addstop', 'aria-label') or '').lower(), g['b'])
    check('Add stop-off is a different colour from the search boxes', g['bgB'] != g['bgQ'] and g['bgB'] not in ('rgba(0, 0, 0, 0)',), g)
    check('both search boxes are wide enough to read (at least 100 px)', g['d'][3] >= 100 and g['a'][3] >= 100, g)
    secs = pg.evaluate("()=>[...document.querySelectorAll('#rc-analysis .rc-sec')].map(s=>{const t=s.querySelector('.rc-sec-t'),b=s.getBoundingClientRect();return {t:t.textContent,fs:parseFloat(getComputedStyle(t).fontSize),fw:getComputedStyle(t).fontWeight,sub:!!s.querySelector('.rc-sec-s').textContent.trim(),top:b.top,bottom:b.bottom,hasList:!!s.querySelector('ul,ol')}})")
    check('Route check has four titled section cards', len(secs) == 4 and [x['t'] for x in secs][0] == 'Airspace you enter or fly under' and secs[1]['t'] == 'NOTAMs along your route' and secs[2]['t'] == 'Warnings' and secs[3]['t'] == 'Procedures to follow', secs)
    check('section titles are bold and at least 17 px, each with a subtitle line', all(x['fs'] >= 17 and int(x['fw']) >= 700 and x['sub'] for x in secs), secs)
    check('sections are separated by at least 12 px', all(secs[i + 1]['top'] - secs[i]['bottom'] >= 12 for i in range(3)), secs)
    pg.locator('.rc-learn').scroll_into_view_if_needed(); pg.wait_for_timeout(300)
    m = pg.evaluate("()=>{const e=document.querySelector('.rc-learn').getBoundingClientRect(),p=document.querySelector('.rc-plan').getBoundingClientRect();return {l:e.left,r:e.right,w:e.width,pl:p.left,pw:p.width,vw:innerWidth,rows:document.querySelectorAll('.rc-learn .ht-row').length,rowH:Math.min(...[...document.querySelectorAll('.rc-learn .ht-row')].map(x=>x.getBoundingClientRect().height))}}")
    check('lessons and Help block is centred, the same width as the cards above', abs((m['l'] + m['r']) / 2 - m['vw'] / 2) < 2 and abs(m['w'] - m['pw']) < 2, m)
    check('lessons and Help block has two full-width rows, 44 px or taller', m['rows'] == 2 and m['rowH'] >= 44, m)
    # ---- v60: radio sim, drag the plane, skip to next call ----
    pg.evaluate("()=>window.scrollTo(0,0)")
    pg.click('[data-rc-tab="sim"]'); pg.wait_for_timeout(1500)
    pg.locator('#rc-stage').scroll_into_view_if_needed(); pg.wait_for_timeout(400)
    # keep the whole map below the fixed app header, whatever the page length
    pg.evaluate("""()=>{const e=document.querySelector('#rc-stage'); let p=e.parentElement; while(p && !(p.scrollHeight>p.clientHeight+5 && /(auto|scroll)/.test(getComputedStyle(p).overflowY))) p=p.parentElement; const sc=p||document.scrollingElement; sc.scrollTop += e.getBoundingClientRect().top-200;}"""); pg.wait_for_timeout(400)
    pg.evaluate("()=>{window.__cancels=0;if(window.speechSynthesis){const o=speechSynthesis.cancel.bind(speechSynthesis);speechSynthesis.cancel=()=>{window.__cancels++;return o()}}}")
    check('the plane is on the map with a touch area of at least 56 px', pg.evaluate("()=>{const e=document.querySelector('.rc-plane');if(!e)return false;const r=e.getBoundingClientRect();return r.width>=56&&r.height>=56}"))
    check('Play, Previous call and Skip to next call buttons are there, 44 px tall or more', pg.evaluate("()=>['rc-play','rc-prevcall','rc-nextcall'].every(id=>{const e=document.getElementById(id);return e&&e.getBoundingClientRect().height>=44})") and 'Skip to next call' in pg.inner_text('#rc-nextcall'))
    check('Skip to next call is beside Play', pg.evaluate("()=>{const a=document.getElementById('rc-play').getBoundingClientRect(),b=document.getElementById('rc-nextcall').getBoundingClientRect();return Math.abs(a.top-b.top)<4}"))
    def plane_xy():
        return pg.evaluate("()=>{const r=document.querySelector('.rc-plane').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]}")
    def screen_pt(f, dx=0, dy=0):
        return pg.evaluate("([f,dx,dy])=>{const T=RouteChartUI._t,S=T.S,w=S.route.wps,a=w[0],b=w[w.length-1];const ll=[a.lat+(b.lat-a.lat)*f,a.lon+(b.lon-a.lon)*f];const c=S.map.latLngToContainerPoint(ll),r=S.map.getContainer().getBoundingClientRect();return [r.left+c.x+dx,r.top+c.y+dy]}", [f, dx, dy])
    S("(S.map.fitBounds(L.latLngBounds(S.route.wps.map(p=>[p.lat,p.lon])),{animate:false,padding:[40,40]}),0)"); pg.wait_for_timeout(500)
    S("(RouteChartUI._t.simJump(0),0)"); pg.wait_for_timeout(300)
    s0 = S("S.sim.s"); c0 = S("[S.map.getCenter().lat,S.map.getCenter().lng]")
    px, py = plane_xy(); tx, ty = screen_pt(0.55, 38, 0)
    drag(px, py, tx, ty, steps=16)
    s1 = S("S.sim.s"); total = S("S.sim.total")
    check('dragging the plane moves it forwards along the route', s1 > s0 + 5 and s1 < total, (s0, s1, total))
    off = S("(()=>{const p=S.plane.getLatLng();return [p.lat,p.lng]})()")
    snap = pg.evaluate("([lat,lon])=>{const T=RouteChartUI._t;const q=T.planeSnap?1:0;return q}", off)
    on_line = S("(()=>{const s=S.sim.s;const p=S.plane.getLatLng();const w=S.route.wps,a=w[0],b=w[w.length-1];return Math.abs(((p.lat-a.lat)*(b.lon-a.lon)-(p.lng-a.lon)*(b.lat-a.lat))/Math.hypot(b.lat-a.lat,b.lon-a.lon))})()")
    check('the plane snaps to the route line even when the finger is off it', on_line < 0.02, on_line)
    c1 = S("[S.map.getCenter().lat,S.map.getCenter().lng]")
    check('dragging the plane does not pan the map', abs(c0[0] - c1[0]) < 1e-6 and abs(c0[1] - c1[1]) < 1e-6, (c0, c1))
    check('the radio panel moved to the call for that spot', S("S.sim.lastCall") == S("(()=>{const c=RouteChartUI._t.S.calls.filter(()=>true);let cur=null;for(const x of c){if(x.s<=S.sim.s+1e-9)cur=x;else break}return cur?cur.i:-1})()"))
    px, py = plane_xy(); tx, ty = screen_pt(0.2, -30, 6)
    drag(px, py, tx, ty, steps=16)
    s2 = S("S.sim.s")
    check('the plane can be dragged backwards too', s2 < s1 - 5, (s1, s2))
    check('dragging the plane stops any speech', pg.evaluate("()=>window.__cancels") > 0)
    # drag on empty map still pans (starts away from the plane)
    px, py = plane_xy(); cA = S("[S.map.getCenter().lat,S.map.getCenter().lng]")
    sx, sy = (px + 150, py + 120) if px < 200 else (px - 150, py + 120)
    sx = min(max(sx, 40), 350)
    drag(sx, sy, sx - 40, sy + 40, steps=8)
    cB = S("[S.map.getCenter().lat,S.map.getCenter().lng]")
    check('dragging the empty map still pans it, and does not move the plane', (abs(cA[0] - cB[0]) > 1e-4 or abs(cA[1] - cB[1]) > 1e-4) and abs(S("S.sim.s") - s2) < 1e-6, (cA, cB))
    # skip to next call
    S("(RouteChartUI._t.simJump(0),0)"); pg.wait_for_timeout(300)
    n_calls = S("S.calls.filter(c=>!c.warn).length")
    check('there are radio calls to skip through', n_calls >= 3, n_calls)
    seen = []
    for k in range(n_calls + 2):
        if pg.locator('#rc-nextcall').is_disabled(): break
        before = S("S.sim.s"); exp = S("RouteChartUI._t.simNextCall().s")
        pg.click('#rc-nextcall'); pg.wait_for_timeout(250)
        after = S("S.sim.s"); ll = S("(()=>{const p=S.plane.getLatLng();return [p.lat,p.lng]})()")
        seen.append((before, exp, after))
        if abs(after - exp) > 1e-6: break
    check('Skip to next call moves the plane to each next call in order', len(seen) >= 3 and all(abs(a - e) < 1e-6 and a > b for b, e, a in seen), seen[:4])
    check('Skip to next call ends disabled after the last call', pg.locator('#rc-nextcall').is_disabled() and len(seen) <= n_calls)
    pg.click('#rc-prevcall'); pg.wait_for_timeout(250)
    check('Previous call goes back one call', S("S.sim.s") < seen[-1][2] - 0.05 and not pg.locator('#rc-nextcall').is_disabled())
    check('the call panel shows a Next line', 'Next:' in pg.inner_text('#rc-radio'))
    # v63: apron call and take-off call come first, in order, and Skip / Previous reach both
    S("(RouteChartUI._t.simJump(0),0)"); pg.wait_for_timeout(300)
    first = S("S.calls.filter(c=>!c.warn).slice(0,3).map(c=>[c.kind,c.s,c.unit,c.ut])")
    check('v63: first calls are the apron call (Wycombe Radio, air/ground) then the take-off call', first[0][0] == 'departure' and first[1][0] == 'takeoff' and first[0][2] == 'Wycombe Radio' and first[0][3] == 'AG' and first[0][1] == 0 and 0 < first[1][1] < 0.2, first)
    pg.click('#rc-nextcall'); pg.wait_for_timeout(250)
    check('v63: Skip from the start goes to the take-off call, and the panel shows it', abs(S("S.sim.s") - first[1][1]) < 1e-6 and 'ready for departure' in pg.inner_text('#rc-radio'), pg.inner_text('#rc-radio')[:200])
    pg.click('#rc-prevcall'); pg.wait_for_timeout(250)
    check('v63: Previous goes back to the apron call', S("S.sim.s") < 1e-6 and 'radio check' in pg.inner_text('#rc-radio'))
    # v62: the MATZ call fires at the same point at every sim speed, 15 NM before the boundary, and the panel shows the distance
    S("(()=>{const T=RouteChartUI._t;const w=['EGTB','EGHP','EGKA'].map((q,i)=>Object.assign({},T.searchAirfields(q)[0],{stop:i===1}));T.S.route.wps=w;T.S.route.legAlts=[];T.clearRoute();T.undo();return 0})()")
    pg.wait_for_timeout(600)
    m = S("(()=>{const c=S.calls.find(c=>c.engType==='matz'&&c.phase==='call');return c?[c.s,c.bnd,c.i]:null})()")
    check('v62: the route has a MATZ call 15 NM before the MATZ boundary', bool(m) and abs((m[1] - m[0]) - 15) < 0.05, m)
    if m:
        hits = {}
        for sp in (30, 60, 180):
            S("(RouteChartUI._t.simJump(%f),S.sim.speak=false,S.sim.speed=%d,0)" % (m[0] - 0.8, sp))
            S("(()=>{window.__hit=null;const idx=%d;RouteChartUI._t.simPlay();(function f(){if(S.sim.lastCall===idx&&window.__hit==null)window.__hit=S.sim.s;if(window.__hit==null&&S.sim.playing)requestAnimationFrame(f)})();return 0})()" % m[2])
            try:
                pg.wait_for_function("()=>window.__hit!=null", timeout=20000)
            except Exception:
                pass
            hits[sp] = S("window.__hit"); S("(RouteChartUI._t.simPause(),0)")
        check('v62: the MATZ call fires at its point at x30, x60 and x180', all(h is not None and m[0] - 1e-6 <= h < m[0] + 0.1 for h in hits.values()), (m[0], hits))
        S("(RouteChartUI._t.simJump(%f),0)" % (m[0] + 0.01)); pg.wait_for_timeout(200)
        bt = pg.inner_text('#rc-simbnd') if pg.locator('#rc-simbnd').count() else ''
        check('v62: the sim shows the distance to the MATZ boundary and the rule', 'MATZ boundary' in bt and 'NM ahead' in bt and '15.0 NM before it' in bt and 'ENR 2.2' in bt, bt)
    # v64: recorded voices: male pilot, female controller, stitched from clips that load and decode; Web Speech only as a fallback
    S("(()=>{const T=RouteChartUI._t;const w=['EGTB','EGHP','EGKA'].map((q,i)=>Object.assign({},T.searchAirfields(q)[0],{stop:i===1}));T.S.route.wps=w;T.S.route.legAlts=[];T.clearRoute();T.undo();return 0})()")
    pg.wait_for_timeout(600)
    vr = pg.evaluate("""async()=>{const RV=window.RadioVoice, S=RouteChartUI._t.S; await RV.load(); const m=RV.manifest;
      const lines=S.calls.filter(c=>!c.warn).flatMap(c=>(c.x||[]).map(e=>[e[0]==='atc'?'c':'p',e[1]]));
      const miss=lines.filter(([r,t])=>!RV.plan(t,r,'G-XXXX')).length;
      const pl=RV.plan(lines[0][1],'p','G-XXXX'); const url='audio/radio/'+m.dir+'/p/'+RV.fnv(pl[0].k)+'.m4a';
      const res=await fetch(url); const ab=await res.arrayBuffer(); const ctx=new (window.AudioContext||window.webkitAudioContext)();
      let dur=0; try{ const b=await ctx.decodeAudioData(ab); dur=b.duration; }catch(e){ dur=-1; }
      return {pv:m.voices.p.id, cv:m.voices.c.id, lines:lines.length, miss, status:res.status, dur};}""")
    check('v64: voices are a British male pilot (bm_george) and a British female controller (bf_emma)', vr['pv'] == 'bm_george' and vr['cv'] == 'bf_emma', vr)
    check('v64: every exchange on the route is made from recorded clips', vr['lines'] > 20 and vr['miss'] == 0, vr)
    check('v64: a clip loads (HTTP 200) and decodes as audio', vr['status'] == 200 and vr['dur'] > 0.2, vr)
    sp = pg.evaluate("""()=>new Promise(res=>{const RV=window.RadioVoice; RV.unlock(); const seen=[]; const t0=Date.now();
      RV.speak([{text:'G-XXXX, ready for departure.',role:'p'},{text:'G-XXXX, roger. No reported traffic.',role:'c'}],{cs:'G-XXXX',onLine:i=>seen.push(i),onEnd:()=>res({seen,ms:Date.now()-t0})});
      setTimeout(()=>res({seen,ms:-1}),20000);})""")
    check('v64: an exchange plays line by line, pilot then controller, and ends', sp['seen'] == [0, 1] and sp['ms'] > 1500, sp)
    S("(RouteChartUI._t.simJump(0),0)"); pg.wait_for_timeout(300)
    pg.evaluate("()=>{document.querySelector('[data-rc-tab=\"script\"]').click()}"); pg.wait_for_timeout(800)
    lab = pg.evaluate("()=>[document.querySelectorAll('[data-rc-say]').length, [...document.querySelectorAll('.rc-scr-l span')].slice(0,4).map(e=>e.textContent)]")
    check('v64: the script labels Pilot and the controller, with a Listen button per exchange', lab[0] > 10 and lab[1][0] == 'Pilot (you)' and any('Radio operator' in x or 'Controller' in x for x in lab[1]), lab)
    pg.evaluate("()=>{document.querySelector('[data-rc-tab=\"sim\"]').click()}"); pg.wait_for_timeout(500)
    vs = pg.evaluate("()=>{const d=document.getElementById('rc-voiceset'); d.open=true; return [!!document.getElementById('rc-radiofx'), !!document.getElementById('rc-vp'), !!document.getElementById('rc-vc'), document.getElementById('rc-voiceset-b').textContent.includes('Read & Speak')]}")
    check('v64: Voices settings: radio effect, device voice choice for each party, iPhone Enhanced voice note', all(vs), vs)
    pg.click('[data-rc-tab="caa"]'); pg.wait_for_timeout(500)
    check('no page errors', not errs, errs)
    b.close()
print(f'\n{passed} passed, {failed} failed')
sys.exit(1 if failed else 0)
