/* Preview-only layer: daily brief + app-shell behaviour. Existing app.js is
   untouched and still owns every screener view, filter and keyboard command. */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const fmt = (n, d = 2) => n == null || Number.isNaN(n)
    ? '—' : new Intl.NumberFormat('en-US', { maximumFractionDigits: d }).format(n);
  const signed = (n, d = 2) => n == null || Number.isNaN(n)
    ? '—' : `${n > 0 ? '+' : ''}${fmt(n, d)}`;
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    return node;
  };
  const revealed = () => ($('reveal-toggle')?.textContent || '').includes('on');

  function interactive(node, label, data = {}) {
    node.tabIndex = 0;
    node.setAttribute('role', 'button');
    node.setAttribute('aria-label', label);
    Object.entries(data).forEach(([key, value]) => {
      if (value != null) node.dataset[key] = String(value);
    });
    return node;
  }

  let brief = null;

  function maskCell(rec) {
    const span = el('span', 'mask-value', '••••');
    span.dataset.value = rec.ticker
      ? `${rec.ticker} · ${rec.name || ''}`
      : (rec.id || '—');
    span.title = 'click to reveal the identifier';
    if (revealed()) {
      span.textContent = span.dataset.value;
      span.classList.add('revealed');
    }
    return span;
  }

  function renderKpis() {
    if (!brief) return;
    const entry = brief.entries[0];
    const c = entry.counts || {};
    const items = [
      ['Universe', c.universe, 'instruments in snapshot', 'universe'],
      ['Screened out', c.excluded, 'illiquid / outlier / stale', 'excluded'],
      ['Notable moves', entry.breadth?.notable, 'over 2 points vs previous', 'notable'],
      ['Categories', Object.keys(c.by_category || {}).length, 'taxonomy screens', 'categories'],
    ];
    const frag = document.createDocumentFragment();
    items.forEach(([label, value, sub, key]) => {
      const card = interactive(el('div', 'kpi'), `${label}: ${fmt(value, 0)}. ${sub}`, { kpi: key });
      card.append(el('b', '', fmt(value, 0)), el('span', '', label), el('small', '', sub));
      frag.appendChild(card);
    });
    $('brief-kpis').replaceChildren(frag);
  }

  function renderMovers() {
    if (!brief) return;
    const rows = brief.entries[0].movers || [];
    const frag = document.createDocumentFragment();
    if (!rows.length) {
      frag.appendChild(el('p', 'empty', 'No ranked instruments in this snapshot.'));
    }
    rows.forEach((r, i) => {
      const row = interactive(
        el('div', 'mover-row'),
        `Open in screener — ${r.ticker || r.id}, score ${fmt(r.score, 1)}, change ${signed(r.delta)}`,
        { asset: r.ticker },
      );
      const rank = el('span', 'row-num', String(i + 1).padStart(2, '0'));
      const who = el('span', 'row-who');
      who.appendChild(maskCell(r));
      who.appendChild(el('small', 'row-name', r.category || ''));
      const delta = el('span', `row-delta ${(r.delta || 0) > 0 ? 'up' : (r.delta || 0) < 0 ? 'down' : ''}`,
        signed(r.delta));
      const score = el('span', 'row-score', fmt(r.score, 1));
      row.append(rank, who, delta, score);
      frag.appendChild(row);
    });
    $('mover-list').replaceChildren(frag);
  }

  function renderLeaders() {
    if (!brief) return;
    const data = brief.entries[0].subclass_scores || { shown: [] };
    const frag = document.createDocumentFragment();
    data.shown.forEach((r, i) => {
      const rec = { ticker: r.top_ticker, name: r.top_name, id: r.top_id };
      const row = interactive(
        el('div', 'leader-row'),
        `Open in screener — ${r.top_ticker || r.top_id}, best in ${r.name}, global percentile ${fmt(r.top_gp, 1)}`,
        { asset: r.top_ticker },
      );
      row.appendChild(el('span', `medal m${i + 1}`, String(i + 1)));
      const who = el('span', 'row-who');
      who.appendChild(maskCell(rec));
      who.appendChild(el('small', 'row-name', `${r.name} · ${r.count} ranked`));
      const bar = el('span', 'leader-bar');
      const fill = el('i');
      fill.style.width = `${Math.max(0, Math.min(100, r.top_gp || 0))}%`;
      bar.appendChild(fill);
      row.append(who, bar, el('span', 'row-score', fmt(r.top_gp, 1)));
      frag.appendChild(row);
    });
    $('leader-list').replaceChildren(frag);
  }

  function renderScoreRanks() {
    if (!brief) return;
    const entry = brief.entries[0];
    const groups = [
      ['category-scores', 'category_scores', 'cat-score-note', ''],
      ['sector-scores', 'sector_scores', 'sec-score-note', ' · EGX equity sectors'],
    ];
    groups.forEach(([target, key, noteId, extra]) => {
      const data = entry[key] || { shown: [], total: 0 };
      $(noteId).textContent =
        `${data.shown.length} of ${data.total} · median global pct${extra}`;
      const frag = document.createDocumentFragment();
      data.shown.forEach((item, i) => {
        const isSector = key === 'sector_scores';
        const row = interactive(
          el('div', 'leader-row'),
          `Filter screener by ${isSector ? 'sector' : 'category'} ${item.name} — median global percentile ${fmt(item.median_gp, 1)}`,
          isSector ? { se: item.name } : { cat: item.name },
        );
        row.appendChild(el('span', `medal m${i + 1}`, String(i + 1)));
        const who = el('span', 'row-who');
        who.appendChild(el('b', '', item.name));
        who.appendChild(el('small', 'row-name',
          `${item.count} ranked · best ${item.top_ticker || item.top_id || '—'} ${fmt(item.top_gp, 1)}`));
        const bar = el('span', 'leader-bar');
        const fill = el('i');
        fill.style.width = `${Math.max(0, Math.min(100, item.median_gp))}%`;
        bar.appendChild(fill);
        row.append(who, bar, el('span', 'row-score', fmt(item.median_gp, 1)));
        frag.appendChild(row);
      });
      $(target).replaceChildren(frag);
    });
  }

  function renderBreadth() {
    if (!brief) return;
    const entry = brief.entries[0];
    const b = entry.breadth || {};
    const note = `${b.up ?? 0} up · ${b.down ?? 0} down · ${b.flat ?? 0} flat`;
    $('breadth-note').textContent = note;
    const counts = entry.counts?.by_category || {};
    const max = Math.max(1, ...Object.values(counts));
    const frag = document.createDocumentFragment();
    Object.entries(counts).sort((a, b2) => b2[1] - a[1]).forEach(([name, count]) => {
      const bar = interactive(el('div', 'bar'), `Filter screener by category ${name}`, { cat: name });
      bar.appendChild(el('span', '', name));
      const track = el('span', 'track');
      const fill = el('i', 'fill');
      fill.style.width = `${(count / max) * 100}%`;
      track.appendChild(fill);
      bar.append(track, el('span', 'bar-count', fmt(count, 0)));
      frag.appendChild(bar);
    });
    const daily = el('div', 'breadth-daily');
    daily.append(
      el('span', 'up', `▲ ${b.up ?? 0} up`),
      el('span', 'down', `▼ ${b.down ?? 0} down`),
      el('span', 'muted', 'score vs previous snapshot'),
    );
    frag.appendChild(daily);
    $('breadth-bars').replaceChildren(frag);
  }

  function renderHealth() {
    if (!brief) return;
    const entry = brief.entries[0];
    const date = entry.date || '';
    const days = date ? Math.max(0, Math.floor((Date.now() - new Date(`${date}T00:00:00Z`)) / 86400000)) : null;
    const items = [
      ['Snapshot', date || '—'],
      ['Hash-bound', entry.hash_bound ? '✓ verified' : 'unverified'],
      ['Data age', days == null ? '—' : `${days} day${days === 1 ? '' : 's'}`],
      ['Refresh', 'weekly · Mon 06:00 UTC'],
      ['Scope', 'screen only · no advice'],
      ...(entry.price_feed ? [['Feed', 'EGX yfinance · crypto Binance spot']] : []),
    ];
    const frag = document.createDocumentFragment();
    items.forEach(([label, value]) => {
      const row = el('div', 'health-row');
      row.append(el('span', '', label), el('b', '', value));
      frag.appendChild(row);
    });
    const register = el('div', 'health-row');
    const link = el('button', 'ghost', 'FRA register');
    link.title = 'Open the public licensed-entities register';
    link.onclick = () => document.querySelector('#summary .metric.clickable')?.click();
    register.append(el('span', '', 'Register'), link);
    frag.appendChild(register);
    $('health-list').replaceChildren(frag);
  }

  function renderTimeline() {
    if (!brief) return;
    const frag = document.createDocumentFragment();
    brief.entries.forEach((entry) => {
      const item = el('div', 'timeline-item');
      const dot = el('i');
      const body = el('div', 'timeline-body');
      const c = entry.counts || {};
      body.appendChild(el('b', '', entry.date || 'undated'));
      body.appendChild(el('p', '',
        `${c.ranked ?? '—'} ranked / ${c.universe ?? '—'} · ${entry.breadth?.up ?? 0} up · ${entry.breadth?.down ?? 0} down`));
      const digestRow = el('div', 'timeline-digest');
      digestRow.appendChild(el('small', '', `snapshot ${(entry.digest || '').slice(0, 12)}`));
      const copy = interactive(
        el('button', 'ghost', 'copy digest'), 'Copy snapshot digest', { copy: entry.digest || '' },
      );
      digestRow.appendChild(copy);
      body.appendChild(digestRow);
      item.append(dot, body);
      frag.appendChild(item);
    });
    const note = el('p', 'timeline-note', brief.cadence || '');
    frag.appendChild(note);
    $('timeline').replaceChildren(frag);
  }

  function renderBrief() {
    if (!brief) return;
    const entry = brief.entries[0];
    const c = entry.counts || {};
    $('hero-headline').textContent = entry.headline || 'Latest snapshot';
    $('hero-meta').textContent =
      `${(entry.generated_at || '').slice(0, 16).replace('T', ' ')} UTC · digest ${(entry.digest || '').slice(0, 12)}`;
    $('hero-ranked').textContent = fmt(c.ranked, 0);
    $('hero-total').textContent = fmt(c.universe, 0);
    $('brief-date').textContent = entry.date || '—';
    $('side-digest').textContent = `snapshot ${(entry.digest || '').slice(0, 10)}`;
    const ageDays = entry.date
      ? Math.max(0, Math.floor((Date.now() - new Date(`${entry.date}T00:00:00Z`)) / 86400000))
      : null;
    const chip = $('freshness-chip');
    chip.textContent = ageDays == null ? 'data —' : `data ${ageDays}d old`;
    chip.classList.toggle('stale', ageDays != null && ageDays > 7);
    chip.title = `Snapshot ${entry.date || 'unknown'} · refresh weekly · staleness threshold 7 days`;
    renderKpis();
    renderMovers();
    renderLeaders();
    renderScoreRanks();
    renderBreadth();
    renderHealth();
    renderTimeline();
  }

  async function load(name) {
    const response = await fetch(`data/${name}.json`);
    if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
    return response.json();
  }

  const LABELS = {
    overview: ['Overview', 'Daily brief', 'Live Snapshot'],
    stocks: ['Stocks', 'EGX equity screen', 'Live Snapshot'],
    crypto: ['Crypto', 'Digital-asset screen', 'Live Snapshot'],
    future: ['Screener', 'Score · reference · scenarios', 'Live Snapshot'],
  };
  // Stocks/Crypto are class filters on the same screener, not separate views.
  const CLASS_TABS = { stocks: 'EQUITY', crypto: 'CRYPTO' };

  async function main() {
    const a11y = {
      'palette-open': ['aria-label', 'Open command palette (Ctrl or ⌘ + K)'],
      'reveal-toggle': ['aria-pressed', 'false'],
      'copy-ticker': ['aria-label', 'Copy selected ticker'],
      'copy-link': ['aria-label', 'Copy deep link to this screen'],
      'palette': ['role', 'dialog'],
      'palette-input': ['aria-label', 'Type a command'],
      'entities-modal': ['role', 'dialog'],
      'entities-search': ['aria-label', 'Filter licensed entities'],
    };
    Object.entries(a11y).forEach(([id, [attr, value]]) => $(id)?.setAttribute(attr, value));
    $('palette')?.setAttribute('aria-modal', 'true');
    $('entities-modal')?.setAttribute('aria-modal', 'true');
    $('toast')?.setAttribute('role', 'status');
    $('toast')?.setAttribute('aria-live', 'polite');

    document.addEventListener('click', (e) => {
      const mask = e.target.closest('.mask-value');
      if (mask && !mask.classList.contains('revealed')) {
        mask.textContent = mask.dataset.value || '—';
        mask.classList.add('revealed');
        mask.title = '';
      }
    });

    const setTabMeta = (name) => {
      const [crumb, sub, pill] = LABELS[name] || ['Overview', '', 'Live Snapshot'];
      $('crumb').textContent = crumb;
      $('top-sub').textContent = sub;
      $('tab-pill').textContent = pill;
      $('workspace').dataset.tab = name;
      $('tabs').querySelectorAll('button').forEach((b) => {
        b.setAttribute('aria-current', b.dataset.tab === name ? 'page' : 'false');
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const activateTab = (name) => {
      const button = $('tabs').querySelector(`button[data-tab="${name}"]`);
      if (button) button.click();
      setTabMeta(name);
    };

    const openSubtab = (name) => {
      $('subtabs').querySelector(`button[data-sub="${name}"]`)?.click();
    };

    const selectReference = (name) => {
      openSubtab('reference');
      $('reference-tabs').querySelector(`button[data-ref="${name}"]`)?.click();
    };

    const openClassView = (name, cls) => {
      $('tabs').querySelector('button[data-tab="future"]')?.click();
      setTabMeta(name);
      $('tabs').querySelectorAll('button').forEach((b) => {
        b.classList.toggle('active', b.dataset.tab === name);
      });
      openSubtab('screen');
      applyControl('score-class', cls);
    };

    const applyControl = (id, value, event = 'input') => {
      const node = $(id);
      if (!node) return;
      node.value = value;
      node.dispatchEvent(new Event(event, { bubbles: true }));
    };

    const setCheck = (id, value) => {
      const node = $(id);
      if (!node) return;
      node.checked = value;
      node.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const follow = (node) => {
      const d = node.dataset;
      if (d.copy) {
        navigator.clipboard?.writeText(d.copy).then(() => {
          node.textContent = 'copied ✓';
          setTimeout(() => { node.textContent = 'copy digest'; }, 1500);
        }).catch(() => { node.textContent = 'copy unavailable'; });
        return;
      }
      if (d.kpi === 'notable') {
        $('mover-list').scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (d.kpi === 'categories') {
        $('category-scores').scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      activateTab('future');
      openSubtab('screen');
      if (d.asset) {
        applyControl('score-search', d.asset);
        setTimeout(() => {
          const row = [...document.querySelectorAll('#score-table tbody tr[data-ticker]')]
            .find((tr) => tr.dataset.ticker === d.asset);
          row?.click();
        }, 0);
      } else if (d.cat) {
        applyControl('score-category', d.cat);
      } else if (d.se) {
        applyControl('score-class', 'EQUITY');
        applyControl('score-sector', d.se);
      } else if (d.kpi === 'excluded') {
        $('show-excluded').checked = true;
        $('show-excluded').dispatchEvent(new Event('change', { bubbles: true }));
      } else if (d.kpi === 'universe') {
        applyControl('score-search', '');
        applyControl('score-category', '');
        applyControl('score-sector', '');
        $('show-excluded').checked = true;
        $('show-excluded').dispatchEvent(new Event('change', { bubbles: true }));
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const ACTION = '[data-asset],[data-cat],[data-se],[data-kpi],[data-copy]';
    document.addEventListener('click', (e) => {
      if (e.target.closest('.mask-value')) return; // ID reveal owns this click
      if (e.target.closest('.fav-star') || e.target.closest('.fav-cost')
          || e.target.closest('.fav-note-btn') || e.target.closest('.fav-note')) return;
      const node = e.target.closest(ACTION);
      if (node) follow(node);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target.closest('.fav-star') || e.target.closest('.fav-cost')
          || e.target.closest('.fav-note-btn') || e.target.closest('.fav-note')) return;
      const node = e.target.closest(ACTION);
      if (!node || node.tagName === 'BUTTON') return;
      e.preventDefault();
      follow(node);
    });

    $('tabs').addEventListener('click', (e) => {
      const button = e.target.closest('button[data-tab]');
      if (!button) return;
      if (button.dataset.class) openClassView(button.dataset.tab, button.dataset.class);
      else setTabMeta(button.dataset.tab);
    });

    $('view-overview').addEventListener('click', (e) => {
      const tile = e.target.closest('[data-quick]');
      if (!tile) return;
      const name = tile.dataset.quick;
      if (name === 'favourites') {
        activateTab('future');
        openSubtab('screen');
        setCheck('fav-only', true);
        return;
      }
      if (CLASS_TABS[name]) openClassView(name, CLASS_TABS[name]);
      else { activateTab('future'); setTabMeta('future'); }
    });

    $('reference-tabs').addEventListener('click', (e) => {
      const button = e.target.closest('button[data-ref]');
      if (!button) return;
      $('reference-tabs').querySelectorAll('button').forEach((b) => {
        b.classList.toggle('active', b === button);
        b.setAttribute('aria-pressed', b === button ? 'true' : 'false');
      });
      document.querySelectorAll('.ref-view').forEach((v) => {
        v.classList.toggle('active', v.id === `view-${button.dataset.ref}`);
      });
    });

    const runDecision = (action) => {
      if (action === 'movers') {
        $('mover-list').scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      activateTab('future');
      if (action === 'ranked') {
        $('show-excluded').checked = false;
        $('show-excluded').dispatchEvent(new Event('change', { bubbles: true }));
        $('score-sort').value = 'gp';
        $('score-sort').dispatchEvent(new Event('input', { bubbles: true }));
        openSubtab('screen');
      } else if (action === 'scenario') {
        openSubtab('stress');
      } else if (action === 'risk') {
        openSubtab('risk');
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    $('decision-grid').addEventListener('click', (e) => {
      const button = e.target.closest('button[data-decision]');
      if (button) runDecision(button.dataset.decision);
    });

    // Preview deep links: ?tab=future, ?tab=stocks (old links open Reference).
    // Wait until app.js has loaded data and attached its listeners.
    const params = new URLSearchParams(location.search);
    const asked = params.get('tab');
    const askedDecision = params.get('decision');
    const qCat = params.get('cat');
    const qSector = params.get('sector');
    const qAsset = params.get('asset');
    const qQuick = params.get('quick');
    const classTarget = CLASS_TABS[asked];
    const refTarget = asked === 'funds' ? 'funds' : null;
    const requested = classTarget || refTarget ? null : asked;
    const waitForApp = (tries = 0) => {
      if ($('score-select') && $('score-select').options.length > 0) {
        const legend = $('source-legend');
        if (legend && !legend.querySelector('.scroll-hint')) {
          legend.appendChild(el('span', 'scroll-hint', '22 columns → scroll for more'));
        }
        if (classTarget) openClassView(asked, classTarget);
        else if (requested && LABELS[requested]) activateTab(requested);
        if (refTarget) { activateTab('future'); selectReference(refTarget); }
        if (askedDecision) runDecision(askedDecision);
        if (qCat) follow({ dataset: { cat: qCat } });
        else if (qSector) follow({ dataset: { se: qSector } });
        else if (qAsset) follow({ dataset: { asset: qAsset } });
        if (qQuick && CLASS_TABS[qQuick]) openClassView(qQuick, CLASS_TABS[qQuick]);
        else if (qQuick === 'future') { activateTab('future'); setTabMeta('future'); }
        else if (qQuick === 'favourites') {
          activateTab('future'); openSubtab('screen'); setCheck('fav-only', true);
        }
      } else if (tries < 100) {
        setTimeout(() => waitForApp(tries + 1), 100);
      }
    };
    if ((requested && LABELS[requested]) || classTarget || refTarget
        || askedDecision || qCat || qSector || qAsset || qQuick) waitForApp();

    $('palette-open').addEventListener('click', () => {
      document.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'k', metaKey: true, bubbles: true, cancelable: true,
      }));
      $('palette-input')?.focus();
    });

    $('reveal-toggle').addEventListener('click', () => {
      $('reveal-toggle').setAttribute('aria-pressed', revealed() ? 'true' : 'false');
      setTimeout(renderBrief, 0);
    });

    const sortable = { 1: 'rank', 3: 'score', 5: 'gp', 6: 'up', 9: 'cat', 10: 'se', 11: 'y', 12: 'q', 13: 'v', 14: 'h' };
    document.querySelectorAll('#score-table thead th').forEach((th, i) => {
      const key = sortable[i + 1];
      if (!key) return;
      th.tabIndex = 0;
      th.setAttribute('role', 'button');
      th.setAttribute('aria-label', `Sort by ${th.textContent.trim()}`);
      const sort = () => {
        applyControl('score-sort', key);
        th.parentElement.querySelectorAll('th').forEach((other) => {
          other.setAttribute('aria-sort', other === th ? 'descending' : 'none');
        });
      };
      th.addEventListener('click', sort);
      th.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sort(); }
      });
    });

    $('subtabs').addEventListener('click', () => {
      setTimeout(() => {
        $('subtabs').querySelectorAll('button').forEach((b) => {
          b.setAttribute('aria-selected', b.classList.contains('active') ? 'true' : 'false');
        });
      }, 0);
    });

    try {
      brief = await load('daily');
      renderBrief();
    } catch (error) {
      $('hero-headline').textContent = 'Daily brief unavailable';
      $('hero-meta').textContent = `Run scripts/build_daily_summary.py first (${error.message}).`;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', main);
  } else {
    main();
  }
})();
