"""v69 end-to-end: the Circuits button on the UK route chart (390x844 phone and 1280x800 desktop).
Run against a local static server of the repo:  python3 tests/e2e/circuits.py http://127.0.0.1:8767/index.html"""
import json, sys
from playwright.sync_api import sync_playwright
BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8767/index.html'
ROUTE = {"wps": [], "alt": 2000, "legAlts": [], "tas": 80, "wind": {"dir": 230, "kt": 15, "ref": "T"}}
passed, failed = 0, 0
def check(name, cond, info=''):
    global passed, failed
    if cond: passed += 1; print('ok  ', name)
    else: failed += 1; print('FAIL', name, info)
BTN = "()=>{const b=document.getElementById('rc-circbtn');return {hidden:b.hidden||getComputedStyle(b).display==='none', on:b.getAttribute('aria-pressed')==='true'}}"
PATHS = "()=>document.querySelectorAll('.leaflet-rc-circ-pane path').length"
OVL = """()=>{const ids=['rc-keybtn','rc-moderow','rc-fscluster','rc-expand','rc-fsbar'];const b=document.getElementById('rc-circbtn').getBoundingClientRect();
 const z=document.querySelector('.rc-stage .leaflet-control-zoom');const els=ids.map(i=>document.getElementById(i)).concat([z]).filter(e=>e&&e.getBoundingClientRect().width&&getComputedStyle(e).display!=='none'&&!e.hidden);
 const m=document.getElementById('rc-map').getBoundingClientRect();
 return {hit:els.filter(e=>{const r=e.getBoundingClientRect();return b.left<r.right&&b.right>r.left&&b.top<r.bottom&&b.bottom>r.top}).map(e=>e.id||e.className), inMap:b.left>=m.left&&b.right<=m.right&&b.top>=m.top&&b.bottom<=m.bottom}}"""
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
    def view(tab, lat, lon, z, full=True):
        pg.evaluate("([t,a,o,z,f])=>{const T=RouteChartUI._t;if(!!T.S.expanded!==f)T.setExpanded(f);if(T.S.tab!==t)T.setTab(t);T.S.map.setView([a,o],z,{animate:false});return 1}", [tab, lat, lon, z, full])
        pg.wait_for_timeout(1300)
        if not full: pg.evaluate("()=>document.getElementById('rc-map').scrollIntoView({block:'center'})"); pg.wait_for_timeout(300)
    tag = '%dx%d' % (W, H)
    view('caa', 51.61, -0.81, 10)
    check(tag + ': zoomed out: no Circuits button', pg.evaluate(BTN)['hidden'])
    view('caa', 51.611, -0.808, 13.5)
    s = pg.evaluate(BTN)
    check(tag + ': zoomed in on Wycombe Air Park: Circuits button shows, off', not s['hidden'] and not s['on'] and pg.evaluate(PATHS) == 0, s)
    o = pg.evaluate(OVL)
    check(tag + ': full screen: the button is on the map and clear of Key, Close, chart tabs, altitude, Tap adds point / Clear / Undo and zoom', not o['hit'] and o['inMap'], o)
    pg.click('#rc-circbtn'); pg.wait_for_timeout(900)
    s = pg.evaluate(BTN); n = pg.evaluate(PATHS); t = pg.evaluate("()=>document.getElementById('rc-map').innerText")
    check(tag + ': tap: circuits on, dashed both sides (variable), labelled', s['on'] and n >= 4 and 'Variable: as notified by the airfield' in t and '1,000 ft QFE' in t and 'Illustrative circuit shape: follow the published procedure' in t, (s, n))
    dashed = pg.evaluate("()=>[...document.querySelectorAll('.leaflet-rc-circ-pane path')].filter(p=>p.getAttribute('stroke-dasharray')).length")
    check(tag + ': variable circuit drawn dashed', dashed >= 4, dashed)
    pg.click('#rc-circbtn'); pg.wait_for_timeout(900)
    check(tag + ': tap again: circuits gone', not pg.evaluate(BTN)['on'] and pg.evaluate(PATHS) == 0)
    pg.click('#rc-circbtn'); pg.wait_for_timeout(600)
    view('caa', 51.61, -0.81, 11)
    check(tag + ': zoom out: the button disappears and nothing is drawn', pg.evaluate(BTN)['hidden'] and pg.evaluate(PATHS) == 0)
    view('caa', 51.3133, 0.0325, 13.5)  # Biggin Hill: fixed 03 LH / 21 RH
    t = pg.evaluate("()=>document.getElementById('rc-map').innerText")
    check(tag + ': zoom back in: still on (remembered); Biggin Hill solid RWY 03 LH · 21 RH', pg.evaluate(BTN)['on'] and 'RWY 03 LH · 21 RH' in t and pg.evaluate(PATHS) >= 2, t[:300])
    view('sat', 51.8391, -2.59124, 14)
    check(tag + ': OpenStreetMap strip (Spence): "Circuit: Check with airfield", nothing drawn', 'Circuit: Check with airfield' in pg.evaluate("()=>document.getElementById('rc-map').innerText") and pg.evaluate(PATHS) == 0)
    for tb in ('sat', 'simple', 'sim'):
        view(tb, 51.611, -0.808, 13.5)
        check(tag + ': %s view: button and circuits' % tb, not pg.evaluate(BTN)['hidden'] and pg.evaluate(PATHS) >= 4)
    view('caa', 51.611, -0.808, 13.5, False)
    o = pg.evaluate(OVL)
    check(tag + ': inline map: the button is on the map and clear of the other controls', not o['hit'] and o['inMap'], o)
    k = pg.evaluate("()=>{const k=document.getElementById('rc-key');k.hidden=false;const t=k.innerText;k.hidden=true;return t}")
    check(tag + ': Key explains circuits, variable and Check with airfield', 'Illustrative circuit shape' in k and 'Variable: as notified by the airfield' in k and 'Circuit: Check with airfield' in k)
    check(tag + ': no page errors', not errs, errs)
    b.close()
print(f'\n{passed} passed, {failed} failed')
sys.exit(1 if failed else 0)
