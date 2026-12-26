(() => {
  'use strict';

  // Static build: the local FastAPI service is not reachable.
  // Free-text NL commands stay local-only; templated ⌘K commands still work.
  const HOSTED = true;
  const API_BASE = '';
  const API_KEY = '';

  const COLS = [
    'rank', 'id', 'score', 'dv', 'gp', 'up', 'class', 'ccy', 'cat', 'sector', 'y',
    'q', 'v', 'h', 'beta', 'var', 'cvar', 'dd', 'adv', 'flag', 'close', 'asof',
  ];
  const VIEWS = {
    analyst: COLS,
    pm: ['rank', 'id', 'score', 'dv', 'gp', 'up', 'cat', 'y', 'h', 'dd', 'adv', 'flag'],
    risk: ['rank', 'id', 'score', 'gp', 'up', 'v', 'h', 'beta', 'var', 'cvar', 'dd', 'flag'],
    liquidity: ['rank', 'id', 'score', 'gp', 'up', 'adv', 'y', 'q', 'close', 'flag'],
    // Capital-preservation lens: risk detail stays, momentum/context columns hide.
    defense: ['rank', 'id', 'score', 'gp', 'up', 'dd', 'v', 'var', 'cvar', 'beta', 'h', 'flag', 'close'],
  };
  const $ = (id) => document.getElementById(id);
  const fmt = (n, digits = 2) => n == null || Number.isNaN(n)
    ? '—'
    : new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(n);
  const fmtPrice = (n) => n == null || Number.isNaN(n)
    ? '—'
    : new Intl.NumberFormat('en-US', {
        maximumFractionDigits: Math.abs(n) < 1 ? 8 : 2,
      }).format(n);

  const state = {
    manifest: null, stocks: [], crypto: [], funds: [], scores: [], shocks: null,
    previous: null, entities: [], reveal: false, scorePage: 0, expDim: 'cat',
    view: 'analyst', paletteIndex: 0, stockSort: { key: 's', dir: 1 },
    openNote: null,
  };

  // Favourites are browser-local by design: no account, no backend, no sync.
  // Storage can throw in private mode — fail closed to an empty list.
  const FAV_KEY = 'zeron:favourites';
  const COST_KEY = 'zeron:costs';
  const THESIS_KEY = 'zeron:theses';
  function loadFaves() {
    try {
      const v = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
      return Array.isArray(v) ? v.filter((t) => typeof t === 'string') : [];
    } catch { return []; }
  }
  function saveFaves(list) {
    try { localStorage.setItem(FAV_KEY, JSON.stringify([...new Set(list)])); } catch { /* private mode */ }
  }
  function loadCosts() {
    try {
      const v = JSON.parse(localStorage.getItem(COST_KEY) || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch { return {}; }
  }
  function saveCosts(obj) {
    try { localStorage.setItem(COST_KEY, JSON.stringify(obj)); } catch { /* private mode */ }
  }
  function loadTheses() {
    try {
      const v = JSON.parse(localStorage.getItem(THESIS_KEY) || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch { return {}; }
  }
  function saveTheses(obj) {
    try { localStorage.setItem(THESIS_KEY, JSON.stringify(obj)); } catch { /* private mode */ }
  }
  const isFave = (t) => loadFaves().includes(t);
  const isTokenized = (s) => /^TOKENIZED/.test(s.sc || '');

  // Broad universe for like-for-like percentiles. Unlike global_pct, this never
  // pools EGP banking equities with 3x leveraged synthetic tokens.
  function universeOf(s) {
    if (s.k === 'EQUITY') return 'EGX';
    const sc = s.sc || s.k;
    if (sc === 'TOKENIZED_EQUITY' || sc === 'TOKENIZED_ETF') return 'TOKENIZED';
    if (sc === 'WRAPPED_NATIVE') return 'WRAPPED';
    if (sc === 'STABLECOIN') return 'STABLECOIN';
    return 'NATIVE_CRYPTO';
  }

  // Percentage of peers at or below each score, matching pandas rank(pct=True)
  // with average ties. Computed on the full eligible universe, not the filtered
  // rows, so filtering never changes a name's percentile.
  function computeUniversePct(rows) {
    const groups = new Map();
    for (const s of rows) {
      if (!s.ok) continue;
      const u = universeOf(s);
      if (!groups.has(u)) groups.set(u, []);
      groups.get(u).push(s);
    }
    for (const group of groups.values()) {
      const sorted = group.map((s) => s.sr ?? s.s).sort((a, b) => a - b);
      const n = sorted.length;
      for (const s of group) {
        const x = s.sr ?? s.s;
        let less = 0, equal = 0;
        for (const v of sorted) {
          if (v < x) less += 1;
          else if (v === x) equal += 1;
        }
        s.upct = Math.round(((less + equal / 2) / n) * 10000) / 100;
      }
    }
  }

  function starButton(ticker, extraClass = '') {
    const on = isFave(ticker);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `fav-star${on ? ' on' : ''}${extraClass ? ` ${extraClass}` : ''}`;
    button.textContent = on ? '★' : '☆';
    button.title = on ? 'Remove from my list' : 'Add to my list';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
    button.dataset.fav = ticker;
    return button;
  }

  function toggleFave(ticker) {
    const list = loadFaves();
    const next = list.includes(ticker) ? list.filter((v) => v !== ticker) : [...list, ticker];
    saveFaves(next);
    // Removing the last saved name would strand the user on an empty filtered
    // table — fall back to the full universe.
    if (!next.length && $('fav-only')) $('fav-only').checked = false;
    renderScores();
    renderFavList();
    toast(next.includes(ticker) ? `Saved ${ticker} to my list` : `Removed ${ticker} from my list`);
  }

  function renderFavList() {
    const box = $('fav-list');
    if (!box) return;
    const faves = loadFaves();
    const tile = $('fav-tile-count');
    if (tile) tile.textContent = `${faves.length} saved · this browser`;
    if (!faves.length) {
      const empty = document.createElement('p');
      empty.className = 'fav-empty';
      state.openNote = null;
      empty.textContent = 'Nothing saved yet — star any row in the Screener (or search a ticker there). Your list, cost basis, thesis notes and prices stay in this browser; nothing is uploaded.';
      box.replaceChildren(empty);
      return;
    }
    const byTicker = new Map(state.scores.map((s) => [s.t, s]));
    const costs = loadCosts();
    const theses = loadTheses();
    const frag = document.createDocumentFragment();
    for (const t of faves) {
      const rec = byTicker.get(t);
      const row = document.createElement('div');
      row.className = 'fav-row';
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      row.setAttribute('aria-label', `Open ${t} in the screener`);
      row.dataset.asset = t;
      row.append(starButton(t, 'fav-remove'));
      const who = document.createElement('span');
      who.className = 'fav-who';
      who.append(document.createTextNode(rec ? (rec.n || t) : t));
      const small = document.createElement('small');
      small.textContent = `${t}${rec ? ` · ${rec.sc || rec.k}` : ' · not in snapshot'}`;
      who.appendChild(small);
      row.appendChild(who);
      const score = document.createElement('span');
      score.className = 'fav-score';
      if (rec && rec.ok) {
        score.textContent = `${fmt(rec.s, 1)} · U ${fmt(rec.upct, 0)} · G ${fmt(rec.gp, 0)}`;
        const delta = document.createElement('i');
        delta.className = `fav-delta ${rec.dv > 0 ? 'up' : rec.dv < 0 ? 'down' : ''}`;
        delta.textContent = `Δ ${rec.dv > 0 ? '+' : ''}${fmt(rec.dv, 1)}`;
        delta.title = 'Score change against the previous hash-bound snapshot';
        score.appendChild(delta);
      } else {
        score.textContent = '—';
      }
      row.appendChild(score);
      const costWrap = document.createElement('label');
      costWrap.className = 'fav-cost';
      costWrap.title = 'Your purchase price in the quote currency — stored locally, never verified';
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.step = 'any';
      input.placeholder = 'cost';
      input.value = costs[t] == null ? '' : costs[t];
      input.setAttribute('aria-label', `Cost basis for ${t} (your own number)`);
      input.dataset.cost = t;
      costWrap.appendChild(input);
      row.appendChild(costWrap);
      const pl = document.createElement('span');
      const cost = Number(costs[t]);
      if (rec && rec.p != null && Number.isFinite(cost) && cost > 0) {
        const change = (rec.p - cost) / cost * 100;
        pl.className = `fav-pl ${change >= 0 ? 'up' : 'down'}`;
        pl.textContent = `${change >= 0 ? '+' : ''}${fmt(change, 1)}%`;
        pl.title = 'Last real close vs your supplied cost — not a return, not advice';
      } else {
        pl.className = 'fav-pl muted';
        pl.textContent = '—';
      }
      row.appendChild(pl);
      const hasNote = typeof theses[t] === 'string' && theses[t].trim() !== '';
      const open = state.openNote === t;
      const noteBtn = document.createElement('button');
      noteBtn.type = 'button';
      noteBtn.className = `fav-note-btn${hasNote ? ' has-note' : ''}`;
      noteBtn.textContent = 'note';
      noteBtn.title = hasNote ? `Edit your thesis for ${t}` : `Add your own thesis for ${t}`;
      noteBtn.setAttribute('aria-label', noteBtn.title);
      noteBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      noteBtn.dataset.note = t;
      row.appendChild(noteBtn);
      const noteWrap = document.createElement('div');
      noteWrap.className = 'fav-note-wrap';
      noteWrap.hidden = !open;
      const textarea = document.createElement('textarea');
      textarea.className = 'fav-note';
      textarea.rows = 2;
      textarea.placeholder = 'Your reason for holding — your own words, stored in this browser only. Review against the real score Δ each snapshot.';
      textarea.value = theses[t] || '';
      textarea.dataset.thesis = t;
      textarea.setAttribute('aria-label', `Thesis note for ${t}`);
      noteWrap.appendChild(textarea);
      row.appendChild(noteWrap);
      frag.appendChild(row);
    }
    box.replaceChildren(frag);
  }

  function identityCell(row, realValue, maskedLabel) {
    const td = cell(row, state.reveal ? realValue : (maskedLabel || '••••'));
    if (!state.reveal) {
      td.classList.add('masked');
      td.title = 'click to reveal the real identifier';
      td.tabIndex = 0;
      td.dataset.value = realValue == null ? '' : String(realValue);
    }
    return td;
  }

  function cell(row, value, cls) {
    const td = document.createElement('td');
    td.textContent = value == null || value === '' ? '—' : String(value);
    if (cls) td.className = cls;
    row.appendChild(td);
    return td;
  }

  function fillTable(tbody, rows, make) {
    const headers = [...tbody.closest('table').querySelectorAll('thead th')]
      .map((th) => th.textContent.trim());
    const frag = document.createDocumentFragment();
    for (const record of rows) {
      const tr = make(record);
      tr.querySelectorAll('td').forEach((td, i) => { td.dataset.label = headers[i] || ''; });
      frag.appendChild(tr);
    }
    tbody.replaceChildren(frag);
  }

  function showSkeleton() {
    const tbody = $('score-table').querySelector('tbody');
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 8; i += 1) {
      const tr = document.createElement('tr');
      tr.className = 'skeleton-row';
      for (let j = 0; j < COLS.length; j += 1) {
        const td = document.createElement('td');
        td.innerHTML = '<span class="skeleton-bar"></span>';
        tr.appendChild(td);
      }
      frag.appendChild(tr);
    }
    tbody.replaceChildren(frag);
  }

  function renderSummary() {
    const box = $('summary');
    const frag = document.createDocumentFragment();
    for (const [key, count] of Object.entries(state.manifest.datasets)) {
      const div = document.createElement('div');
      div.className = 'metric';
      if (key === 'licensed_entities') {
        div.classList.add('clickable');
        div.title = 'Open licensed-entities register';
        div.onclick = openEntities;
      }
      const b = document.createElement('b');
      b.textContent = fmt(count, 0);
      const span = document.createElement('span');
      span.textContent = key.replace('_', ' ');
      div.append(b, span);
      frag.appendChild(div);
    }
    box.replaceChildren(frag);
  }

  function renderStocks() {
    const query = $('stock-search').value.trim().toLowerCase();
    const quotedOnly = $('stock-quoted-only').checked;
    const rows = state.stocks.filter((s) => {
      if (quotedOnly && s.p == null) return false;
      return !query || [s.i, s.s, s.n, s.a, s.c].some((v) => (v || '').toLowerCase().includes(query));
    });
    const { key, dir } = state.stockSort;
    rows.sort((a, b) => {
      const left = a[key], right = b[key];
      // Empty strings (unquoted/no symbol) must sort last, like null.
      if (left == null || left === '') return 1;
      if (right == null || right === '') return -1;
      if (typeof left === 'number') return (left - right) * dir;
      return String(left).localeCompare(String(right)) * dir;
    });
    fillTable($('stock-table').querySelector('tbody'), rows, (s) => {
      const tr = document.createElement('tr');
      identityCell(tr, s.i);
      identityCell(tr, s.s);
      identityCell(tr, s.n);
      cell(tr, s.c);
      cell(tr, s.p == null ? '—' : fmt(s.p), 'num');
      cell(tr, s.d == null ? '—' : `${s.d > 0 ? '+' : ''}${fmt(s.d, 2)}%`, 'num');
      cell(tr, s.q == null ? '—' : fmt(s.q, 2), 'num');
      return tr;
    });
    $('stock-count').textContent = `${rows.length} rows · all shown`;
    $('stock-note').textContent = `Prices are indicative demo snapshots (${state.stocks.length} reference securities; ${state.stocks.filter(s => s.p != null).length} with quotes). Ticker matches carry a score — verify before use.`;
  }

  function renderCrypto() {
    const q = $('crypto-search').value.trim().toLowerCase();
    const rows = state.crypto.filter((r) =>
      !q || [r.s, r.n].some((v) => (v || '').toLowerCase().includes(q))
    );
    fillTable($('crypto-table').querySelector('tbody'), rows, (r) => {
      const tr = document.createElement('tr');
      identityCell(tr, r.s);
      identityCell(tr, r.n);
      cell(tr, fmtPrice(r.u), 'num');
      cell(tr, fmtPrice(r.e), 'num');
      cell(tr, fmt(r.fx, 4), 'num');
      cell(tr, (r.t || '').slice(0, 16).replace('T', ' '));
      const statusLabels = {
        PROHIBITED_WITHOUT_CBE_LICENCE: 'Restricted in Egypt',
        LICENSED: 'Licensed',
        UNVERIFIED: 'Unverified',
      };
      const status = cell(tr, statusLabels[r.r] || r.r);
      status.title = `Egyptian regulatory status: ${r.r}`;
      return tr;
    });
    $('crypto-count').textContent = `${rows.length} of ${state.crypto.length} scored assets`;
  }

  function renderFunds() {
    fillTable($('fund-table').querySelector('tbody'), state.funds, (r) => {
      const tr = document.createElement('tr');
      identityCell(tr, r.id);
      identityCell(tr, r.n);
      cell(tr, r.t);
      cell(tr, r.c);
      cell(tr, r.s);
      const link = cell(tr, r.u ? 'prospectus' : '—');
      if (r.u) {
        const a = document.createElement('a');
        a.href = r.u;
        a.textContent = 'prospectus';
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        link.replaceChildren(a);
      }
      return tr;
    });
  }

  function readout(box, items) {
    const frag = document.createDocumentFragment();
    for (const [label, value] of items) {
      const div = document.createElement('div');
      const b = document.createElement('b');
      b.textContent = value;
      const span = document.createElement('span');
      span.textContent = label;
      div.append(b, span);
      frag.appendChild(div);
    }
    box.replaceChildren(frag);
  }

  function drawChart(real, scenario) {
    const canvas = $('future-chart');
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const all = [...real, ...scenario];
    if (!all.length) return;
    const max = Math.max(...all), min = Math.min(...all);
    const span = max - min || 1;
    const x = (i, n) => 40 + i * (w - 60) / Math.max(1, n - 1);
    const y = (v) => h - 30 - (v - min) / span * (h - 60);
    ctx.strokeStyle = '#d8dde2';
    ctx.beginPath(); ctx.moveTo(40, y(min)); ctx.lineTo(w - 20, y(min)); ctx.stroke();
    const line = (values, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      values.forEach((v, i) => i ? ctx.lineTo(x(i, values.length), y(v)) : ctx.moveTo(x(i, values.length), y(v)));
      ctx.stroke();
    };
    line(real, '#9aa3ad');
    line(scenario, '#b45309');
    ctx.fillStyle = '#6b7682';
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillText('trailing close', 40, h - 10);
    ctx.fillText('scenario', w - 78, h - 10);
  }

  function tailScale(record) {
    const multipliers = state.shocks && state.shocks.subclass_multipliers;
    const value = multipliers && multipliers[record.sc];
    return typeof value === 'number' ? value : 1;
  }

  function calculateFuture(event) {
    event.preventDefault();
    const form = event.target instanceof HTMLFormElement ? event.target : $('future-form');
    const f = new FormData(form);
    const record = state.scores.find((s) => s.t === f.get('ticker')) || state.scores[0];
    if (!record) return;
    const pv = Number(f.get('pv')) || record.p || 0;
    const g = (Number(f.get('g')) || 0) / 100;
    const shock = (Number(f.get('shock')) || 0) / 100;
    const years = Math.max(1, Math.min(30, Number(f.get('years')) || 1));
    const r = (Number(f.get('r')) || 0) / 100;
    const dev = (Number(f.get('dev')) || 0) / 100;
    const horizon = Math.max(21, Math.min(252, Number(f.get('horizon')) || 63));
    const rawWeights = ['w1', 'w2', 'w3', 'w4'].map(
      (n) => Math.max(0, Number(f.get(n)) || 0)
    );
    const weightTotal = rawWeights.reduce((a, b) => a + b, 0) || 1;
    const effective = rawWeights.map((v) => Math.round(v / weightTotal * 100)).join('/');
    const coefficient = state.shocks && state.shocks.coefficients
      ? (state.shocks.coefficients[record.cat] || 0) : 0;
    const scale = tailScale(record);
    const level = dev * coefficient * scale;
    const daily = Math.pow(1 + level, 1 / horizon) - 1;
    const steps = Math.max(2, record.spark.length || 2);
    const degraded = ['STALE', 'SUSPECTED_STALE'].includes(record.st);
    const scenario = [pv];
    if (!degraded) {
      const perStep = Math.pow(1 + g, years / steps);
      for (let i = 1; i < steps; i++) {
        const factor = perStep * (i === steps - 1 ? 1 + shock : 1);
        scenario.push(scenario[i - 1] * factor);
      }
    } else {
      for (let i = 1; i < steps; i++) scenario.push(pv);
    }
    const end = degraded ? null : scenario[scenario.length - 1];
    const discounted = end == null ? null : end / Math.pow(1 + r, years);
    readout($('future-out'), [
      [state.reveal ? 'Instrument' : 'ID', state.reveal ? record.t : record.id],
      ['Class', record.sc || record.k],
      ['Heuristic score', `${record.s} / 100`],
      ['Global percentile', record.gp == null ? '—' : `${fmt(record.gp, 1)}`],
      ['Rank', record.ok && record.r ? `#${record.r} in ${record.sc || record.k}` : 'not ranked'],
      ['Data flag', record.st],
      ['Stale guard', ['STALE', 'SUSPECTED_STALE'].includes(record.st) ? 'indicative only' : 'ok'],
      ['Weights (session)', `${effective} — not persisted`],
      ['Real close', fmt(record.p)],
      ['Real 1y %', `${record.y > 0 ? '+' : ''}${fmt(record.y, 1)}`],
      ['Volatility %', fmt(record.v, 1)],
      ['Sharpe (ann.)', fmt(record.h, 2)],
      ['Category shock', coefficient
        ? `${fmt(level * 100, 1)}% / ${horizon}d (tail-scaled ${fmt(scale, 2)}x)`
        : 'n/a — no coefficient for this category'],
      ['Daily shock', `${fmt(daily * 100, 3)}%`],
      ['Scenario at horizon', degraded ? 'disabled — stale' : fmt(end, 0)],
      ['Discounted @ rate', degraded ? '—' : fmt(discounted, 0)],
    ]);
    drawChart(record.spark, scenario);
  }

  function selectScore(ticker) {
    const record = state.scores.find((s) => s.t === ticker);
    if (!record) return;
    $('score-select').value = ticker;
    $('future-form').elements.pv.value = record.p;
    document.querySelectorAll('#score-table tbody tr').forEach((tr) => {
      tr.classList.toggle('selected', tr.dataset.ticker === ticker);
    });
    calculateFuture({ preventDefault() {}, target: $('future-form') });
    renderExplain(record);
    renderPersistent(record);
    renderExposure(record);
    renderRisk(record);
  }

  function renderPersistent(record) {
    if (!record) return;
    $('ctx-id').textContent = state.reveal ? record.t : record.id;
    $('ctx-class').textContent = `${record.sc || record.k} · ${record.cat} · ${record.cu}`;
    $('ctx-score').textContent = `${record.s} / 100 · global pct ${record.gp == null ? '—' : fmt(record.gp, 1)}`;
    $('ctx-rank').textContent = record.ok && record.r ? `#${record.r} in ${record.sc || record.k}` : 'not ranked';
    const coefficient = state.shocks && state.shocks.coefficients
      ? state.shocks.coefficients[record.cat] : null;
    $('ctx-shock').textContent = coefficient == null
      ? 'shock: n/a'
      : `shock: ${(coefficient * tailScale(record) * 20).toFixed(1)}% @20% (tail ${fmt(tailScale(record), 2)}x)`;
    const topCorr = (record.corr || []).reduce(
      (best, item) => Math.abs(item.corr) > Math.abs(best.corr) ? item : best,
      { ticker: '', corr: 0 },
    );
    $('ctx-flag').textContent = (record.ex ? `excluded: ${record.ex}` : record.st)
      + (Math.abs(topCorr.corr) > 0.8 ? ` · concentration ρ ${fmt(topCorr.corr, 2)}` : '');
  }

  function renderExposure(record) {
    const box = $('exposure-bars');
    const frag = document.createDocumentFragment();
    const field = state.expDim === 'se' ? 'se' : 'cat';
    const counts = {};
    for (const s of state.scores) {
      const key = s[field] || 'unknown';
      counts[key] ||= { total: 0, ranked: 0, excluded: 0 };
      counts[key].total += 1;
      if (s.ok) counts[key].ranked += 1;
      else counts[key].excluded += 1;
    }
    const max = Math.max(1, ...Object.values(counts).map((v) => v.total));
    for (const [category, info] of Object.entries(counts)) {
      const count = info.total;
      const row = document.createElement('div');
      row.className = 'bar';
      const name = document.createElement('span');
      name.textContent = `${category} · ${info.ranked} ranked`;
      name.title = `${category}: ${info.total} total, ${info.ranked} ranked, ${info.excluded} excluded`;
      const track = document.createElement('span');
      track.className = 'track';
      const fill = document.createElement('span');
      fill.className = 'fill';
      fill.style.width = `${Math.round(count / max * 100)}%`;
      track.appendChild(fill);
      const value = document.createElement('span');
      value.textContent = String(count);
      row.append(name, track, value);
      frag.appendChild(row);
    }
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = record
      ? `Selected: ${state.reveal ? record.t : record.id} (${record.cat}). Counts include excluded names; "ranked" excludes them.`
      : 'Select an instrument to see its category.';
    frag.appendChild(note);
    box.replaceChildren(frag);
  }

  function renderRisk(record) {
    if (record) {
      readout($('risk-metrics'), [
        ['Beta', record.bt == null ? '—' : fmt(record.bt, 2)],
        ['Beta benchmark', record.bm || '—'],
        ['VaR 95% (1d, hist.)', record.var == null ? '—' : `${fmt(record.var * 100, 2)}%`],
        ['CVaR 95% (1d)', record.cvar == null ? '—' : `${fmt(record.cvar * 100, 2)}%`],
        ['Volatility (ann.)', `${fmt(record.v, 1)}%`],
        ['Max drawdown', `${fmt(record.d, 1)}%`],
        ['ADV (EGP)', record.adv == null ? '—' : fmt(record.adv, 0)],
        ['Eligible', record.ok ? 'yes' : `no · ${record.ex || record.st}`],
      ]);
      const corrFrag = document.createDocumentFragment();
      for (const item of (record.corr || [])) {
        const div = document.createElement('div');
        div.className = 'anomaly';
        div.dataset.ticker = item.ticker;
        const target = state.scores.find((s) => s.t === item.ticker);
        div.textContent = `${target ? (state.reveal ? target.t : target.id) : item.ticker} · ρ ${fmt(item.corr, 3)}`;
        corrFrag.appendChild(div);
      }
      const corrList = $('corr-list');
      corrList.replaceChildren(corrFrag);
      corrList.onclick = (e) => {
        const item = e.target.closest('.anomaly');
        if (item && state.scores.some((s) => s.t === item.dataset.ticker)) {
          selectScore(item.dataset.ticker);
        }
      };
    }
    const anomalies = state.scores
      .filter((s) => !s.ok || Math.abs(s.dv || 0) > 2)
      .sort((a, b) => Math.abs(b.dv || 0) - Math.abs(a.dv || 0))
      .slice(0, 12);
    const frag = document.createDocumentFragment();
    for (const s of anomalies) {
      const div = document.createElement('div');
      div.className = 'anomaly';
      div.dataset.ticker = s.t;
      div.textContent = `${state.reveal ? s.t : s.id} · ${s.ex || s.st} · Δ ${s.dv == null ? 'n/a' : (s.dv > 0 ? '+' : '') + fmt(s.dv, 2)}`;
      frag.appendChild(div);
    }
    const list = $('anomaly-list');
    list.replaceChildren(frag);
    list.onclick = (e) => {
      const item = e.target.closest('.anomaly');
      if (item) selectScore(item.dataset.ticker);
    };
  }

  function renderGuide() {
    const box = $('reading-guide');
    const items = [
      ['Score', '0–100 screen: 40% 1y return, 30% Sharpe, 20% drawdown, 10% low volatility'],
      ['Δ', 'change vs the previous hash-bound snapshot; ▲/▼ marks moves over 2 points'],
      ['Category', 'Zeron shock group: BANKING, EXPORT_DUAL, DOMESTIC_EQUITY, CRYPTO'],
      ['Sector', 'EGX sector from the official listed-stocks page'],
      ['Beta', 'sensitivity to an equal-weight EGX equity proxy (crypto: BTC)'],
      ['VaR / CVaR', 'historical 95% daily loss and average loss beyond it'],
      ['ADV', 'average daily traded value; below 1m EGP the name is not ranked'],
      ['Flag', 'OK, LOW_VOL, STALE, or excluded — click any masked ID for the real ticker'],
    ];
    const frag = document.createDocumentFragment();
    for (const [term, meaning] of items) {
      const span = document.createElement('span');
      span.className = 'guide-item';
      const b = document.createElement('b');
      b.textContent = term;
      span.append(b, document.createTextNode(`: ${meaning}`));
      frag.appendChild(span);
    }
    box.replaceChildren(frag);
  }

  function renderQuality() {
    const counts = { OK: 0, STALE: 0, SUSPECTED_STALE: 0, LOW_VOL: 0 };
    let drift = 0;
    for (const s of state.scores) {
      counts[s.st] = (counts[s.st] || 0) + 1;
      if (Math.abs(s.dv || 0) > 2) drift += 1;
    }
    readout($('quality-strip'), [
      ['Instruments', fmt(state.scores.length, 0)],
      ['OK', fmt(counts.OK, 0)],
      ['Stale / flat', fmt((counts.STALE || 0) + (counts.SUSPECTED_STALE || 0), 0)],
      ['Low-vol neutral', fmt(counts.LOW_VOL, 0)],
      ['Excluded (stale/illiquid)', fmt(state.scores.filter((s) => !s.ok).length, 0)],
      ['Drift >2 pts', fmt(drift, 0)],
      ['Data TTL', '7 days (weekly CI)'],
    ]);
  }

  function renderExplain(record) {
    if (!record) return;
    const box = $('explain-body');
    const frag = document.createDocumentFragment();
    const w = liveWeights();
    const labels = ['Momentum (1y)', 'Sharpe (ann.)', 'Drawdown', 'Low volatility'];
    const panel = document.createElement('div');
    const title = document.createElement('h4');
    title.textContent = `Why ${state.reveal ? record.t : record.id} scores ${record.s}`;
    panel.appendChild(title);
    const formula = document.createElement('p');
    formula.className = 'note';
    const terms = w.map((v, i) =>
      `${Math.round(v * 100)}%×${(record.pc[i] || 0).toFixed(3)}`
    ).join(' + ');
    const cohort = record.sc || record.k;
    const classCount = record.csize || state.scores.filter((s) => (s.sc || s.k) === cohort).length;
    const shown = Math.round(
      100 * w.reduce((acc, v, i) => acc + v * (record.pc[i] || 0), 0) * 100
    ) / 100;
    formula.textContent = `100 × (${terms}) = ${shown}; full-precision composite ${record.sr ?? record.s}, displayed ${record.s} (components are stored at 6 dp, display rounds to 2). Robust 0–1 components are normalised within subclass ${cohort} (${classCount} instruments${record.lowconf ? ' — small cohort, low confidence' : ''}); score and rank are within-cohort. Global percentile ${record.gp == null ? 'n/a' : fmt(record.gp, 1)} is the only cross-class comparator. Category ${record.cat} is a separate taxonomy.`;
    panel.appendChild(formula);
    record.pc.forEach((value, i) => {
      const row = document.createElement('div');
      row.className = 'bar';
      const name = document.createElement('span');
      name.textContent = labels[i];
      name.title = labels[i];
      const track = document.createElement('span');
      track.className = 'track';
      const fill = document.createElement('span');
      fill.className = 'fill';
      fill.style.width = `${Math.round(value * 100)}%`;
      track.appendChild(fill);
      const number = document.createElement('span');
      number.textContent = value.toFixed(3);
      row.append(name, track, number);
      panel.appendChild(row);
    });
    const deltaNote = document.createElement('p');
    deltaNote.className = 'note';
    deltaNote.textContent = `Component Δ vs previous snapshot (4 dp): momentum ${fmt((record.dpc || [0,0,0,0])[0], 4)} · Sharpe ${fmt((record.dpc || [0,0,0,0])[1], 4)} · drawdown ${fmt((record.dpc || [0,0,0,0])[2], 4)} · volatility ${fmt((record.dpc || [0,0,0,0])[3], 4)}. Net Δ may differ slightly because stored components are rounded to 4 dp.`;
    panel.appendChild(deltaNote);
    if (!record.ok) {
      const note = document.createElement('p');
      note.className = 'note warn';
      note.textContent = `Excluded from ranking: ${record.ex || record.st}. It remains visible as reference data but has no rank.`;
      panel.appendChild(note);
    }
    const glossary = document.createElement('div');
    const gl = document.createElement('h4');
    gl.textContent = 'Glossary';
    glossary.appendChild(gl);
    const list = document.createElement('ul');
    [
      'Momentum: annualised price return from auto-adjusted closes where the source supplies adjustments; synthetic tokenized assets may not reflect native dividends/splits.',
      'Sharpe: annualised excess return ÷ annualised volatility, using a currency-appropriate rate (EGP 22%, USD 5%).',
      'Drawdown: worst peak-to-trough decline; closer to zero is better.',
      'Low volatility: inverse annualised volatility; quieter assets score higher.',
      'ADV: 63-day average traded value in EGP; USD crypto volume is converted at the snapshot FX. Below 1,000,000 the name is screened out as illiquid.',
      'Subclass: normalization cohort (equity, stablecoin, tokenized equity/ETF, wrapped or native crypto). Score and rank are within-cohort; global percentile is the cross-class comparator.',
      'Neutral: stale/flat or near-zero-vol assets are excluded from ranking, not assigned a rank of 50.',
      'Counterparty: tokenized rows are flagged UNVERIFIED_ISSUER; issuer solvency and custody mechanics are not checked here.',
    ].forEach((text) => {
      const li = document.createElement('li');
      li.textContent = text;
      list.appendChild(li);
    });
    glossary.appendChild(list);
    const code = document.createElement('p');
    code.className = 'note';
    code.textContent = `Shock linkage: ${state.shocks && state.shocks.coefficients && state.shocks.coefficients[record.cat] != null
      ? `${(state.shocks.coefficients[record.cat] * tailScale(record) * 20).toFixed(1)}% at 20% USD/EGP devaluation for ${record.cat} (tail scale ${fmt(tailScale(record), 2)}x from subclass ${record.sc || record.k} drawdown CVaR) — first-order FX translation only, not a total risk model`
      : 'n/a — no EGX devaluation coefficient is defined for this category'}. Tail risk is shown separately by VaR / CVaR / drawdown.`;
    frag.append(panel, glossary, code);
    box.replaceChildren(frag);
  }

  function liveWeights() {
    const form = $('future-form');
    const raw = ['w1', 'w2', 'w3', 'w4'].map((n) =>
      Math.max(0, Number(form.elements[n].value) || 0)
    );
    const total = raw.reduce((a, b) => a + b, 0) || 1;
    return raw.map((v) => v / total);
  }

  function scoreRows() {
    computeUniversePct(state.scores);
    const weights = liveWeights();
    const query = $('score-search').value.trim().toLowerCase();
    const cls = $('score-class').value;
    const cat = $('score-category').value;
    const sector = $('score-sector').value;
    const sort = $('score-sort').value;
    const hideExcluded = !$('show-excluded').checked;
    const favOnly = !!$('fav-only')?.checked;
    let rows = state.scores.filter((s) => {
      if (hideExcluded && !s.ok) return false;
      if (favOnly && !isFave(s.t)) return false;
      if (cls && s.k !== cls) return false;
      if (cat && s.cat !== cat) return false;
      if (sector && s.se !== sector) return false;
      return !query || [s.id, s.t, s.n, s.cat, s.se].some(
        (v) => (v || '').toLowerCase().includes(query)
      );
    }).map((s) => ({
      ...s,
      liveScore: !s.ok ? -1 : (s.neu ? 50 : Math.round(
        s.pc.reduce((a, v, i) => a + v * weights[i], 0) * 10000
      ) / 100),
    }));

    const groups = {};
    rows.forEach((r) => { (groups[r.sc || r.k] ||= []).push(r); });
    Object.values(groups).forEach((group) => {
      group.sort((a, b) => b.liveScore - a.liveScore
        || b.pc[1] - a.pc[1] || b.pc[2] - a.pc[2] || b.pc[3] - a.pc[3]
        || a.t.localeCompare(b.t));
      group.forEach((r, i) => { r.liveRank = i + 1; });
    });
    rows.sort((a, b) => {
      if (sort === 'y') return b.y - a.y;
      if (sort === 'dd') return (a.d == null ? 1 : b.d == null ? -1 : a.d - b.d);
      if (sort === 'v') return a.v - b.v;
      if (sort === 'h') return b.h - a.h;
      if (sort === 'score') return b.liveScore - a.liveScore;
      if (sort === 'gp') return (b.gp == null ? -1 : b.gp) - (a.gp == null ? -1 : a.gp);
      if (sort === 'up') return (b.upct == null ? -1 : b.upct) - (a.upct == null ? -1 : a.upct);
      if (sort === 'cat') return a.cat.localeCompare(b.cat) || a.liveRank - b.liveRank;
      if (sort === 'se') return (a.se || '').localeCompare(b.se || '') || a.liveRank - b.liveRank;
      return a.liveRank - b.liveRank || (a.sc || a.k).localeCompare(b.sc || b.k);
    });
    return rows;
  }

  function applyColumns() {
    const visible = VIEWS[state.view] || COLS;
    const table = $('score-table');
    table.querySelectorAll('thead th').forEach((th, i) => {
      th.hidden = !visible.includes(COLS[i]);
    });
    table.querySelectorAll('tbody tr[data-ticker] td').forEach((td) => {
      td.hidden = !visible.includes(td.dataset.col);
    });
    table.querySelectorAll('tbody tr.group-row td').forEach((td) => {
      td.colSpan = visible.length;
    });
  }

  function renderScores() {
    const select = $('score-select');
    const previous = select.value;
    const selectFrag = document.createDocumentFragment();
    for (const s of state.scores) {
      const option = document.createElement('option');
      option.value = s.t;
      option.textContent = state.reveal ? `${s.t} · ${s.n}` : `${s.id} · ${s.sc || s.k}`;
      selectFrag.appendChild(option);
    }
    select.replaceChildren(selectFrag);
    // The browser resets the value when options are replaced; restore it and
    // re-sync the readout so the scenario target always matches the dropdown.
    const chosen = state.scores.some((s) => s.t === previous)
      ? previous : (state.scores[0] ? state.scores[0].t : '');
    if (chosen) select.value = chosen;

    const catSelect = $('score-category');
    const keptCat = catSelect.value;
    const catFrag = document.createDocumentFragment();
    const allCats = [...new Set(state.scores.map((s) => s.cat))].sort();
    for (const value of ['', ...allCats]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value || 'all categories';
      catFrag.appendChild(option);
    }
    catSelect.replaceChildren(catFrag);
    catSelect.value = allCats.includes(keptCat) ? keptCat : '';

    const secSelect = $('score-sector');
    const keptSec = secSelect.value;
    const secFrag = document.createDocumentFragment();
    const allSectors = [...new Set(state.scores.map((s) => s.se).filter(Boolean))].sort();
    for (const value of ['', ...allSectors]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value || 'all sectors';
      secFrag.appendChild(option);
    }
    secSelect.replaceChildren(secFrag);
    secSelect.value = allSectors.includes(keptSec) ? keptSec : '';

    const rows = scoreRows();
    const scoreHeaders = [...$('score-table').querySelectorAll('thead th')]
      .map((th) => th.textContent.trim());
    const sortMode = $('score-sort').value;
    const groupField = sortMode === 'se' ? 'se' : (sortMode === 'cat' ? 'cat' : null);
    const frag = document.createDocumentFragment();
    let currentGroup = null;

    for (const s of rows) {
      const groupKey = groupField ? (s[groupField] || 'Other') : null;
      if (groupKey && groupKey !== currentGroup) {
        currentGroup = groupKey;
        const groupRow = document.createElement('tr');
        groupRow.className = 'group-row';
        const label = document.createElement('td');
        label.colSpan = COLS.length;
        const count = rows.filter((r) => (r[groupField] || 'Other') === groupKey).length;
        label.textContent = `${groupField === 'se' ? 'SECTOR' : 'CATEGORY'} · ${groupKey} · ${count} instruments`;
        groupRow.appendChild(label);
        frag.appendChild(groupRow);
      }
      const tr = document.createElement('tr');
      tr.dataset.ticker = s.t;
      tr.tabIndex = 0;
      const rankTd = cell(tr, s.ok && s.r != null ? s.r : '—', 'num');
      rankTd.appendChild(starButton(s.t));
      identityCell(tr, `${s.t} · ${s.n}`, s.id);
      cell(tr, s.ok ? s.liveScore : '—', 'num').classList.add('score-cell');
      const delta = cell(tr, s.ok
        ? `${s.dv > 0 ? '▲ +' : s.dv < 0 ? '▼ ' : ''}${fmt(s.dv, 2)}` : '—', 'num');
      if (s.ok) delta.classList.add(
        s.dv > 0 ? 'delta-up' : s.dv < 0 ? 'delta-down' : 'delta-flat'
      );
      cell(tr, s.ok && s.gp != null ? fmt(s.gp, 1) : '—', 'num').classList.add('gp-cell');
      cell(tr, s.ok && s.upct != null ? fmt(s.upct, 1) : '—', 'num').classList.add('gp-cell');
      cell(tr, s.sc || s.k);
      cell(tr, s.cu);
      cell(tr, s.cat);
      const sectorCell = cell(tr, s.se || 'unknown');
      if (!s.se) sectorCell.classList.add('muted-cell');
      const ret1y = cell(tr, `${s.y > 0 ? '+' : ''}${fmt(s.y, 1)}`, 'num');
      if (s.y > 0) ret1y.classList.add('ret-up');
      else if (s.y < 0) ret1y.classList.add('ret-down');
      const ret3m = cell(tr, `${s.q > 0 ? '+' : ''}${fmt(s.q, 1)}`, 'num');
      if (s.q > 0) ret3m.classList.add('ret-up');
      else if (s.q < 0) ret3m.classList.add('ret-down');
      cell(tr, fmt(s.v, 1), 'num');
      cell(tr, fmt(s.h, 2), 'num');
      cell(tr, s.bt == null ? '—' : fmt(s.bt, 2), 'num');
      cell(tr, s.var == null ? '—' : fmt(s.var * 100, 2), 'num');
      cell(tr, s.cvar == null ? '—' : fmt(s.cvar * 100, 2), 'num');
      cell(tr, fmt(s.d, 1), 'num');
      cell(tr, s.adv == null ? '—' : fmt(s.adv, 0), 'num');
      const flagText = s.ex ? `excluded: ${s.ex}` : (s.st + (s.neu ? ' · neutral' : ''));
      const flagCell = cell(tr, flagText + (isTokenized(s) ? ' · IOU/derivative' : ''));
      flagCell.classList.add(
        s.ex || s.st !== 'OK' ? 'flag-warn'
          : isTokenized(s) ? 'flag-iou' : 'flag-ok'
      );
      cell(tr, fmtPrice(s.p), 'num');
      cell(tr, s.a);
      tr.querySelectorAll('td').forEach((td, i) => {
        td.dataset.col = COLS[i];
        td.dataset.label = scoreHeaders[i] || '';
      });
      frag.appendChild(tr);
    }
    if (!rows.length) {
      const empty = document.createElement('tr');
      const cellEmpty = document.createElement('td');
      cellEmpty.colSpan = COLS.length;
      cellEmpty.className = 'empty-state';
      cellEmpty.textContent = $('fav-only')?.checked
        ? 'Your list is empty — star rows in the full screener, or switch off "my list".'
        : 'No instruments match. Try clearing the category/sector filter or showing excluded names.';
      empty.appendChild(cellEmpty);
      frag.appendChild(empty);
    }
    $('score-table').querySelector('tbody').replaceChildren(frag);
    applyColumns();
    $('score-count').textContent =
      `${rows.length} rows · all shown · ${rows.filter((s) => s.ok).length} ranked` +
      (rows.some((s) => !s.ok) ? ` · ${rows.filter((s) => !s.ok).length} excluded` : '');
    document.querySelectorAll('#score-table tbody tr').forEach((tr) => {
      tr.classList.toggle('selected', tr.dataset.ticker === select.value);
    });
    if (chosen) selectScore(chosen);
  }

  function calculateValue(event) {
    event.preventDefault();
    const form = event.target instanceof HTMLFormElement ? event.target : $('value-form');
    const f = new FormData(form);
    const eps = Number(f.get('eps')) || 0;
    const g = (Number(f.get('g')) || 0) / 100;
    const r = (Number(f.get('r')) || 0) / 100;
    const payout = (Number(f.get('payout')) || 0) / 100;
    const out = $('value-out');
    if (r <= g) {
      readout(out, [['Input error', 'required return must exceed growth']]);
      $('value-table').querySelector('tbody').replaceChildren();
      return;
    }
    const fair = eps * (1 + g) * payout / (r - g);
    readout(out, [
      ['Gordon fair value', fmt(fair)],
      ['Forward dividend', fmt(eps * (1 + g) * payout)],
      ['Implied yield %', fmt(eps * (1 + g) * payout / fair * 100, 2)],
      ['Note', 'mock arithmetic'],
    ]);
    const frag = document.createDocumentFragment();
    let e = eps;
    for (let year = 1; year <= 5; year++) {
      e *= (1 + g);
      const dividend = e * payout;
      const tr = document.createElement('tr');
      cell(tr, year, 'num');
      cell(tr, fmt(e), 'num');
      cell(tr, fmt(dividend), 'num');
      cell(tr, fmt(dividend / Math.pow(1 + r, year)), 'num');
      frag.appendChild(tr);
    }
    $('value-table').querySelector('tbody').replaceChildren(frag);
  }

  function switchTab(name) {
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
    $('tab-pill').textContent = name === 'future' ? 'Live Snapshot'
      : name === 'valuation' ? 'Illustrative Model' : 'Static Master';
  }

  async function load(name) {
    const response = await fetch(`data/${name}.json`);
    if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
    return response.json();
  }

  function renderEntities(query = '') {
    const q = query.trim().toLowerCase();
    const rows = state.entities.filter((r) =>
      !q || [r.id, r.n, r.d].some((v) => (v || '').toLowerCase().includes(q))
    ).slice(0, 200);
    fillTable($('entities-table').querySelector('tbody'), rows, (r) => {
      const tr = document.createElement('tr');
      identityCell(tr, r.id);
      identityCell(tr, r.n);
      cell(tr, r.d);
      const source = cell(tr, 'register');
      source.title = r.u;
      return tr;
    });
    $('entities-count').textContent =
      `${rows.length} shown of ${state.entities.length} · click masked cells to reveal`;
  }

  function openEntities() {
    $('entities-modal').hidden = false;
    renderEntities($('entities-search').value);
  }

  let toastTimer;
  function toast(message) {
    const box = $('toast');
    box.textContent = message;
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.hidden = true; }, 2200);
  }

  function exportCsv() {
    const visible = VIEWS[state.view] || COLS;
    const headers = [...$('score-table').querySelectorAll('thead th')]
      .filter((th) => !th.hidden)
      .map((th) => (th.textContent || '').trim());
    const lines = [headers.join(',')];
    for (const row of scoreRows()) {
      const values = visible.map((col) => {
        let value;
        if (col === 'id') value = row.t;
        else if (col === 'score') value = row.liveScore;
        else if (col === 'y') value = row.y;
        else if (col === 'q') value = row.q;
        else if (col === 'v') value = row.v;
        else if (col === 'h') value = row.h;
        else if (col === 'beta') value = row.bt;
        else if (col === 'var') value = row.var;
        else if (col === 'cvar') value = row.cvar;
        else if (col === 'dd') value = row.d;
        else if (col === 'adv') value = row.adv;
        else if (col === 'close') value = row.p;
        else if (col === 'dv') value = row.ok ? row.dv : null;
        else if (col === 'up') value = row.ok ? row.upct : null;
        else value = row[col === 'rank' ? 'r' : col === 'sector' ? 'se' : col];
        return `"${String(value == null ? '' : value).replace(/"/g, '""')}"`;
      });
      lines.push(values.join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `zeron-screen-${state.view}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast(`Exported ${lines.length - 1} rows`);
  }

  function parseHash() {
    const hash = new URLSearchParams(location.hash.slice(1));
    const asset = hash.get('asset');
    if (asset && state.scores.some((s) => s.t === asset)) selectScore(asset);
    const w = (hash.get('w') || '').split(',').map(Number);
    if (w.length === 4 && w.every((v) => Number.isFinite(v))) {
      ['w1', 'w2', 'w3', 'w4'].forEach((name, i) => {
        $('future-form').elements[name].value = w[i];
      });
    }
    if (hash.get('view') && VIEWS[hash.get('view')]) {
      state.view = hash.get('view');
      $('score-view').value = state.view;
    }
    if (hash.get('cat') && [...$('score-category').options].some((o) => o.value === hash.get('cat'))) {
      $('score-category').value = hash.get('cat');
    }
    if (hash.get('sector')) $('score-sector').value = hash.get('sector');
    renderScores();
  }

  function writeHash() {
    const params = new URLSearchParams();
    const selected = $('score-select').value;
    if (selected) params.set('asset', selected);
    params.set('w', ['w1', 'w2', 'w3', 'w4'].map((n) => $('future-form').elements[n].value).join(','));
    params.set('view', state.view);
    if ($('score-category').value) params.set('cat', $('score-category').value);
    if ($('score-sector').value) params.set('sector', $('score-sector').value);
    history.replaceState(null, '', `#${params.toString()}`);
  }

  function applyAst(ast) {
    if (!ast || typeof ast !== 'object') return;
    const filters = ast.filters || {};
    if (filters.category && [...$('score-category').options].some((o) => o.value === filters.category)) {
      $('score-category').value = filters.category;
    }
    if (filters.show_excluded === false) $('show-excluded').checked = false;
    if (filters.min_score != null || filters.min_sharpe != null || filters.min_adv != null) {
      toast('Numeric filters parsed server-side; refine with the filter bar');
    }
    if (ast.sort && [...$('score-sort').options].some((o) => o.value === ast.sort)) {
      $('score-sort').value = ast.sort;
    }
    if (ast.view && VIEWS[ast.view]) {
      state.view = ast.view;
      $('score-view').value = ast.view;
    }
    if (ast.preset) {
      const button = document.querySelector(`[data-preset="${ast.preset}"]`);
      if (button) button.click();
    }
    renderScores();
    if (ast.asset && state.scores.some((s) => s.t === ast.asset)) selectScore(ast.asset);
    writeHash();
  }

  async function nlLookup(query) {
    if (HOSTED) {
      toast('Free-text NL is local-only — use the templated ⌘K commands.');
      return;
    }
    try {
      const response = await fetch(`${API_BASE}/api/v1/nl/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': API_KEY },
        body: JSON.stringify({ text: query }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = await response.json();
      applyAst(result.command);
      toast(`NL command · ${result.source}`);
    } catch (error) {
      toast(`NL unavailable — ${error.message}. Use templated commands.`);
    }
  }

  function paletteCommands() {
    const list = [];
    for (const cat of ['BANKING', 'EXPORT_DUAL', 'DOMESTIC_EQUITY', 'CRYPTO']) {
      list.push({ label: `Filter category ${cat}`, keys: `category ${cat.toLowerCase()}`, run: () => {
        $('score-category').value = cat; renderScores(); writeHash();
      } });
    }
    for (const [key, label] of [['score', 'score'], ['rank', 'rank'], ['gp', 'global percentile'], ['up', 'universe percentile'], ['y', '1y return'], ['dd', 'drawdown'], ['v', 'volatility'], ['h', 'sharpe'], ['cat', 'category']]) {
      list.push({ label: `Sort by ${label}`, keys: `sort ${label}`, run: () => {
        $('score-sort').value = key; renderScores();
      } });
    }
    for (const [name, label] of [['momentum', 'Momentum'], ['risk', 'Risk-adjusted'], ['lowvol', 'Low-vol']]) {
      list.push({ label: `Preset: ${label}`, keys: `preset ${label.toLowerCase()}`, run: () => {
        document.querySelector(`[data-preset="${name}"]`).click();
      } });
    }
    for (const [view, label] of [['analyst', 'Analyst'], ['pm', 'PM'], ['risk', 'Risk'], ['liquidity', 'Liquidity'], ['defense', 'Defense']]) {
      list.push({ label: `View: ${label}`, keys: `view ${label.toLowerCase()}`, run: () => {
        state.view = view; $('score-view').value = view; renderScores(); writeHash();
      } });
    }
    list.push(
      { label: 'Show my list only', keys: 'my list favourites favorites saved', run: () => {
        $('fav-only').checked = true;
        $('fav-only').dispatchEvent(new Event('change', { bubbles: true }));
      } },
      { label: 'Show all instruments', keys: 'show all every universe', run: () => {
        $('fav-only').checked = false;
        $('fav-only').dispatchEvent(new Event('change', { bubbles: true }));
      } },
      { label: 'Sort by deepest drawdown', keys: 'drawdown dd dip', run: () => {
        $('score-sort').value = 'dd'; renderScores();
      } },
      { label: 'Clear filters', keys: 'clear reset', run: () => $('score-reset').click() },
      { label: 'Export CSV', keys: 'export csv', run: exportCsv },
      { label: 'Show / hide excluded', keys: 'excluded illiquid', run: () => {
        $('show-excluded').checked = !$('show-excluded').checked; renderScores();
      } },
      { label: 'Explain drawdown weight', keys: 'help drawdown explain', run: () => {
        switchTab('future');
        document.querySelector('[data-sub="exposure"]').click();
        $('explain-panel').open = true;
      } },
    );
    for (const s of state.scores.slice(0, 40)) {
      list.push({ label: `Open ${s.t} · ${s.n}`, keys: `open ${s.t.toLowerCase()} ${s.n.toLowerCase()}`, run: () => selectScore(s.t) });
    }
    return list;
  }

  function renderPalette(query = '') {
    const q = query.trim().toLowerCase();
    const matches = paletteCommands()
      .filter((c) => !q || c.keys.includes(q) || c.label.toLowerCase().includes(q))
      .slice(0, 12);
    const frag = document.createDocumentFragment();
    matches.forEach((cmd, i) => {
      const div = document.createElement('div');
      div.className = 'palette-item' + (i === state.paletteIndex ? ' active' : '');
      div.textContent = cmd.label;
      div.onclick = () => runPalette(cmd);
      frag.appendChild(div);
    });
    if (!matches.length && q.length > 5) {
      const div = document.createElement('div');
      div.className = 'palette-item';
      div.textContent = `Ask NL: “${q}” (optional key, server-side)`;
      div.onclick = () => { $('palette').hidden = true; nlLookup(q); };
      frag.appendChild(div);
    } else if (!matches.length) {
      const div = document.createElement('div');
      div.className = 'palette-item';
      div.textContent = 'Try "category banking", "sort score" or "view risk".';
      frag.appendChild(div);
    }
    $('palette-results').replaceChildren(frag);
  }

  function runPalette(command) {
    $('palette').hidden = true;
    $('palette-input').value = '';
    command.run();
  }

  async function main() {
    showSkeleton();
    try {
      const [manifest, stocks, crypto, funds, scores, shocks, entities] = await Promise.all([
        load('manifest'), load('stocks'), load('crypto'), load('funds'),
        load('scores'), load('shocks'), load('entities'),
      ]);
      state.manifest = manifest;
      state.stocks = stocks.rows;
      state.crypto = crypto.rows;
      state.funds = funds.rows;
      state.scores = scores.rows;
      state.entities = entities.rows;
      state.previous = scores.previous;
      state.shocks = shocks;
      const a = scores.assumptions || {};
      $('future-provenance').textContent =
        `snapshot ${scores.digest.slice(0, 12)} · ${manifest.digests.future_scores === scores.digest ? 'hash-bound' : 'unverified'}` +
        ` · locale ${a.locale || '?'} v${a.version || '?'} (load-time guarded) · rf EGP ${((a.rf_by_currency?.EGP ?? a.risk_free ?? 0) * 100).toFixed(0)}% / USD ${((a.rf_by_currency?.USD ?? 0.05) * 100).toFixed(0)}%` +
        ` · robust MAD/logistic · TTL 7 days (weekly CI)` +
        ` · cost: no paid feed, ~1-3 min/refresh, no SLA` +
        ` · CI: reference-refresh.yml, weekly Mon 06:00 UTC` +
        ` · last refresh ✓ ${(scores.generatedAt || '?').slice(0, 16).replace('T', ' ')} UTC` +
        ` · previous ${(state.previous || 'none').slice(0, 12)}`;
      renderSummary();
      renderGuide();
      renderQuality();
      renderStocks();
      renderCrypto();
      renderFunds();
      renderScores();
      renderFavList();
      const legend = $('source-legend');
      const sources = [
        ['ID / Ccy / Category / Sector / Close', 'EGX · IPF · CC0'],
        ['Score / Δ / Flags', 'Computed'],
        ['1y / 3m / Vol / Sharpe / Beta / VaR / CVaR / DD / ADV', 'EGX yfinance · crypto Binance spot'],
      ];
      legend.replaceChildren(...sources.map(([cols, src]) => {
        const span = document.createElement('span');
        span.textContent = `${cols} → ${src}`;
        return span;
      }));
    } catch (error) {
      const note = document.createElement('p');
      note.className = 'note warn';
      note.textContent = `Failed to load reference data: ${error.message}. Serve this folder over HTTP (python -m http.server).`;
      $('score-table').querySelector('tbody').replaceChildren();
      document.querySelector('main').prepend(note);
    }
    $('tabs').addEventListener('click', (e) => {
      const button = e.target.closest('button[data-tab]');
      if (button) switchTab(button.dataset.tab);
    });
    document.querySelectorAll('[data-exp]').forEach((button) => {
      button.addEventListener('click', () => {
        state.expDim = button.dataset.exp;
        document.querySelectorAll('[data-exp]').forEach((b) => {
          b.classList.toggle('active', b.dataset.exp === state.expDim);
        });
        const selected = $('score-select').value;
        const record = state.scores.find((s) => s.t === selected);
        if (record) renderExposure(record);
      });
    });
    $('subtabs').addEventListener('click', (e) => {
      const button = e.target.closest('button[data-sub]');
      if (!button) return;
      document.querySelectorAll('#subtabs button').forEach((b) => {
        b.classList.toggle('active', b.dataset.sub === button.dataset.sub);
      });
      document.querySelectorAll('.subview').forEach((v) => {
        v.classList.toggle('active', v.id === `sub-${button.dataset.sub}`);
      });
    });
    document.querySelectorAll('#stock-table th[data-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.dataset.sort;
        state.stockSort = {
          key,
          dir: state.stockSort.key === key ? -state.stockSort.dir : 1,
        };
        th.setAttribute('aria-sort', state.stockSort.dir > 0 ? 'ascending' : 'descending');
        renderStocks();
      });
    });
    $('stock-quoted-only').addEventListener('change', renderStocks);
    let debounce;
    $('stock-search').addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(renderStocks, 120);
    });
    $('future-form').addEventListener('submit', calculateFuture);
    $('value-form').addEventListener('submit', calculateValue);
    $('score-select').addEventListener('change', () => selectScore($('score-select').value));
    $('score-table').querySelector('tbody').addEventListener('click', (e) => {
      if (e.target.closest('.fav-star')) return;
      const row = e.target.closest('tr[data-ticker]');
      if (row) selectScore(row.dataset.ticker);
    });
    ['score-search', 'score-class', 'score-category', 'score-sector', 'score-sort'].forEach((id) => {
      $(id).addEventListener('input', () => { state.scorePage = 0; renderScores(); });
    });
    const presets = {
      momentum: [40, 30, 20, 10],
      risk: [10, 40, 30, 20],
      lowvol: [20, 20, 20, 40],
      // Capital-preservation lens: no 1y momentum, no performance chasing.
      defense: [0, 35, 40, 25],
    };
    document.querySelectorAll('[data-preset]').forEach((button) => {
      button.addEventListener('click', () => {
        const values = presets[button.dataset.preset];
        if (!values) return;
        ['w1', 'w2', 'w3', 'w4'].forEach((name, i) => {
          $('future-form').elements[name].value = values[i];
        });
        renderScores();
        const current = $('score-select').value;
        const record = state.scores.find((s) => s.t === current);
        if (record) renderExplain(record);
      });
    });
    $('show-excluded').addEventListener('change', () => { renderScores(); writeHash(); });
    $('fav-only')?.addEventListener('change', () => { renderScores(); writeHash(); });
    $('score-view').addEventListener('change', () => {
      state.view = $('score-view').value;
      applyColumns();
      writeHash();
    });
    $('score-export').addEventListener('click', exportCsv);
    $('copy-link').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(location.href);
        toast('Deep link copied');
      } catch {
        toast(`Copy unavailable — ${location.href}`);
      }
    });
    $('copy-ticker').addEventListener('click', async () => {
      const ticker = $('score-select').value;
      if (!ticker) return;
      try {
        await navigator.clipboard.writeText(ticker);
        toast(`${ticker} copied`);
      } catch {
        toast(`Copy unavailable — ${ticker}`);
      }
    });
    $('entities-close').addEventListener('click', () => { $('entities-modal').hidden = true; });
    $('entities-search').addEventListener('input', () => renderEntities($('entities-search').value));
    $('palette-input').addEventListener('input', () => {
      state.paletteIndex = 0;
      renderPalette($('palette-input').value);
    });
    $('score-reset').addEventListener('click', () => {
      $('score-search').value = '';
      $('score-class').value = '';
      $('score-category').value = '';
      $('score-sector').value = '';
      $('score-sort').value = 'cat';
      $('show-excluded').checked = true;
      const favBox = $('fav-only');
      if (favBox) favBox.checked = false;
      ['w1', 'w2', 'w3', 'w4'].forEach((name, i) => {
        $('future-form').elements[name].value = [40, 30, 20, 10][i];
      });
      renderScores();
    });
    ['w1', 'w2', 'w3', 'w4'].forEach((name) => {
      $('future-form').elements[name].addEventListener('change', () => {
        renderScores();
        const current = $('score-select').value;
        const record = state.scores.find((s) => s.t === current);
        if (record) renderExplain(record);
      });
    });
    $('reveal-toggle').addEventListener('click', () => {
      state.reveal = !state.reveal;
      $('reveal-toggle').textContent = `Show entities: ${state.reveal ? 'on' : 'off'}`;
      renderStocks(); renderCrypto(); renderFunds(); renderScores();
      calculateFuture({ preventDefault() {}, target: $('future-form') });
    });
    const revealCell = (cell) => {
      if (!cell) return;
      cell.textContent = cell.dataset.value || '—';
      cell.classList.remove('masked');
      cell.title = '';
      cell.tabIndex = -1;
    };
    // Favourites: star toggles, cost inputs and thesis notes save locally.
    // Delegated so they keep working on re-rendered screener rows and Overview.
    document.addEventListener('click', (e) => {
      const star = e.target.closest('.fav-star');
      if (star) {
        e.preventDefault();
        e.stopPropagation();
        toggleFave(star.dataset.fav);
        return;
      }
      const noteBtn = e.target.closest('.fav-note-btn');
      if (noteBtn) {
        e.preventDefault();
        e.stopPropagation();
        const t = noteBtn.dataset.note;
        state.openNote = state.openNote === t ? null : t;
        renderFavList();
        if (state.openNote) {
          const area = [...$('fav-list').querySelectorAll('textarea[data-thesis]')]
            .find((a) => a.dataset.thesis === t);
          area?.focus();
        }
        return;
      }
      const masked = e.target.closest('td.masked');
      if (masked) revealCell(masked);
    });
    // Save note text without re-rendering so the caret never jumps.
    document.addEventListener('input', (e) => {
      const area = e.target.closest('textarea[data-thesis]');
      if (!area) return;
      e.stopPropagation();
      const t = area.dataset.thesis;
      const theses = loadTheses();
      const text = area.value.trim();
      if (text) theses[t] = area.value;
      else delete theses[t];
      saveTheses(theses);
      const btn = [...document.querySelectorAll('.fav-note-btn')]
        .find((b) => b.dataset.note === t);
      btn?.classList.toggle('has-note', !!text);
    });
    document.addEventListener('change', (e) => {
      const input = e.target.closest('input[data-cost]');
      if (!input) return;
      const costs = loadCosts();
      const value = input.value.trim();
      if (value === '' || !Number.isFinite(Number(value)) || Number(value) < 0) delete costs[input.dataset.cost];
      else costs[input.dataset.cost] = Number(value);
      saveCosts(costs);
      renderFavList();
      toast(value === '' ? 'Cost cleared' : 'Cost saved in this browser');
    });
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        $('palette').hidden = false;
        $('palette-input').value = '';
        state.paletteIndex = 0;
        renderPalette();
        $('palette-input').focus();
        return;
      }
      if (e.key === 'Escape' && !$('entities-modal').hidden) {
        $('entities-modal').hidden = true; return;
      }
      if (!$('palette').hidden) {
        if (e.key === 'Escape') { e.preventDefault(); $('palette').hidden = true; return; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const count = $('palette-results').children.length;
          state.paletteIndex = (state.paletteIndex + (e.key === 'ArrowDown' ? 1 : -1) + count) % Math.max(1, count);
          renderPalette($('palette-input').value);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          const q = $('palette-input').value.trim().toLowerCase();
          const cmd = paletteCommands().filter((c) =>
            !q || c.keys.includes(q) || c.label.toLowerCase().includes(q)
          ).slice(0, 12)[state.paletteIndex];
          if (cmd) runPalette(cmd);
          else if (q.length > 5) { $('palette').hidden = true; nlLookup(q); }
          return;
        }
      }
      const typing = ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName);
      if (!typing && e.key === '/') {
        e.preventDefault();
        $('score-search').focus();
        return;
      }
      if (!typing && (e.key === 'j' || e.key === 'k')) {
        const rows = [...document.querySelectorAll('#score-table tbody tr[data-ticker]')];
        if (!rows.length) return;
        e.preventDefault();
        const current = rows.indexOf(document.activeElement);
        const next = current < 0 ? 0
          : (current + (e.key === 'j' ? 1 : -1) + rows.length) % rows.length;
        rows[next].focus();
        rows[next].scrollIntoView({ block: 'nearest' });
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        if (e.target.closest && e.target.closest('.fav-star')) return;
        const masked = e.target.closest && e.target.closest('td.masked');
        if (masked) { e.preventDefault(); revealCell(masked); return; }
        const row = e.target.closest && e.target.closest('tr[data-ticker]');
        if (row) { e.preventDefault(); selectScore(row.dataset.ticker); }
      }
      if (e.key === 'Escape' && document.activeElement && document.activeElement.blur) {
        document.activeElement.blur();
        $('score-select').focus();
      }
    });
    parseHash();
    writeHash();
    calculateValue(new Event('submit', { cancelable: true }));
  }

  document.addEventListener('DOMContentLoaded', main);
})();
