"""v70 end-to-end: the circuit join chooser in the Radio sim (390x844 phone and 1280x800 desktop).
Run against a local static server of the repo:  python3 tests/e2e/circuit-joins.py http://127.0.0.1:8767/index.html"""
import json, sys
from playwright.sync_api import sync_playwright
BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8767/index.html'
ROUTE = {"wps": [], "alt": 2000, "legAlts": [], "tas": 80, "wind": {"dir": 230, "kt": 15, "ref": "T"}}
passed, failed = 0, 0
def check(name, cond, info=''):
    global passed, failed
    if cond: passed += 1; print('ok  ', name)
    else: failed += 1; print('FAIL', name, info)
for (W, H, mob) in ((390, 844, True), (1280, 800, False)):
  with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': W, 'height': H}, device_scale_factor=1, is_mobile=mob, has_touch=mob, service_workers='block', timezone_id='Europe/London')
    ctx.add_init_script("localStorage.setItem('nppl_ios_install_hint_dismissed','1');localStorage.setItem('nppl_uk_chart_route_v1'," + json.dumps(json.dumps(ROUTE)) + ")")
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE); pg.wait_for_timeout(1500)
    def clickif(sel):
        el = pg.query_selector(sel)
        if el and el.is_visible(): el.click(); pg.wait_for_timeout(400)
    if pg.query_selector('#gate-ack'): pg.check('#gate-ack'); pg.click('#gate-enter'); pg.wait_for_timeout(500)
    clickif('[data-lang="en"]'); clickif('#lang-continue'); clickif('[data-ac-variant]'); clickif('#ac-continue')
    pg.evaluate("document.querySelectorAll('#pwa-install-hint,#splash').forEach(e=>e.remove())")
    pg.click('[data-go="uk-chart"]')
    pg.wait_for_function("()=>window.RouteChartUI && RouteChartUI._t.S && RouteChartUI._t.S.data", timeout=40000); pg.wait_for_timeout(1200)
    T = "RouteChartUI._t"
    def route(wps):
        pg.evaluate("(w)=>{const T=RouteChartUI._t;T.clearRoute();localStorage.removeItem('nppl-rc-circjoin');T.S.join=undefined;w.forEach(p=>T.S.route.wps.push(p));T.changed();T.setTab('caa');T.setTab('sim');}", wps)
        pg.wait_for_timeout(1500)
    BOOKER = {"lat": 51.6117, "lon": -0.8083, "name": "Wycombe Air Park (Booker)", "short": "Wycombe", "icao": "EGTB"}
    BIGGIN = {"lat": 51.3308, "lon": 0.0325, "name": "London Biggin Hill", "short": "Biggin Hill", "icao": "EGKB"}
    SPENCE = {"lat": 51.8391, "lon": -2.59124, "name": "Spence", "short": "Spence"}
    tag = '%dx%d' % (W, H)
    route([BOOKER, BIGGIN])
    row = pg.evaluate("()=>{const e=document.getElementById('rc-joinrow');return {h:e.hidden||getComputedStyle(e).display==='none',t:e.innerText}}")
    check(tag + ': Biggin Hill arrival: chooser shows both AIP directions, off by default', not row['h'] and 'Runway 03' in row['t'] and 'Runway 21' in row['t'] and 'Overhead' in row['t'] and 'Straight-in' in row['t'] and pg.evaluate("()=>!RouteChartUI._t.S.tail"), row)
    base = pg.evaluate("()=>RouteChartUI._t.S.sim.total")
    pg.select_option('#rc-joinrwy', '21'); pg.click('[data-rc-join="overhead"]'); pg.wait_for_timeout(900)
    st = pg.evaluate("()=>{const S=RouteChartUI._t.S;const a=S.analysis.total;return {tail:S.tail&&S.tail.type, total:S.sim.total, an:a, kinds:S.calls.filter(c=>c.s>a-8).map(c=>c.kind), ss:S.calls.map(c=>c.s), stored:JSON.parse(localStorage.getItem('nppl-rc-circjoin')||'null'), paths:document.querySelectorAll('.rc-jointail').length, row:document.getElementById('rc-joinrow').innerText}}")
    check(tag + ': overhead join on runway 21: tail built, sim longer than the route, choice remembered', st['tail'] == 'overhead' and st['total'] > st['an'] + 1 and st['stored'] and st['stored']['des'] == '21' and st['paths'] == 1, st)
    check(tag + ': calls in order: join, overhead, downwind (circuit), final, landed', st['kinds'][-5:] == ['join', 'overhead', 'circuit', 'final', 'landed'] and st['ss'] == sorted(st['ss']), st['kinds'])
    check(tag + ': chooser shows the AIP circuit height and the illustrative note', '1,000 ft QFE' in st['row'] and 'Illustrative circuit shape; follow the published procedure' in st['row'], st['row'])
    toasts = []
    for k in ('overhead', 'circuit', 'final'):
        pg.evaluate("(k)=>{const T=RouteChartUI._t,S=T.S;const c=S.calls.filter(x=>x.kind===k).pop();T.simJump(c.s,{});}", k); pg.wait_for_timeout(400)
        toasts.append(pg.evaluate("()=>document.getElementById('rc-toast').innerText"))
    check(tag + ': overhead call: "overhead" and "descend dead side"', 'overhead' in toasts[0] and 'descend dead side' in toasts[0], toasts[0])
    check(tag + ': downwind and final calls on the circuit, runway 21 cleared to land', 'downwind' in toasts[1] and 'runway [21], cleared to land' in toasts[2], toasts)
    pg.evaluate("()=>{const T=RouteChartUI._t,S=T.S;S.sim.speak=false;T.simSeek(S.tail.s0-0.05);S.sim.speed=180;T.simPlay();}")
    pg.wait_for_function("()=>!RouteChartUI._t.S.sim.playing", timeout=60000)
    end = pg.evaluate("()=>{const S=RouteChartUI._t.S,p=S.plane.getLatLng(),t=S.tail.pts[S.tail.pts.length-1];return {s:S.sim.s,total:S.sim.total,d:Math.hypot(p.lat-t[0],p.lng-t[1])*111000,stat:document.getElementById('rc-simstat').textContent}}")
    check(tag + ': playing the circuit: the plane flies it to the end of the landing roll', abs(end['s'] - end['total']) < 1e-6 and end['d'] < 30 and 'landing roll' in end['stat'], end)
    pg.click('[data-rc-join="straight"]'); pg.wait_for_timeout(800)
    k2 = pg.evaluate("()=>{const S=RouteChartUI._t.S;const a=S.analysis.total;return S.calls.filter(c=>c.s>a-8).map(c=>c.kind)}")
    check(tag + ': straight-in: no downwind call', k2[-3:] == ['join', 'final', 'landed'] and 'circuit' not in k2[-3:], k2)
    pg.click('[data-rc-join=""]'); pg.wait_for_timeout(800)
    off = pg.evaluate("()=>{const S=RouteChartUI._t.S;return {t:!!S.tail,tot:S.sim.total,p:document.querySelectorAll('.rc-jointail').length}}")
    check(tag + ': Off: back to the plain route, nothing drawn', not off['t'] and abs(off['tot'] - base) < 1e-6 and off['p'] == 0, off)
    route([BIGGIN, BOOKER])
    t = pg.evaluate("()=>document.getElementById('rc-joinrow').innerText")
    check(tag + ': Wycombe (variable): no join offered, "Variable: as notified by the airfield"', 'Variable: as notified by the airfield' in t and 'Overhead' not in t, t)
    route([BOOKER, SPENCE])
    t = pg.evaluate("()=>document.getElementById('rc-joinrow').innerText")
    check(tag + ': OpenStreetMap strip: "Circuit: Check with airfield", no join offered', 'Circuit: Check with airfield' in t and 'Overhead' not in t, t)
    o = pg.evaluate("""()=>{const r=document.getElementById('rc-joinrow').getBoundingClientRect();return r.width<=window.innerWidth+1&&r.left>=0}""")
    check(tag + ': chooser fits the screen width', o)
    check(tag + ': no page errors', not errs, errs)
    b.close()
print(f'\n{passed} passed, {failed} failed')
sys.exit(1 if failed else 0)
