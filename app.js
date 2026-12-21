(() => {
  'use strict';

  const DATA = window.DSE_DATA;
  if (!DATA) return;

  const LETTERS = ['A', 'B', 'C', 'D'];
  const STORE_KEY = 'dse12-mobile-progress-v1';
  const TYPE_LABELS = {
    word: '文言字詞',
    sentence: '句式與語譯',
    content: '內容理解',
    craft: '寫作手法',
    theme: '主旨感悟',
    apply: '比較與應用',
  };
  const STATUS_LABELS = {
    unanswered: '未答',
    correct: '答對',
    wrong: '答錯',
    corrected: '已訂正',
  };
  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = value => String(value).replace(/[&<>"']/g, character => ESCAPES[character]);

  const UNIT_BY_ID = new Map(DATA.units.map(unit => [unit.id, unit]));
  const ALL_YEARS = Array.from(new Set(DATA.index.map(row => row.year))).sort((a, b) => a - b);
  const TOTAL_QUESTIONS = DATA.questions.length;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function hashSeed(text) {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function mulberry32(seed) {
    let value = seed;
    return function random() {
      value |= 0;
      value = (value + 0x6d2b79f5) | 0;
      let mixed = Math.imul(value ^ (value >>> 15), 1 | value);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Keep the correct answer position balanced, while keeping each question stable across reloads.
  function shuffleOptions(question) {
    const indices = question.options.map((_, index) => index);
    const random = mulberry32(hashSeed(question.id));
    for (let index = indices.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(random() * (index + 1));
      [indices[index], indices[swapIndex]] = [indices[swapIndex], indices[index]];
    }
    return {
      ...question,
      options: indices.map(index => question.options[index]),
      answer: indices.indexOf(question.answer),
    };
  }

  const QUESTIONS = DATA.questions.map(shuffleOptions);
  const QUESTION_BY_ID = new Map(QUESTIONS.map(question => [question.id, question]));
  const INDEX_KEYS = new Set(DATA.index.map(row => row.year + '|' + row.q));
  const INDEX_TO_QUESTION = new Map();
  for (const question of QUESTIONS) {
    for (const ref of question.examRefs || []) {
      const yearMatch = ref.match(/^(\d{4})/);
      if (!yearMatch) continue;
      for (const match of ref.matchAll(/第([^第題]+)題/g)) {
        const key = yearMatch[1] + '|' + match[1];
        if (INDEX_KEYS.has(key) && !INDEX_TO_QUESTION.has(key)) {
          INDEX_TO_QUESTION.set(key, question.id);
        }
      }
    }
  }

  const el = id => document.getElementById(id);
  const els = {
    tabIndex: el('tabIndex'),
    tabMc: el('tabMc'),
    panelIndex: el('panelIndex'),
    panelMc: el('panelMc'),
    headProgress: el('headProgress'),
    offlineBanner: el('offlineBanner'),
    installBtn: el('installBtn'),
    iosInstallHint: el('iosInstallHint'),
    indexYear: el('indexYear'),
    indexUnit: el('indexUnit'),
    indexCount: el('indexCount'),
    indexReset: el('indexReset'),
    indexList: el('indexList'),
    indexEmpty: el('indexEmpty'),
    indexEmptyReset: el('indexEmptyReset'),
    mcUnit: el('mcUnit'),
    mcType: el('mcType'),
    mcCount: el('mcCount'),
    wrongOnly: el('wrongOnly'),
    wrongCountInline: el('wrongCountInline'),
    mcReset: el('mcReset'),
    qnavRow: el('qnavRow'),
    qnav: el('qnav'),
    questionCard: el('questionCard'),
    mcEmpty: el('mcEmpty'),
    mcEmptyTitle: el('mcEmptyTitle'),
    mcEmptyText: el('mcEmptyText'),
    mcEmptyReset: el('mcEmptyReset'),
    progressAnswered: el('progressAnswered'),
    progressBar: el('progressBar'),
    progressFill: el('progressFill'),
    statAnswered: el('statAnswered'),
    statAccuracy: el('statAccuracy'),
    statWrong: el('statWrong'),
    clearProgress: el('clearProgress'),
    clearDialog: el('clearDialog'),
    clearCancel: el('clearCancel'),
    clearConfirm: el('clearConfirm'),
    toast: el('toast'),
  };

  const state = {
    tab: location.hash === '#mc' ? 'mc' : 'index',
    indexYear: 'all',
    indexUnit: 'all',
    mcUnit: 'all',
    mcType: 'all',
    wrongOnly: false,
    currentId: null,
    selected: null,
    redoId: null,
  };

  let storageWarned = false;
  let toastTimer = null;
  let deferredInstallPrompt = null;

  function loadAnswers() {
    const clean = {};
    try {
      const raw = window.localStorage.getItem(STORE_KEY);
      if (!raw) return clean;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== 1 || !parsed.answers || typeof parsed.answers !== 'object') return clean;
      for (const id of Object.keys(parsed.answers)) {
        const question = QUESTION_BY_ID.get(id);
        if (!question) continue;
        const stored = parsed.answers[id];
        const selected = Number(stored && stored.selected);
        if (!Number.isInteger(selected) || selected < 0 || selected >= question.options.length) continue;
        const correct = selected === question.answer;
        clean[id] = {
          selected,
          correct,
          attempts: Math.max(1, Number(stored && stored.attempts) || 1),
          everWrong: Boolean(stored && stored.everWrong) || !correct,
          at: Number(stored && stored.at) || 0,
        };
      }
    } catch (_) {
      return clean;
    }
    return clean;
  }

  let answers = loadAnswers();

  function saveAnswers() {
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify({ version: 1, answers }));
    } catch (_) {
      if (!storageWarned) {
        storageWarned = true;
        showToast('未能儲存進度；關閉頁面後可能唔會保留');
      }
    }
  }

  function showToast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => els.toast.classList.remove('show'), 2400);
  }

  function workLabelFor(item) {
    const names = (item.units || []).map(unitId => {
      const unit = UNIT_BY_ID.get(unitId);
      return unit ? unit.name : unitId;
    });
    if (item.work) {
      if (names.length === 1 && item.work !== names[0] && !item.work.includes(names[0])) {
        return item.work + '（' + names[0] + '）';
      }
      return item.work;
    }
    if (names.length === 1) return names[0];
    return names.map(name => '《' + name + '》').join(' × ');
  }

  function statusFor(record) {
    if (!record) return 'unanswered';
    if (!record.correct) return 'wrong';
    return record.everWrong ? 'corrected' : 'correct';
  }

  function addStaticOptions(select, allLabel, options) {
    select.replaceChildren();
    const all = document.createElement('option');
    all.value = 'all';
    all.textContent = allLabel;
    select.appendChild(all);
    for (const option of options) {
      const node = document.createElement('option');
      node.value = option.value;
      node.textContent = option.label;
      select.appendChild(node);
    }
  }

  function populateFilters() {
    addStaticOptions(els.indexYear, '全部年份', ALL_YEARS.map(year => ({ value: String(year), label: String(year) })));
    addStaticOptions(els.mcUnit, '全部篇章', DATA.units.map(unit => ({ value: unit.id, label: unit.name })));
    addStaticOptions(els.indexUnit, '全部篇章', DATA.units.map(unit => ({ value: unit.id, label: unit.name })));
    addStaticOptions(els.mcType, '全部題型', DATA.types.map(type => ({ value: type, label: TYPE_LABELS[type] || type })));
  }

  function filteredIndex() {
    return DATA.index.filter(row => {
      if (state.indexYear !== 'all' && row.year !== Number(state.indexYear)) return false;
      if (state.indexUnit !== 'all' && !row.units.includes(state.indexUnit)) return false;
      return true;
    });
  }

  function indexCardHtml(row) {
    const source = DATA.sources[String(row.year)] || {};
    const title = (source.title || '考評局官方資料') + '（在新分頁開啟）';
    const key = row.year + '|' + row.q;
    const practiceButton = INDEX_TO_QUESTION.has(key)
      ? '<button class="index-practice" type="button" data-practice="' + esc(key) + '" aria-label="做 ' + row.year + ' 年第 ' + esc(row.q) + ' 題考點 MC">做呢條考點 MC <span aria-hidden="true">→</span></button>'
      : '';
    return '<article class="index-card">' +
      '<div class="index-top">' +
        '<span class="year-badge">' + row.year + '</span>' +
        '<span class="q-label">第 ' + esc(row.q) + ' 題</span>' +
      '</div>' +
      '<h3 class="index-work">' + esc(workLabelFor(row)) + '</h3>' +
      '<p class="index-focus">' + esc(row.focus) + '</p>' +
      '<div class="index-actions">' +
      '<a class="index-source" href="' + esc(source.url || '#') + '" target="_blank" rel="noopener noreferrer" title="' + esc(title) + '">' +
        '官方 PDF（' + row.year + '）' +
        '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 3.5h6v6M12.5 3.5 6 10"/></svg>' +
      '</a>' +
      practiceButton +
      '</div>' +
    '</article>';
  }

  function renderIndex() {
    els.indexYear.value = state.indexYear;
    els.indexUnit.value = state.indexUnit;
    const rows = filteredIndex();
    const hasFilters = state.indexYear !== 'all' || state.indexUnit !== 'all';
    els.indexCount.textContent = '顯示 ' + rows.length + ' / ' + DATA.index.length + ' 條索引';
    els.indexReset.hidden = !hasFilters;
    els.indexList.hidden = rows.length === 0;
    els.indexEmpty.hidden = rows.length > 0;
    els.indexList.innerHTML = rows.map(indexCardHtml).join('');
  }

  function resetIndexFilters() {
    state.indexYear = 'all';
    state.indexUnit = 'all';
    renderIndex();
  }

  function filteredMc() {
    return QUESTIONS.filter(question => {
      if (state.mcUnit !== 'all' && !question.units.includes(state.mcUnit)) return false;
      if (state.mcType !== 'all' && question.type !== state.mcType) return false;
      if (state.wrongOnly) {
        const record = answers[question.id];
        if (!record || !record.everWrong) return false;
      }
      return true;
    });
  }

  function ensureCurrent(list) {
    if (!list.length) {
      state.currentId = null;
      return null;
    }
    const exists = list.some(question => question.id === state.currentId);
    if (!exists) {
      state.currentId = list[0].id;
      state.selected = null;
      state.redoId = null;
    }
    return list.find(question => question.id === state.currentId);
  }

  function resetMcFilters() {
    state.mcUnit = 'all';
    state.mcType = 'all';
    state.wrongOnly = false;
    state.currentId = null;
    state.selected = null;
    state.redoId = null;
    els.mcUnit.value = 'all';
    els.mcType.value = 'all';
    els.wrongOnly.checked = false;
    renderMc();
  }

  function updateProgress() {
    const ids = Object.keys(answers).filter(id => QUESTION_BY_ID.has(id));
    const answered = ids.length;
    const correct = ids.reduce((count, id) => count + (answers[id].correct ? 1 : 0), 0);
    const wrong = ids.reduce((count, id) => count + (answers[id].everWrong ? 1 : 0), 0);
    const accuracy = answered ? Math.round((correct / answered) * 100) + '%' : '—';

    els.progressAnswered.textContent = String(answered);
    els.statAnswered.textContent = String(answered);
    els.statAccuracy.textContent = accuracy;
    els.statWrong.textContent = String(wrong);
    els.wrongCountInline.textContent = String(wrong);
    els.headProgress.textContent = answered + ' / ' + TOTAL_QUESTIONS;
    els.progressFill.style.width = (answered / TOTAL_QUESTIONS * 100) + '%';
    els.progressBar.setAttribute('aria-valuenow', String(answered));
    els.progressBar.setAttribute('aria-valuemax', String(TOTAL_QUESTIONS));
    els.clearProgress.disabled = answered === 0;
  }

  function renderQNav(list) {
    els.qnav.innerHTML = list.map((question, index) => {
      const status = statusFor(answers[question.id]);
      const current = question.id === state.currentId ? ' aria-current="true"' : '';
      return '<button class="qnav-btn" type="button" data-qnav="' + esc(question.id) + '" data-status="' + status + '" aria-label="第 ' + (index + 1) + ' 題，' + STATUS_LABELS[status] + '"' + current + '>' + (index + 1) + '</button>';
    }).join('');
    const active = els.qnav.querySelector('[aria-current="true"]');
    if (active) {
      window.requestAnimationFrame(() => {
        const target = Math.max(0, active.offsetLeft - (els.qnav.clientWidth - active.offsetWidth) / 2);
        els.qnav.scrollTo({ left: target, behavior: reduceMotion ? 'auto' : 'smooth' });
      });
    }
  }

  function questionHtml(question, list) {
    const currentIndex = list.findIndex(item => item.id === question.id);
    const record = answers[question.id] || null;
    const reviewing = Boolean(record) && state.redoId !== question.id;
    const chosen = reviewing ? record.selected : state.selected;
    const typeLabel = TYPE_LABELS[question.type] || question.type;
    const refs = (question.examRefs || []).map(ref => '<span class="exam-ref">' + esc(ref) + '</span>').join('');

    const optionsHtml = question.options.map((option, index) => {
      let visualClass = '';
      let tag = '';
      if (reviewing && record) {
        if (index === question.answer) {
          visualClass = ' is-correct';
          tag = '<span class="option-tag correct">正確答案</span>';
        } else if (index === record.selected) {
          visualClass = ' is-wrong';
          tag = '<span class="option-tag wrong">你的答案</span>';
        } else {
          visualClass = ' is-dim';
        }
      }
      const checked = chosen === index ? 'true' : 'false';
      const disabled = reviewing ? ' disabled' : '';
      return '<button class="option' + visualClass + '" type="button" role="radio" aria-checked="' + checked + '" data-option="' + index + '"' + disabled + '>' +
        '<span class="option-letter" aria-hidden="true">' + LETTERS[index] + '</span>' +
        '<span class="option-text">' + esc(option) + '</span>' +
        tag +
      '</button>';
    }).join('');

    let resultHtml = '';
    if (reviewing && record) {
      const good = record.correct;
      const feedback = good
        ? (record.everWrong ? '答對了！呢題已由錯題本訂正。' : '答對了！')
        : '答錯了，已加入錯題本。';
      const correctAnswer = LETTERS[question.answer] + '. ' + question.options[question.answer];
      const selectedAnswer = LETTERS[record.selected] + '. ' + question.options[record.selected];
      resultHtml = '<section class="result" aria-label="答案與解釋">' +
        '<p class="result-banner ' + (good ? 'good' : 'bad') + '" tabindex="-1">' +
          '<span class="result-icon" aria-hidden="true">' + (good ? '✓' : '✕') + '</span>' +
          '<span>' + feedback + '</span>' +
        '</p>' +
        '<div class="answer-compare">' +
          '<p class="answer-row correct-answer"><span class="answer-label">正確答案</span><strong>' + esc(correctAnswer) + '</strong></p>' +
          (good ? '' : '<p class="answer-row your-answer"><span class="answer-label">你的答案</span><strong>' + esc(selectedAnswer) + '</strong></p>') +
        '</div>' +
        '<div class="basis-box">' +
          '<p class="detail-label">原文依據</p>' +
          '<p class="basis-text">' + esc(question.basis) + '</p>' +
        '</div>' +
        '<p class="detail-label">解釋</p>' +
        '<p class="explanation-text">' + esc(question.explanation) + '</p>' +
        (refs ? '<div class="exam-ref-row"><span class="exam-ref-label">相關真題考點</span>' + refs + '</div>' : '') +
      '</section>';
    }

    let primaryAction;
    if (reviewing) {
      primaryAction = '<button class="btn btn-secondary" id="redoBtn" type="button">重做本題</button>';
    } else {
      primaryAction = '<button class="btn btn-primary" id="submitBtn" type="button"' + (state.selected === null ? ' disabled' : '') + '>核對答案</button>';
    }

    return '<div class="q-head">' +
        '<span class="type-badge">' + esc(typeLabel) + '</span>' +
        '<span class="q-counter">第 ' + (currentIndex + 1) + ' / ' + list.length + ' 題</span>' +
      '</div>' +
      '<h3 class="q-text" id="qText">' + esc(question.question) + '</h3>' +
      '<p class="q-units">' + esc(workLabelFor(question)) + '</p>' +
      '<div class="options" role="radiogroup" aria-labelledby="qText">' + optionsHtml + '</div>' +
      resultHtml +
      '<div class="q-actions">' +
        primaryAction +
        '<button class="btn btn-nav" id="prevBtn" type="button"' + (currentIndex === 0 ? ' disabled' : '') + '>← 上一題</button>' +
        '<button class="btn btn-nav" id="nextBtn" type="button"' + (currentIndex === list.length - 1 ? ' disabled' : '') + '>下一題 →</button>' +
      '</div>';
  }

  function renderMc() {
    els.mcUnit.value = state.mcUnit;
    els.mcType.value = state.mcType;
    els.wrongOnly.checked = state.wrongOnly;
    const list = filteredMc();
    const question = ensureCurrent(list);

    els.mcCount.textContent = '顯示 ' + list.length + ' / ' + TOTAL_QUESTIONS + ' 題';
    els.mcReset.hidden = state.mcUnit === 'all' && state.mcType === 'all' && !state.wrongOnly;
    updateProgress();

    if (!question) {
      els.qnavRow.hidden = true;
      els.qnav.innerHTML = '';
      els.questionCard.hidden = true;
      els.questionCard.innerHTML = '';
      els.mcEmpty.hidden = false;
      if (state.wrongOnly && Object.keys(answers).every(id => !answers[id].everWrong)) {
        els.mcEmptyTitle.textContent = '錯題本暫時未有題目';
        els.mcEmptyText.textContent = '先做幾題；答錯嘅題目會自動加入錯題本。';
        els.mcEmptyReset.textContent = '查看全部題目';
      } else {
        els.mcEmptyTitle.textContent = '呢個篩選暫時冇題目';
        els.mcEmptyText.textContent = '試下清除篇章或題型篩選。';
        els.mcEmptyReset.textContent = '清除篩選';
      }
      return;
    }

    els.qnavRow.hidden = false;
    els.mcEmpty.hidden = true;
    els.questionCard.hidden = false;
    renderQNav(list);
    els.questionCard.innerHTML = questionHtml(question, list);
  }

  function scrollToQuestion() {
    els.questionCard.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  }

  function goToQuestion(id) {
    if (!QUESTION_BY_ID.has(id) || id === state.currentId) return;
    state.currentId = id;
    state.selected = null;
    state.redoId = null;
    renderMc();
    scrollToQuestion();
    els.questionCard.focus({ preventScroll: true });
  }

  function openIndexPractice(key) {
    const questionId = INDEX_TO_QUESTION.get(key);
    if (!questionId) return;
    state.mcUnit = 'all';
    state.mcType = 'all';
    state.wrongOnly = false;
    state.selected = null;
    state.redoId = null;
    state.currentId = questionId;
    els.mcUnit.value = 'all';
    els.mcType.value = 'all';
    els.wrongOnly.checked = false;
    renderMc();
    activateTab('mc', { scroll: false });
    scrollToQuestion();
    els.questionCard.focus({ preventScroll: true });
  }

  function stepQuestion(delta) {
    const list = filteredMc();
    const index = list.findIndex(question => question.id === state.currentId);
    const next = list[index + delta];
    if (!next) return;
    state.currentId = next.id;
    state.selected = null;
    state.redoId = null;
    renderMc();
    scrollToQuestion();
    els.questionCard.focus({ preventScroll: true });
  }

  function chooseOption(index) {
    const question = QUESTION_BY_ID.get(state.currentId);
    if (!question) return;
    const record = answers[question.id];
    if (record && state.redoId !== question.id) return;
    if (!Number.isInteger(index) || index < 0 || index >= question.options.length) return;
    state.selected = index;
    renderMc();
    const option = els.questionCard.querySelector('[data-option="' + index + '"]');
    if (option) option.focus({ preventScroll: true });
  }

  function submitAnswer() {
    const question = QUESTION_BY_ID.get(state.currentId);
    if (!question || state.selected === null) return;
    const record = answers[question.id];
    if (record && state.redoId !== question.id) return;
    const picked = state.selected;
    const correct = picked === question.answer;
    answers[question.id] = {
      selected: picked,
      correct,
      attempts: (record && record.attempts ? record.attempts : 0) + 1,
      everWrong: Boolean(record && record.everWrong) || !correct,
      at: Date.now(),
    };
    saveAnswers();
    state.redoId = null;
    state.selected = null;
    renderMc();
    const banner = els.questionCard.querySelector('.result-banner');
    if (banner) banner.focus({ preventScroll: true });
  }

  function startRedo() {
    const question = QUESTION_BY_ID.get(state.currentId);
    if (!question) return;
    state.redoId = question.id;
    state.selected = null;
    renderMc();
    const option = els.questionCard.querySelector('.option');
    if (option) option.focus({ preventScroll: true });
  }

  function clearAllProgress() {
    answers = {};
    saveAnswers();
    state.selected = null;
    state.redoId = null;
    state.wrongOnly = false;
    state.currentId = null;
    if (els.clearDialog.open) els.clearDialog.close();
    renderMc();
    showToast('已清除呢部裝置嘅進度');
  }

  function activateTab(name, options = {}) {
    const nextTab = name === 'mc' ? 'mc' : 'index';
    state.tab = nextTab;
    const indexActive = nextTab === 'index';
    els.tabIndex.setAttribute('aria-selected', String(indexActive));
    els.tabMc.setAttribute('aria-selected', String(!indexActive));
    els.tabIndex.tabIndex = indexActive ? 0 : -1;
    els.tabMc.tabIndex = indexActive ? -1 : 0;
    els.panelIndex.hidden = !indexActive;
    els.panelMc.hidden = indexActive;
    if (options.updateHash !== false) {
      history.replaceState(null, '', location.pathname + location.search + (indexActive ? '#index' : '#mc'));
    }
    if (options.scroll !== false) {
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    }
    if (options.focusTab) {
      (indexActive ? els.tabIndex : els.tabMc).focus({ preventScroll: true });
    }
  }

  function handleTabKey(event) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = state.tab === 'index' ? 'mc' : 'index';
    activateTab(next, { focusTab: true });
  }

  function updateOnlineState() {
    els.offlineBanner.hidden = navigator.onLine !== false;
  }

  function setupInstallPrompt() {
    const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    if (standalone) return;

    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      deferredInstallPrompt = event;
      els.installBtn.hidden = false;
    });

    els.installBtn.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      try {
        await deferredInstallPrompt.userChoice;
      } catch (_) {
        // The prompt may be dismissed by the browser.
      }
      deferredInstallPrompt = null;
      els.installBtn.hidden = true;
    });

    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      els.installBtn.hidden = true;
      showToast('已安裝到主畫面');
    });

    const userAgent = navigator.userAgent || '';
    const isIOS = /iPad|iPhone|iPod/.test(userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isIOS) els.iosInstallHint.hidden = false;
  }

  function registerServiceWorker() {
    const localHost = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!('serviceWorker' in navigator) || !(location.protocol === 'https:' || localHost)) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // The page still works online if the browser blocks the cache worker.
      });
    });
  }

  function wireEvents() {
    els.tabIndex.addEventListener('click', () => activateTab('index'));
    els.tabMc.addEventListener('click', () => activateTab('mc'));
    els.tabIndex.addEventListener('keydown', handleTabKey);
    els.tabMc.addEventListener('keydown', handleTabKey);
    window.addEventListener('hashchange', () => {
      const target = location.hash === '#mc' ? 'mc' : 'index';
      if (state.tab !== target) activateTab(target, { updateHash: false });
    });

    els.indexYear.addEventListener('change', () => {
      state.indexYear = els.indexYear.value;
      renderIndex();
    });
    els.indexUnit.addEventListener('change', () => {
      state.indexUnit = els.indexUnit.value;
      renderIndex();
    });
    els.indexReset.addEventListener('click', resetIndexFilters);
    els.indexEmptyReset.addEventListener('click', resetIndexFilters);
    els.indexList.addEventListener('click', event => {
      const button = event.target.closest('[data-practice]');
      if (button) openIndexPractice(button.dataset.practice);
    });

    const onMcFilterChange = () => {
      state.mcUnit = els.mcUnit.value;
      state.mcType = els.mcType.value;
      state.wrongOnly = els.wrongOnly.checked;
      state.currentId = null;
      state.selected = null;
      state.redoId = null;
      renderMc();
    };
    els.mcUnit.addEventListener('change', onMcFilterChange);
    els.mcType.addEventListener('change', onMcFilterChange);
    els.wrongOnly.addEventListener('change', onMcFilterChange);
    els.mcReset.addEventListener('click', resetMcFilters);
    els.mcEmptyReset.addEventListener('click', resetMcFilters);

    els.qnav.addEventListener('click', event => {
      const button = event.target.closest('[data-qnav]');
      if (button) goToQuestion(button.dataset.qnav);
    });

    els.questionCard.addEventListener('click', event => {
      const option = event.target.closest('[data-option]');
      if (option) {
        chooseOption(Number(option.dataset.option));
        return;
      }
      const button = event.target.closest('button');
      if (!button) return;
      if (button.id === 'submitBtn') submitAnswer();
      if (button.id === 'redoBtn') startRedo();
      if (button.id === 'prevBtn') stepQuestion(-1);
      if (button.id === 'nextBtn') stepQuestion(1);
    });

    els.clearProgress.addEventListener('click', () => {
      if (Object.keys(answers).length === 0) return;
      if (typeof els.clearDialog.showModal === 'function') els.clearDialog.showModal();
      else if (window.confirm('確定清除呢部裝置嘅進度？')) clearAllProgress();
    });
    els.clearCancel.addEventListener('click', () => els.clearDialog.close());
    els.clearConfirm.addEventListener('click', clearAllProgress);
    els.clearDialog.addEventListener('click', event => {
      if (event.target === els.clearDialog) els.clearDialog.close();
    });

    window.addEventListener('online', updateOnlineState);
    window.addEventListener('offline', updateOnlineState);
  }

  function init() {
    populateFilters();
    wireEvents();
    setupInstallPrompt();
    registerServiceWorker();
    updateOnlineState();
    renderIndex();
    renderMc();
    activateTab(state.tab, { updateHash: false, scroll: false });
  }

  init();
})();
