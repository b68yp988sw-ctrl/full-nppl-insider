/* Radio sim voices: natural pre-recorded neural speech, a male pilot and a female controller.
   Clips were recorded offline with the open-source Kokoro-82M model (Apache-2.0): pilot "bm_george" (British male),
   controller "bf_emma" (British female). Each radio line is cut into short phrases (RadioVoiceText.phrases) and
   played back to back with Web Audio. Any line that cannot be built from the clips is read by the device's own voice
   (Web Speech): a British male voice for the pilot and a British female voice for the controller where the device
   has them. A light radio effect (band-pass and a short squelch tail) can be switched off. */
(function () {
  'use strict';
  var T = window.RadioVoiceText;
  var BASE = 'audio/radio/';
  var man = null, manP = null, sets = {}, ctx = null, cache = new Map(), token = 0, playing = [], timers = [];
  var FX_KEY = 'nppl_radio_fx', VP_KEY = 'nppl_voice_pilot', VC_KEY = 'nppl_voice_ctl';
  function fnv(s) {
    var h = 0x811c9dc5, b = new TextEncoder().encode(s);
    for (var i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 0x01000193) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  function load() {
    if (!manP) manP = fetch(BASE + 'manifest.json').then(function (r) { return r.ok ? r.json() : null; }).then(function (m) {
      man = m; if (m) { sets.p = new Set(m.p); sets.c = new Set(m.c); } return m;
    }).catch(function () { manP = null; return null; });
    return manP;
  }
  function fxOn() { try { return localStorage.getItem(FX_KEY) !== '0'; } catch (_) { return true; } }
  function setFx(on) { try { localStorage.setItem(FX_KEY, on ? '1' : '0'); } catch (_) {} }
  /* the clips that make up one line, or null when a word has no clip */
  function plan(text, role, cs) {
    var set = sets[role]; if (!set || !T) return null;
    var ph = T.phrases(text, cs), out = [];
    for (var n = 0; n < ph.length; n++) {
      var p = ph[n];
      if (set.has(p)) { out.push({ k: p, gap: 0.17 }); continue; }
      var w = p.split(' '), i = 0, seg = [];
      while (i < w.length) {
        var hit = null, j = Math.min(w.length, i + 16);
        for (; j > i; j--) { var k = w.slice(i, j).join(' '); if (set.has(k)) { hit = k; break; } }
        if (!hit) return null;
        seg.push({ k: hit, gap: 0.05 }); i = j;
      }
      seg[seg.length - 1].gap = 0.17;
      out = out.concat(seg);
    }
    return out.length ? out : null;
  }
  function ac() {
    if (!ctx) { var C = window.AudioContext || window.webkitAudioContext; if (!C) return null; try { ctx = new C(); } catch (_) { return null; } }
    return ctx;
  }
  /* call inside a tap: iOS only starts audio from a user gesture; "playback" keeps it audible with the silent switch on */
  function unlock() {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) {}
    var c = ac();
    if (c) {
      try { if (c.state !== 'running') c.resume(); var b = c.createBuffer(1, 1, 22050), s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0); } catch (_) {}
    }
    try { if (window.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined' && !window.speechSynthesis.speaking) { var u = new SpeechSynthesisUtterance(' '); u.volume = 0; window.speechSynthesis.speak(u); } } catch (_) {}
    load();
  }
  function buf(role, k) {
    var id = role + '/' + fnv(k);
    if (cache.has(id)) return cache.get(id);
    var p = fetch(BASE + man.dir + '/' + id + '.m4a').then(function (r) { if (!r.ok) throw new Error('clip ' + r.status); return r.arrayBuffer(); })
      .then(function (a) { return new Promise(function (res, rej) { ac().decodeAudioData(a, res, rej); }); });
    p.catch(function () { cache.delete(id); });
    cache.set(id, p);
    if (cache.size > 800) cache.delete(cache.keys().next().value);
    return p;
  }
  function chain(role, fx) {
    var c = ac(), g = c.createGain(); g.gain.value = role === 'c' ? 0.95 : 1; g.connect(c.destination);
    if (!fx) return g;
    var hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 280;
    var lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3900;
    var pk = c.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 1800; pk.Q.value = 0.8; pk.gain.value = 3;
    var comp = c.createDynamicsCompressor(); comp.threshold.value = -22; comp.ratio.value = 3; comp.attack.value = 0.005; comp.release.value = 0.12;
    hp.connect(pk); pk.connect(lp); lp.connect(comp); comp.connect(g);
    return hp;
  }
  /* a short, quiet burst of band-limited noise when the transmission ends: the "squelch tail" you hear on VHF */
  function squelch(t, dest) {
    var c = ac(), n = Math.floor(c.sampleRate * 0.09), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * 0.05 * (1 - i / n);
    var s = c.createBufferSource(); s.buffer = b; s.connect(dest); s.start(t); playing.push(s);
  }
  function wait(sec, tk) { return new Promise(function (res) { var id = setTimeout(function () { if (tk === token) res(); }, sec * 1000); timers.push(id); }); }
  function playStitched(pl, role, tk, fx) {
    return Promise.all(pl.map(function (x) { return buf(role, x.k); })).then(function (bufs) {
      if (tk !== token) return;
      var c = ac(); if (c.state !== 'running') { try { c.resume(); } catch (_) {} }
      var dest = chain(role, fx), t = c.currentTime + 0.04;
      bufs.forEach(function (b, i) { var s = c.createBufferSource(); s.buffer = b; s.connect(dest); s.start(t); playing.push(s); t += b.duration + (i < bufs.length - 1 ? pl[i].gap : 0); });
      if (fx) squelch(t, dest);
      return wait(t - c.currentTime + (fx ? 0.1 : 0.02), tk);
    });
  }
  /* ---- Web Speech fallback: a British male voice for the pilot, a British female voice for the controller ---- */
  var MALE = /Daniel|Arthur|Oliver|George|Malcolm|Rishi|Ryan|Thomas|Harry|Jamie|Fred|Alex|Aaron|Gordon|Lee|Reed|Rocko|Male/i;
  var FEMALE = /Serena|Kate|Martha|Stephanie|Libby|Sonia|Emma|Hazel|Susan|Fiona|Moira|Tessa|Karen|Samantha|Victoria|Kathy|Allison|Ava|Zoe|Female/i;
  function voices() { try { return (window.speechSynthesis && window.speechSynthesis.getVoices()) || []; } catch (_) { return []; } }
  function pickVoice(role) {
    var vs = voices(), pref = null;
    try { pref = localStorage.getItem(role === 'p' ? VP_KEY : VC_KEY); } catch (_) {}
    if (pref) { var v0 = vs.find(function (v) { return v.name === pref; }); if (v0) return v0; }
    var re = role === 'p' ? MALE : FEMALE, other = role === 'p' ? FEMALE : MALE;
    var q = function (v) { return (/(Enhanced|Premium|Neural|Natural)/i.test(v.name) ? 2 : 0) + (v.localService ? 0.5 : 0); };
    var pick = function (l) { return l.filter(function (v) { return re.test(v.name) && !other.test(v.name.replace(re, '')); }).sort(function (a, b) { return q(b) - q(a); })[0]; };
    var gb = vs.filter(function (v) { return /^en[-_]GB/i.test(v.lang); }), en = vs.filter(function (v) { return /^en/i.test(v.lang); });
    return pick(gb) || pick(en) || gb[0] || en[0] || null;
  }
  function webSpeech(text, role, tk) {
    return new Promise(function (res) {
      var sp = window.speechSynthesis;
      if (!sp || typeof SpeechSynthesisUtterance === 'undefined') { res(); return; }
      var u = new SpeechSynthesisUtterance(T ? T.spoken(text) : text), v = pickVoice(role), vo = pickVoice(role === 'p' ? 'c' : 'p');
      u.lang = (v && v.lang) || 'en-GB'; if (v) u.voice = v;
      u.rate = role === 'c' ? 1.04 : 1.0;
      u.pitch = v && vo && v.name === vo.name ? (role === 'c' ? 1.25 : 0.9) : 1; /* same voice for both: still tell them apart */
      var done = false, fin = function () { if (!done) { done = true; if (tk === token) res(); } };
      u.onend = fin; u.onerror = fin;
      timers.push(setTimeout(fin, 30000));
      sp.speak(u);
    });
  }
  function cancel() {
    token++;
    playing.forEach(function (s) { try { s.stop(); } catch (_) {} }); playing = [];
    timers.forEach(clearTimeout); timers = [];
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (_) {}
  }
  /* items: [{ text, role: 'p' (pilot) | 'c' (controller), fx }]; o.onLine(i), o.onEnd(), o.cs = call sign */
  function speak(items, o) {
    o = o || {};
    cancel();
    var tk = token;
    return load().then(function () {
      var plans = items.map(function (it) { return man && ac() ? plan(it.text, it.role, o.cs) : null; });
      plans.forEach(function (pl, i) { if (pl) pl.forEach(function (x) { buf(items[i].role, x.k).catch(function () {}); }); });
      var i = 0;
      function next() {
        if (tk !== token) return;
        if (i >= items.length) { if (o.onEnd) o.onEnd(); return; }
        var it = items[i], pl = plans[i];
        if (o.onLine) o.onLine(i);
        var p = pl ? playStitched(pl, it.role, tk, it.fx !== false && fxOn()).then(function () { return true; }, function () { return false; }) : Promise.resolve(false);
        p.then(function (ok) { return ok ? null : webSpeech(it.text, it.role, tk); }).then(function () {
          if (tk !== token) return;
          i++;
          if (i < items.length) wait(items[i].role !== it.role ? 0.45 : 0.25, tk).then(next); else next();
        });
      }
      next();
    });
  }
  /* how a line would be spoken: 'clips' (recorded voices) or 'device' (Web Speech); used by tests and the settings */
  function mode(text, role, cs) { return plan(text, role, cs) ? 'clips' : 'device'; }
  window.RadioVoice = { speak: speak, cancel: cancel, unlock: unlock, load: load, plan: plan, mode: mode, fnv: fnv, fxOn: fxOn, setFx: setFx, pickVoice: pickVoice, voices: voices, VP_KEY: VP_KEY, VC_KEY: VC_KEY,
    get manifest() { return man; }, isBusy: function () { return playing.length > 0; } };
})();
