/* Abbreviations / mnemonics A–Z glossary UI */
const GlossaryUI = (() => {
  const DISCLAIMER =
    'Study aid only — confirm meanings with your instructor, current AIP, and CAP 413. Not official CAA material.';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }

  function data() {
    return (typeof NPPL_GLOSSARY !== 'undefined' && Array.isArray(NPPL_GLOSSARY))
      ? NPPL_GLOSSARY
      : [];
  }

  function letterOf(term) {
    const ch = String(term || '').trim().charAt(0).toUpperCase();
    return /[A-Z]/.test(ch) ? ch : '#';
  }

  function filtered(q, cat) {
    const needle = (q || '').trim().toLowerCase();
    return data().filter(e => {
      if (cat && cat !== 'all') {
        if (cat === 'abbr' && e.category === 'mnemonic') return false;
        if (cat === 'mnemonic' && e.category !== 'mnemonic') return false;
      }
      if (!needle) return true;
      return (
        e.term.toLowerCase().includes(needle) ||
        e.meaning.toLowerCase().includes(needle)
      );
    });
  }


  /* v98: mnemonics shown as cards with each letter expanded (Mnemonics filter) */
  const MNEMONICS = [
    { term: 'CHIFFTAPWE', use: 'Pre-departure checks (C42 checklist)', letters: [
      ['C','Controls — full and free, moving the right way'],['H','Hatches — doors latched, harnesses secure, headset volume set'],
      ['I','Instruments — all reading normally, temperatures and pressures in the green, altimeter set'],['F','Fuel — enough for the flight plus reserves, fuel tap and pump on'],
      ['F','Flaps — set for take-off'],['T','Trim — working and set for take-off'],['A','All clear — look around the aircraft'],
      ['P','Power check — engine run-up as the checklist says'],['W','Wind — strength and direction'],['E','Eventualities — plan for a rejected take-off and engine failure after take-off'] ] },
    { term: 'FREDA', use: 'En-route checks', letters: [
      ['F','Fuel — how much is left and how long it will last'],['R','Radio — correct frequency, transponder on ALT'],
      ['E','Engine — temperatures and pressures normal'],['D','Direction — confirm your position and that the DI agrees with the compass'],['A','Altimeter — set correctly'] ] },
    { term: 'HASELL', use: 'Before stalling, spinning or aerobatics', letters: [
      ['H','Height — enough to recover safely'],['A','Airframe — configuration, flaps and undercarriage as required'],
      ['S','Security — harnesses tight, hatches shut, loose articles stowed'],['E','Engine — temperatures and pressures normal, fuel sufficient'],
      ['L','Location — clear of towns, airfields and controlled airspace'],['L','Lookout — a good look all round, including above and below'] ] },
    { term: 'IMSAFE', use: 'Am I fit to fly?', letters: [
      ['I','Illness — any illness, cold or blocked ears?'],['M','Medication — anything that could make you drowsy or slow you down?'],
      ['S','Stress — worried or distracted by something?'],['A','Alcohol — any alcohol or drugs in your system?'],
      ['F','Fatigue — tired or short of sleep?'],['E','Eating — have you eaten and drunk enough?'] ],
      note: 'Some schools use E for Emotion instead.' },
    { term: 'PAVE', use: 'Pre-flight risk check', letters: [
      ['P','Pilot — are you fit, current and in practice?'],['A','Aircraft — is it airworthy, fuelled and within weight and balance?'],
      ['V','enVironment — weather, airspace, terrain and the airfield'],['E','External pressures — anyone or anything pushing you to fly when you should not?'] ] },
    { term: 'BUMPFFICH', use: 'Pre-landing and downwind checks', letters: [
      ['B','Brakes — off, and feet clear of the pedals'],['U','Undercarriage — down and locked (if retractable)'],
      ['M','Mixture — rich'],['P','Pitch — propeller fully fine (if variable pitch)'],
      ['F','Fuel — enough for a go-around, correct tank, pump as required'],['F','Flaps — as required'],
      ['I','Instruments — altimeter set, engine readings normal'],['C','Carburettor heat — as required'],
      ['H','Hatches and harnesses — closed and secure'] ],
      note: 'Schools use slightly different versions of this one. Always follow your aircraft checklist.' },
    { term: 'FARTT HH', use: 'Pre-landing checks (C42 checklist)', letters: [
      ['F','Fuel — enough for a go-around or diversion'],['A','Altimeter — set correctly'],['R','Radio — set correctly'],
      ['T','Traffic — lookout, and listen on the radio'],['T','Ts & Ps — temperatures and pressures reading normally'],
      ['H','Hatches — doors latched'],['H','Harnesses — secure'] ] },
    { term: 'TVMDC', use: 'True to compass', letters: [
      ['T','True — the true track or heading'],['V','Variation — apply magnetic variation (east is least, west is best)'],
      ['M','Magnetic — the magnetic track or heading'],['D','Deviation — apply compass deviation from the compass card'],['C','Compass — the compass heading to fly'] ] }
  ];

  function renderMnemonics(q) {
    const needle = (q || '').trim().toLowerCase();
    const list = MNEMONICS.filter(m => !needle || m.term.toLowerCase().includes(needle) || m.use.toLowerCase().includes(needle) ||
      m.letters.some(l => l[1].toLowerCase().includes(needle)));
    if (!list.length) return { n: 0, html: `<div class="empty-state">No matches. Try another spelling or clear the filter.</div>` };
    const html = list.map(m => `<div class="mn-card" data-mn="${esc(m.term)}">
        <div class="mn-head"><span class="mn-term">${esc(m.term)}</span><span class="mn-use">${esc(m.use)}</span></div>
        <ul class="mn-list">${m.letters.map(l => `<li><span class="mn-l">${esc(l[0])}</span><span>${esc(l[1])}</span></li>`).join('')}</ul>
        ${m.note ? `<p class="mn-note">${esc(m.note)}</p>` : ''}
      </div>`).join('');
    return { n: list.length, html };
  }

  function view(ctx) {
    ctx.setNav('theory');
    ctx.titleEl.textContent = 'Abbreviations/\u200bMnemonics';
    ctx.btnBack.hidden = false;
    /* back: goBack() */

    const initialQ = (ctx.route && ctx.route.q) ? String(ctx.route.q) : '';
    const list = filtered(initialQ, 'all');

    return `
      <p class="meta gloss-intro">UK NPPL · microlight · FRTOL — short forms and memory aids</p>
      <div class="gloss-search-wrap sticky-tools">
        <input type="search" id="gloss-q" class="search-input" placeholder="Filter terms or meanings…"
          value="${esc(initialQ)}" autocomplete="off" enterkeyhint="search" />
        <div class="chip-row" id="gloss-chips" style="margin-bottom:0;margin-top:10px">
          <button type="button" class="chip active" data-gloss-cat="all">All</button>
          <button type="button" class="chip" data-gloss-cat="abbr">Abbreviations</button>
          <button type="button" class="chip" data-gloss-cat="mnemonic">Mnemonics</button>
        </div>
      </div>
      <div id="gloss-count" class="meta gloss-count">${list.length} terms</div>
      <div id="gloss-list">${renderList(list)}</div>`;
  }

  function renderList(list) {
    if (!list.length) {
      return `<div class="empty-state">No matches. Try another spelling or clear the filter.</div>`;
    }
    let html = '';
    let lastLetter = null;
    for (const e of list) {
      const L = letterOf(e.term);
      if (L !== lastLetter) {
        lastLetter = L;
        html += `<div class="gloss-letter" id="gloss-letter-${esc(L)}">${esc(L)}</div>`;
      }
      const tag = e.category === 'mnemonic'
        ? '<span class="gloss-tag mnemonic">Mnemonic</span>'
        : '<span class="gloss-tag abbr">Abbr</span>';
      html += `
        <div class="gloss-row" data-gloss-term="${esc(e.term)}">
          <div class="gloss-row-main">
            <div class="gloss-term">${esc(e.term)} ${tag}</div>
            <div class="gloss-meaning">(${esc(e.meaning)})</div>
          </div>
          <button type="button" class="icon-btn gloss-speak" data-gloss-speak="${esc(e.term)}"
            aria-label="Speak ${esc(e.term)}" title="Speak">🔊</button>
        </div>`;
    }
    return html;
  }

  function bind(ctx) {
    const input = document.getElementById('gloss-q');
    const listEl = document.getElementById('gloss-list');
    const countEl = document.getElementById('gloss-count');
    let cat = 'all';
    let timer = null;

    function refresh() {
      const q = input ? input.value : '';
      if (cat === 'mnemonic') {
        const r = renderMnemonics(q);
        if (countEl) countEl.textContent = r.n + (r.n === 1 ? ' mnemonic' : ' mnemonics');
        if (listEl) listEl.innerHTML = r.html;
        return;
      }
      const list = filtered(q, cat);
      if (countEl) countEl.textContent = list.length + ' terms';
      if (listEl) listEl.innerHTML = renderList(list);
      wireSpeak();
    }

    if (input) {
      input.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(refresh, 120);
      });
      // Prefill focus when opened from search with a query
      if (input.value) {
        try { input.focus(); input.setSelectionRange(input.value.length, input.value.length); } catch (_) {}
      }
    }

    document.querySelectorAll('[data-gloss-cat]').forEach(btn => {
      btn.addEventListener('click', () => {
        cat = btn.dataset.glossCat || 'all';
        document.querySelectorAll('[data-gloss-cat]').forEach(b =>
          b.classList.toggle('active', b === btn)
        );
        refresh();
      });
    });

    function wireSpeak() {
      document.querySelectorAll('[data-gloss-speak]').forEach(btn => {
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const term = btn.dataset.glossSpeak;
          const entry = data().find(e => e.term === term);
          if (!entry) return;
          const text = entry.term + '. ' + entry.meaning;
          if (typeof AudioSpeak !== 'undefined') AudioSpeak.speak(text);
        });
      });
    }
    wireSpeak();
  }

  return { view, bind, filtered, data, MNEMONICS };
})();
