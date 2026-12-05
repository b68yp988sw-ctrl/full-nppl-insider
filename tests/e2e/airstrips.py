"""v66 end-to-end: OpenStreetMap-only strips on the route chart at a 390x844 phone viewport.
Run against a local static server of the repo:  python3 tests/e2e/airstrips.py http://127.0.0.1:8817/index.html"""
import json, sys
from playwright.sync_api import sync_playwright
BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8817/index.html'
ROUTE = {"wps": [], "alt": 2000, "legAlts": [], "tas": 80, "wind": {"dir": 230, "kt": 15, "ref": "T"}}
passed, failed = 0, 0
def check(name, cond, info=''):
    global passed, failed
    if cond: passed += 1; print('ok  ', name)
    else: failed += 1; print('FAIL', name, info)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, service_workers='block', timezone_id='Europe/London')
    ctx.add_init_script("localStorage.setItem('nppl_ios_install_hint_dismissed','1');localStorage.setItem('nppl_uk_chart_route_v1'," + json.dumps(json.dumps(ROUTE)) + ")")
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE); pg.wait_for_timeout(1500)
    def clickif(sel):
        el = pg.query_selector(sel)
        if el and el.is_visible(): el.click(); pg.wait_for_timeout(400)
    if pg.query_selector('#gate-ack'): pg.check('#gate-ack'); pg.click('#gate-enter'); pg.wait_for_timeout(500)
    clickif('[data-lang="en"]'); clickif('#lang-continue'); clickif('[data-ac-variant]'); clickif('#ac-continue')
    pg.evaluate("document.querySelectorAll('#pwa-install-hint,#splash').forEach(e=>e.remove())")
    pg.click('[data-go="uk-chart"]')
    pg.wait_for_function("()=>window.RouteChartUI && RouteChartUI._t.S && RouteChartUI._t.S.data", timeout=40000)
    pg.wait_for_timeout(1200)
    n = pg.evaluate("()=>({all: UK_CHART.apt.length, osm: UK_CHART.apt.filter(a=>a[8]&&a[8].s==='osm').length, x: UK_AIRSTRIPS.apt.length})")
    check('strips merged once into the chart list', n['osm'] == n['x'] and n['all'] > 900, n)
    def view(tab, lat, lon, z):
        pg.evaluate("([t,a,o,z])=>{const T=RouteChartUI._t;if(!T.S.expanded)T.setExpanded(true);if(T.S.tab!==t)T.setTab(t);T.S.map.setView([a,o],z,{animate:false});return 1}", [tab, lat, lon, z])
        pg.wait_for_timeout(1500)
    dashed = "()=>[...document.querySelectorAll('.rc-pt svg circle[stroke-dasharray=\"2.2 1.6\"]')].length"
    view('caa', 52.3, -2.7, 8.5)
    check('wide view (zoom 8.5): no OpenStreetMap-only strips, so the chart stays clear', pg.evaluate(dashed) == 0)
    view('caa', 52.3, -2.7, 9.2)
    check('zoom 9: dashed strip symbols over Wales and the Midlands', pg.evaluate(dashed) >= 10, pg.evaluate(dashed))
    view('caa', 51.80, -2.95, 10.5)
    labs = pg.evaluate("()=>document.body.innerText")
    check('zoom 10.5: Abergavenny Airstrip is labelled', 'ABERGAVENNY AIRSTRIP' in labs)
    view('caa', 51.7945, -2.9938, 13.5)
    t = pg.evaluate("()=>document.body.innerText")
    check('zoomed in: not official / PPR likely / Check with airfield', 'OpenStreetMap, not official' in t and 'PPR likely: Check with airfield' in t)
    for tab in ('caa', 'sat', 'simple'):
        view(tab, 52.3, -2.7, 9.6)
        pg.evaluate("()=>document.getElementById('rc-map').scrollIntoView({block:'center'})")
        o = pg.evaluate("()=>{const a=document.querySelector('#rc-map .leaflet-control-attribution').getBoundingClientRect(), m=document.getElementById('rc-moderow').getBoundingClientRect(); return !(m.top < a.bottom && m.bottom > a.top && m.left < a.right && m.right > a.left)}")
        check('v68: the Tap adds point / Undo row is clear of the map credits (%s)' % tab, o)
        k = pg.evaluate("()=>{const k=document.getElementById('rc-key');k.hidden=false;const t=k.innerText;k.hidden=true;return t}")
        check('Key (%s) explains the dashed ring and the label' % tab, 'Dashed ring, S:' in k and 'PPR (prior permission required) likely' in k)
    pg.evaluate("()=>RouteChartUI._t.setExpanded(false)"); pg.wait_for_timeout(600)
    inp = pg.locator('#rc-q-dep'); inp.scroll_into_view_if_needed(); inp.click(); inp.fill('Aberga'); pg.wait_for_timeout(800)
    hit = pg.locator('text=Abergavenny Airstrip').first
    check('search finds Abergavenny Airstrip, marked OpenStreetMap', hit.count() > 0 and 'OpenStreetMap' in pg.evaluate("()=>document.body.innerText"))
    hit.click(); pg.wait_for_timeout(1000)
    w = pg.evaluate("()=>RouteChartUI._t.S.route.wps.map(p=>[p.name,p.src])")
    check('picked as the departure', w and w[0] == ['Abergavenny Airstrip', 'OpenStreetMap'], w)
    check('no page errors', not errs, errs)
    b.close()
print(f'\n{passed} passed, {failed} failed')
sys.exit(1 if failed else 0)
