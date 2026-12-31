(function () {
  'use strict';

  // Refuse to run inside a hostile frame (GitHub Pages cannot set X-Frame-Options).
  try {
    if (window.top !== window.self) window.top.location.replace(window.self.location.href);
  } catch (_) {
    document.documentElement.style.display = 'none';
  }

  const BANK = window.RG_BANK;
  const CONFIG = window.RG_CONFIG || {};
  const IMG_MAP = window.RG_IMAGE_MAP || {};
  const IS_OFFLINE_BUILD = Object.keys(IMG_MAP).length > 0;
  const app = document.getElementById('app');
  const modal = document.getElementById('modal');

  if (!BANK || !Array.isArray(BANK.items) || !Array.isArray(BANK.questions) || !BANK.tree) {
    app.innerHTML = '<div class="boot">题库加载失败，请刷新页面。</div>';
    return;
  }

  // ------------------------------------------------------------
  // storage & small utilities
  // ------------------------------------------------------------
  const LS = (function () {
    try {
      const k = '__rg_storage_test__';
      window.localStorage.setItem(k, '1');
      window.localStorage.removeItem(k);
      return window.localStorage;
    } catch (e) {
      const mem = {};
      return {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null),
        setItem: (k, v) => { mem[k] = String(v); },
        removeItem: (k) => { delete mem[k]; },
      };
    }
  })();

  const K = {
    difficulty: 'rg_difficulty_v1',
    stats: 'rg_stats_v1',
    wrong: 'rg_wrong_v1',
    wrongNotes: 'rg_wrong_notes_v1',
    attempted: 'rg_attempted_v1',
    daily: 'rg_daily_v1',
    towerSave: 'rg_tower_save_v1',
    towerBest: 'rg_tower_best_v1',
    trainingPrefs: 'rg_training_prefs_v1',
    knowledgeMode: 'rg_knowledge_mode_v1',
    bankPrefs: 'rg_bank_prefs_v1',
    duoPrefs: 'rg_duo_prefs_v1',
    recentBases: 'rg_recent_bases_v1',
    authUser: 'rg_auth_user_v1',
  };

  function loadJson(key, fallback) {
    try {
      const raw = LS.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  }
  function saveJson(key, value) {
    try { LS.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode etc. */ }
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const fmt = (n) => Number(n || 0).toLocaleString('zh-CN');
  const imgSrc = (src) => IMG_MAP[src] || src;
  const WEEKLY = Array.isArray(BANK.weekly) ? BANK.weekly.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))) : [];
  const CAT_LABEL = { mineral: '矿物', rock: '岩石', structure: '地质构造', fossil: '古生物', weather: '大气与天气', meteorite: '陨石', map: '读图实践', knowledge: '地科奥赛', all: '全部', wrong: '错题本' };
  const VARIANT_LABEL = {
    id: '看图识别', formula: '化学成分', hardness: '莫氏硬度', streak: '条痕', crystal: '晶系',
    cleavage: '解理', class: '分类', subclass: '岩石类型', group: '构造类别', desc: '构造特征', map: '读图',
    tag: '多选标签', reverse: '看图挑图', phylum: '门', fossilClass: '纲', know: '知识题',
  };

  // ------------------------------------------------------------
  // state & indexes
  // ------------------------------------------------------------
  let difficulty = loadJson(K.difficulty, 'hard') === 'simple' ? 'simple' : 'hard';
  let bankPrefs = loadJson(K.bankPrefs, null);
  if (!bankPrefs || typeof bankPrefs !== 'object') {
    // 老版本只有“知识题”开关；迁移时保留它的选择。
    const legacyKnowledge = loadJson(K.knowledgeMode, false) === true;
    bankPrefs = { image: true, olympiad: legacyKnowledge };
  }
  bankPrefs = { image: bankPrefs.image !== false, olympiad: !!bankPrefs.olympiad, examOnly: bankPrefs.examOnly === true };
  if (!bankPrefs.image && !bankPrefs.olympiad) bankPrefs.image = true;
  let recentBaseList = loadJson(K.recentBases, []);
  if (!Array.isArray(recentBaseList)) recentBaseList = [];
  let duoPrefs = loadJson(K.duoPrefs, null);
  if (!duoPrefs || typeof duoPrefs !== 'object') duoPrefs = {};
  duoPrefs = {
    mode: duoPrefs.mode === 'finite' ? 'finite' : 'infinite',
    rounds: Math.max(1, Math.min(100, Number(duoPrefs.rounds) || 6)),
    rewards: duoPrefs.rewards !== false,
  };
  let authUser = IS_OFFLINE_BUILD ? null : loadJson(K.authUser, null);
  if (!authUser || typeof authUser !== 'object' || !authUser.jwt) authUser = null;
  let authBusy = false;
  let authRefreshPromise = null;
  let cloudSaveTimer = null;
  let cloudSavePromise = Promise.resolve();
  let stats = loadStats();
  let wrongBook = loadJson(K.wrong, []);
  if (!Array.isArray(wrongBook)) wrongBook = [];
  let wrongNotes = loadJson(K.wrongNotes, {});
  if (!wrongNotes || typeof wrongNotes !== 'object' || Array.isArray(wrongNotes)) wrongNotes = {};
  let attemptedQuestions = loadJson(K.attempted, []);
  if (!Array.isArray(attemptedQuestions)) attemptedQuestions = [];
  let dailyRecords = loadJson(K.daily, {});
  if (!dailyRecords || typeof dailyRecords !== 'object') dailyRecords = {};
  let towerBest = loadJson(K.towerBest, { bestFloor: 0 });
  if (!towerBest || typeof towerBest !== 'object') towerBest = { bestFloor: 0 };

  const itemsById = new Map(BANK.items.map((it) => [it.id, it]));
  const questionsById = new Map(BANK.questions.map((q) => [q.id, q]));
  attemptedQuestions = Array.from(new Set(
    attemptedQuestions.filter((id) => typeof id === 'string' && questionsById.has(id)),
  )).slice(0, 6000);
  let attemptedQuestionSet = new Set(attemptedQuestions);
  const byBase = new Map();
  for (const q of BANK.questions) {
    if (!q.baseId) continue;
    if (!byBase.has(q.baseId)) byBase.set(q.baseId, []);
    byBase.get(q.baseId).push(q);
  }
  const baseInfo = new Map();
  const catalog = { mineral: [], rock: [], structure: [], fossil: [], weather: [], meteorite: [], map: [], knowledge: [] };
  for (const [baseId, list] of byBase) {
    const item = itemsById.get(baseId);
    const first = list[0];
    const category = first.category || (item ? item.type : 'knowledge');
    const info = {
      id: baseId,
      category,
      item: item || null,
      difficulty: item ? (item.difficulty || 2) : Math.max(...list.map((q) => q.difficulty || 2)),
      name: item ? item.name : (first.topic ? '知识 · ' + first.topic : '知识题'),
    };
    baseInfo.set(baseId, info);
    if (!catalog[category]) catalog[category] = [];
    catalog[category].push(baseId);
  }
  for (const cat of Object.keys(catalog)) catalog[cat].sort((a, b) => a.localeCompare(b));

  // ------------------------------------------------------------
  // question banks (image / olympiad)
  // ------------------------------------------------------------
  function isOlympiadQuestion(q) {
    return !!q && q.category === 'knowledge';
  }
  function imageBankBaseIds() {
    return Object.keys(catalog)
      .filter((cat) => cat !== 'knowledge')
      .flatMap((cat) => catalog[cat]);
  }
  const officialExamBaseIds = new Set(
    BANK.questions
      .filter((q) => q.category === 'knowledge' && q.officialExam)
      .map((q) => q.baseId),
  );
  const paperBaseIds = new Set(
    BANK.questions
      .filter((q) => q.category === 'knowledge' && /^kg-paper-/.test(q.id || ''))
      .map((q) => q.baseId),
  );
  function knowledgeTrainingBaseIds(collection) {
    const all = (catalog.knowledge || []).slice();
    if (collection === 'official') return all.filter((id) => officialExamBaseIds.has(id));
    if (collection === 'paper') return all.filter((id) => paperBaseIds.has(id));
    if (collection === 'basic') return all.filter((id) => !officialExamBaseIds.has(id) && !paperBaseIds.has(id));
    return all;
  }
  function knowledgeBankBaseIds() {
    const all = (catalog.knowledge || []).slice();
    return bankPrefs.examOnly ? all.filter((id) => officialExamBaseIds.has(id)) : all;
  }
  function bankBaseIds(bank) {
    if (bank === 'olympiad') return knowledgeBankBaseIds();
    return imageBankBaseIds();
  }
  function bankModeFromPrefs() {
    if (bankPrefs.image && bankPrefs.olympiad) return 'mixed';
    return bankPrefs.olympiad ? 'olympiad' : 'image';
  }
  function bankModeLabel(mode) {
    if (mode === 'olympiad') return '地科奥赛练习';
    if (mode === 'mixed') return '图片猜谜 + 地科奥赛练习';
    return '图片猜谜';
  }
  function bankModeShortLabel(mode) {
    if (mode === 'olympiad') return '地科奥赛';
    if (mode === 'mixed') return '混合';
    return '图片猜谜';
  }
  function questionMatchesBankMode(q, mode) {
    const m = mode || bankModeFromPrefs();
    if (m === 'mixed') return true;
    return m === 'olympiad' ? isOlympiadQuestion(q) : !isOlympiadQuestion(q);
  }
  function questionCountForBank(bank) {
    return BANK.questions.filter((q) => bank === 'olympiad' ? isOlympiadQuestion(q) : !isOlympiadQuestion(q)).length;
  }
  const IMAGE_BASE_WEIGHTS = { mineral: 0.5, rock: 1.3, structure: 1.3, fossil: 1.0, weather: 1.4, map: 1.9, meteorite: 0.2 };
  function weightedImageBasePick(pool, rand) {
    if (!pool.length) return null;
    const weights = pool.map((id) => IMAGE_BASE_WEIGHTS[(baseInfo.get(id) || {}).category] || 1);
    return pool[weightedIndex(weights, rand)];
  }
  function saveBankPrefs() { saveJson(K.bankPrefs, bankPrefs); }
  function bankSelectorHTML(opts) {
    const hideExamOnly = !!(opts && opts.hideExamOnly);
    const officialCount = Number((BANK.counts && BANK.counts.officialExams) || 0);
    return `<div class="bank-panel" role="group" aria-label="题库选择">
      <div class="bank-panel-title">题库</div>
      <div class="bank-checks">
        <label class="bank-check"><input type="checkbox" data-bank="image" ${bankPrefs.image ? 'checked' : ''}><span>图片猜谜</span><em>${fmt(questionCountForBank('image'))} 题</em></label>
        <label class="bank-check"><input type="checkbox" data-bank="olympiad" ${bankPrefs.olympiad ? 'checked' : ''}><span>地科奥赛练习</span><em>${fmt(questionCountForBank('olympiad'))} 题</em></label>
        ${bankPrefs.olympiad && !hideExamOnly ? `<label class="bank-check bank-check-sub"><input type="checkbox" data-bank="examOnly" ${bankPrefs.examOnly ? 'checked' : ''}><span>只做真题</span><em>${fmt(officialCount)} 题</em></label>` : ''}
      </div>
      <div class="bank-summary" hidden></div>
    </div>`;
  }
  function bindBankSelector(onChange) {
    $$('input[data-bank]', app).forEach((cb) => {
      cb.addEventListener('change', () => {
        const key = cb.getAttribute('data-bank');
        const next = Object.assign({}, bankPrefs, { [key]: cb.checked });
        if (key !== 'examOnly' && !next.image && !next.olympiad) {
          cb.checked = true;
          const summary = $('.bank-summary', app);
          if (summary) {
            summary.hidden = false;
            summary.textContent = '至少保留一个题库';
          }
          return;
        }
        const summary = $('.bank-summary', app);
        if (summary) summary.hidden = true;
        bankPrefs = next;
        saveBankPrefs();
        if (onChange) onChange();
      });
    });
  }

  function normalizeStats(s) {
    if (!s || typeof s !== 'object') return { total: 0, correct: 0, categories: {} };
    return {
      total: Number(s.total) || 0,
      correct: Number(s.correct) || 0,
      categories: s.categories && typeof s.categories === 'object' ? s.categories : {},
    };
  }
  function loadStats() { return normalizeStats(loadJson(K.stats, null)); }
  function saveStats() { saveJson(K.stats, stats); }
  function validWrongQuestionIds() {
    return wrongBook.filter((id) => questionsById.has(id));
  }
  function addWrong(qid) {
    if (!recordsEnabled()) return;
    wrongBook = [qid, ...wrongBook.filter((x) => x !== qid)].slice(0, 300);
    saveJson(K.wrong, wrongBook);
  }
  function removeWrong(qid) {
    if (!recordsEnabled()) return;
    const n = wrongBook.filter((x) => x !== qid);
    if (n.length !== wrongBook.length) {
      wrongBook = n;
      saveJson(K.wrong, wrongBook);
    }
  }
  function recordAttempt(q) {
    if (!recordsEnabled() || !q || !q.id || attemptedQuestionSet.has(q.id)) return;
    attemptedQuestions = [q.id].concat(attemptedQuestions).slice(0, 6000);
    attemptedQuestionSet.add(q.id);
    saveJson(K.attempted, attemptedQuestions);
  }
  function recordAnswerStats(q, res) {
    if (!recordsEnabled()) return;
    recordAttempt(q);
    stats.total += 1;
    if (res.perfect) stats.correct += 1;
    const cat = q.category || 'fossil';
    if (!stats.categories[cat]) stats.categories[cat] = { total: 0, correct: 0 };
    stats.categories[cat].total += 1;
    if (res.perfect) stats.categories[cat].correct += 1;
    saveStats();
    if (res.perfect) removeWrong(q.id);
    else addWrong(q.id);
    scheduleCloudSave();
  }

  // ------------------------------------------------------------
  // screen / modal plumbing
  // ------------------------------------------------------------
  let navToken = 0;
  let cleanups = [];
  let active = null;

  function addCleanup(fn) { cleanups.push(fn); }
  function clearCleanups() {
    for (const fn of cleanups) {
      try { fn(); } catch (e) { /* noop */ }
    }
    cleanups = [];
  }
  function siteCreditHTML() {
    return `<footer class="site-credit" aria-label="制作信息">
      <span>Inspired by <a href="https://zpw-bth.github.io/BioGuessr/index.html" target="_blank" rel="noopener">zpw-bth</a></span>
      <span>produced by plhy-Philia&nbsp;&nbsp;zpw-bth</span>
      <span>访问兄弟网站：<a href="https://plhy-philia.github.io/ldwxs/" target="_blank" rel="noopener">LuDao文学社</a></span>
      <span>联系制作者：<a href="mailto:eco22019@qq.com">eco22019@qq.com</a></span>
    </footer>`;
  }
  function setView(html) {
    navToken += 1;
    clearCleanups();
    closeModal();
    app.innerHTML = html + siteCreditHTML();
    window.scrollTo(0, 0);
    return navToken;
  }
  function isCurrent(token) { return token === navToken; }

  function openModal(html, opts) {
    modal.innerHTML = html;
    modal.dataset.dismissible = opts && opts.dismissible ? '1' : '0';
    modal.hidden = false;
    const card = $('.modal-card', modal);
    if (card) card.scrollTop = 0;
  }
  function closeModal() {
    if (!modal) return;
    modal.hidden = true;
    modal.innerHTML = '';
    modal.dataset.dismissible = '0';
  }

  // one global handler for backdrop / close button inside modal
  document.addEventListener('click', (e) => {
    if (!modal || modal.hidden) return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target === modal && modal.dataset.dismissible === '1') { closeModal(); return; }
    if (target.closest('[data-modal-close]')) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal && !modal.hidden && modal.dataset.dismissible === '1') closeModal();
  });
  document.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target.closest('[data-help]') : null;
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    openHelp(target.getAttribute('data-help'));
  });

  const HELP_CONTENT = {
    home: {
      title: '使用说明',
      body: [
        '<b>题库</b><br>每个模式都可以勾选「图片猜谜」和「地科奥赛练习」。只选一个时只抽对应题库；两个都选时混合抽题。',
        '<b>只做真题</b><br>勾选后只抽 CESO / IESO 预赛、决赛来源的题。',
        '<b>记录</b><br>登录后同步错题本、成绩和排行榜；离线单文件只保存在本机。',
        '<b>模式</b><br>每日挑战：每天 6 题，正式挑战每天一次，往期可练习。<br>无限挑战：逐层答题，答错掉血。<br>双人同屏：无限回合血量对战，或有限回合加分赛。<br>训练场：自选题库和题量，不限时间。',
      ],
    },
    daily: {
      title: '每日挑战说明',
      body: [
        '<b>题目</b><br>每天 6 题，全站同题；答得越快，得分越高。',
        '<b>次数</b><br>今日正式挑战每天只能完成一次；往期题目可以反复练习，但不计排行榜。',
        '<b>登录</b><br>线上版登录后才能参加今日正式挑战。',
      ],
    },
    tower: {
      title: '无限挑战规则',
      body: [
        '每层一题，答错按目标分与得分的差扣血；完全答对不扣血。',
        '初始生命 1500；第 1–50 层基础目标分从 250 逐步升到 650。',
        '单选题满分 500，分类树和多选标签满分 1000；目标分会按题目满分折算。',
        '每 5 层选一次奖励，每 10 层额外获得 1 张提示卡。',
      ],
    },
    duo: {
      title: '双人同屏说明',
      body: [
        '<b>无限回合</b><br>初始 3,000 血；每回合按双方分差扣血，第 6 回合起伤害倍率每回合增加 0.5。',
        '<b>奖励</b><br>每 5 回合双方各选一次强化；可以在设置里关闭，关闭后不再弹出奖励。',
        '<b>有限回合</b><br>打满指定回合，双方累计得分，总分高者胜；不扣血。',
        '<b>作答</b><br>两边同时用各自的按键或触屏作答；多选结算会用两种颜色下划线标出两位玩家各自的选项。',
      ],
    },
    training: {
      title: '训练场说明',
      body: [
        '<b>题库</b><br>可分别选择图片猜谜和地科奥赛练习；全选时混合出题。',
        '<b>地科奥赛题集</b><br>可按「全部 / 奥赛真题 / 前沿科研改编 / 基础知识」筛选。<br>奥赛真题是 CESO / IESO 预赛、决赛来源题；前沿科研改编来自权威论文；基础知识是其余知识题。',
        '<b>错题本</b><br>可以直接查看、写标注、修改或删除，不再随机抽题。',
        '<b>去除已做题目</b><br>登录并记录答题后可用；任何题库都会跳过本账号已做过的题目。图片题按题目变体计算，同一母题尚未做过的其它变体仍会出现。离线版使用本机记录，仅影响本机。',
      ],
    },
    wrongbook: {
      title: '错题本说明',
      body: [
        '直接查看做错过的题，显示答案和详细解析。',
        '「我的标注」会自动保存；可以随时修改。',
        '点「删除」会把这道题从错题本移除。',
      ],
    },
    leaderboard: {
      title: '排行榜说明',
      body: [
        '榜单只统计登录账号。',
        '每日挑战同一账号、每个题库组合只保留当天第一次成绩。',
      ],
    },
    weekly: {
      title: '地科周报说明',
      body: [
        '一条地图上看不到的地球故事：新闻、知识、历史或一张值得多看两眼的照片。',
        '内容注明来源；图片只使用开放许可，或由本栏目自己制作。每周一、周四更新，往期会保留。',
      ],
    },
    question: {
      title: '答题说明',
      body: [
        '读图题可以用双指放大看细节。',
        '分类树要逐级选择；多选标签要选出所有正确项。',
        '结算页会直接标出每个选项是对是错，以及你和玩家选了哪些。',
      ],
    },
    account: {
      title: '账号说明',
      body: [
        '和 LuDao 共用账号。',
        '登录后保存错题本、我的记录和排行榜；离线版只保存在本机。',
      ],
    },
  };

  function helpButtonHTML(key) {
    return `<button class="help-circle" type="button" data-help="${esc(key)}" aria-label="查看详细说明" title="查看详细说明">?</button>`;
  }

  function openHelp(key) {
    if (key === 'tower') { openTowerRulesModal(); return; }
    const help = HELP_CONTENT[key];
    if (!help) return;
    openModal(`<div class="modal-card help-modal">
      <div class="modal-top"><h2 class="help-heading">${help.title}</h2><button class="modal-close" type="button" data-modal-close aria-label="关闭">×</button></div>
      <div class="help-body">${help.body.map((p) => `<p>${p}</p>`).join('')}</div>
      <div class="modal-actions"><button class="btn primary" type="button" data-modal-close>知道了</button></div>
    </div>`, { dismissible: true });
  }

  // ------------------------------------------------------------
  // icons
  // ------------------------------------------------------------
  const ICONS = {
    brand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 19.5 9.2 7.2l3.1 5.2 1.9-3.1 6.3 10.2Z"/><path d="m9.2 7.2 1.6 5.3 2.1-1.2"/></svg>',
    daily: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M8 3.5v3M16 3.5v3"/><path d="M12 12.5v3.2l2 1.2"/></svg>',
    tower: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21h16M6 21V10l6-6 6 6v11"/><path d="M9.5 21v-5h5v5M9 11h.01M15 11h.01M12 8.5V12"/></svg>',
    duo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 20c0-3 2.5-5 5.5-5s5.5 2 5.5 5"/><circle cx="17.2" cy="9.2" r="2.4"/><path d="M17.2 14.2c2.4 0 4.2 1.7 4.2 4.2"/></svg>',
    training: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5c3.2-.8 5.2-.3 8 1.5 2.8-1.8 4.8-2.3 8-1.5v13c-3.2-.8-5.2-.3-8 1.5-2.8-1.8-4.8-2.3-8-1.5Z"/><path d="M12 7v13M7 9.4h2M15 9.4h2"/></svg>',
    weekly: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4.5h11.5L20 8v11.5H5Z"/><path d="M16 4.5V8h4M8 11h8M8 14.5h8M8 18h5"/></svg>',
    stats: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 21c0-3.8 3.1-6.4 7.5-6.4s7.5 2.6 7.5 6.4"/></svg>',
  };

  function brandHTML() {
    return `<div class="brand"><span class="brand-mark">${ICONS.brand}</span><span class="brand-copy"><span class="brand-title">RockGuessr</span><span class="brand-sub">看图猜地球</span></span></div>`;
  }
  function homeTopbarHTML() {
    const authMode = onlineAuthAvailable();
    if (authMode && !authUser) {
      return `<header class="topbar">${brandHTML()}<div class="top-actions">${helpButtonHTML('home')}<button class="pill-btn" id="btnStats" type="button" title="登录或注册">${ICONS.user}<span>登录</span></button></div></header>`;
    }
    const label = authMode && authUser ? esc(authUser.nickname || '我的记录') : '我的记录';
    return `<header class="topbar">${brandHTML()}<div class="top-actions">${helpButtonHTML('home')}<button class="pill-btn" id="btnStats" type="button" title="我的记录">${ICONS.stats}<span>${label}</span></button></div></header>`;
  }
  function footHTML() {
    const c = BANK.counts || {};
    return `<footer class="home-foot">
      <span>${fmt(c.specimens)} 个图像母题 · ${fmt(c.questions)} 道题（含 ${fmt(c.knowledge)} 道地科奥赛题）</span><span class="dot"></span>
      <a href="#" id="footCredits">图片来源</a>
      ${IS_OFFLINE_BUILD ? '' : '<span class="dot"></span><a href="offline.html">离线版</a>'}
    </footer>`;
  }

  // ------------------------------------------------------------
  // difficulty switch
  // ------------------------------------------------------------
  function diffLabel(d) {
    return (d || difficulty) === 'simple' ? '简单版 · 10 选 1' : '困难版 · 分类树';
  }
  function diffShort(d) {
    return (d || difficulty) === 'simple' ? '简单版' : '困难版';
  }
  function difficultySegHTML() {
    return `<div class="diff-seg" role="group" aria-label="难度">
      <button class="diff-btn ${difficulty === 'simple' ? 'active' : ''}" type="button" data-diff="simple">简单</button>
      <button class="diff-btn ${difficulty === 'hard' ? 'active' : ''}" type="button" data-diff="hard">困难</button>
    </div>`;
  }
  function bindDifficultySeg(root, onChange) {
    $$('[data-diff]', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = btn.getAttribute('data-diff') === 'simple' ? 'simple' : 'hard';
        if (v === difficulty) return;
        difficulty = v;
        saveJson(K.difficulty, v);
        if (onChange) onChange();
      });
    });
  }

  // ------------------------------------------------------------
  // home
  // ------------------------------------------------------------
  function homeHTML() {
    const today = todayStr();
    const records = recordsEnabled();
    const currentBankMode = bankModeFromPrefs();
    const dailyDone = records ? getDailyRecord(today, currentBankMode) : null;
    const save = records ? loadTowerSave() : null;
    const wrongN = records ? validWrongQuestionIds().length : 0;
    const best = records ? (Number(towerBest.bestFloor) || 0) : 0;
    return `${homeTopbarHTML()}
    <main class="menu-grid">
      <div class="menu-card wide" role="button" tabindex="0" data-mode="daily">
        <span class="card-icon">${ICONS.daily}</span>
        <div class="card-title">每日挑战</div>
        ${dailyDone ? `<div class="card-status">今日已完成 · ${esc(bankModeLabel(currentBankMode))} · ${fmt(dailyDone.score)} 分</div>` : ''}
      </div>
      <div class="menu-card" role="button" tabindex="0" data-mode="tower">
        <span class="card-icon">${ICONS.tower}</span>
        <div class="card-title">无限挑战</div>
        ${save ? `<div class="card-status">继续 · 第 ${fmt(save.floor)} 层</div>` : best ? `<div class="card-status">最高 · 第 ${fmt(best)} 层</div>` : ''}
      </div>
      <div class="menu-card" role="button" tabindex="0" data-mode="duo">
        <span class="card-icon">${ICONS.duo}</span>
        <div class="card-title">双人同屏</div>
      </div>
      <div class="menu-card wide" role="button" tabindex="0" data-mode="training">
        <span class="card-icon">${ICONS.training}</span>
        <div class="card-title">训练场</div>
        ${wrongN ? `<div class="card-status">错题 ${fmt(wrongN)} 道</div>` : ''}
      </div>
      <div class="menu-card wide" role="button" tabindex="0" data-mode="weekly">
        <span class="card-icon">${ICONS.weekly}</span>
        <div class="card-title">地科周报</div>
        ${WEEKLY.length ? `<div class="card-status">最新 · ${esc(WEEKLY[0].date || '')} · ${esc(WEEKLY[0].title || '')}</div>` : '<div class="card-status">每周一、周四更新 · 地科新闻 / 知识 / 照片</div>'}
      </div>
    </main>
    ${footHTML()}`;
  }

  function bindHome() {
    const statsBtn = $('#btnStats');
    if (statsBtn) statsBtn.addEventListener('click', () => {
      if (onlineAuthAvailable() && !authUser) openAuth('login', showHome);
      else openStatsModal();
    });
    const footCredits = $('#footCredits');
    if (footCredits) footCredits.addEventListener('click', (e) => { e.preventDefault(); openCreditsModal(); });
    $$('.menu-card', app).forEach((card) => {
      card.addEventListener('click', () => openMode(card.dataset.mode));
      card.addEventListener('keydown', (e) => {
        if (e.target !== card) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openMode(card.dataset.mode);
        }
      });
    });
  }

  function openMode(mode) {
    if (mode === 'daily') showDailyIntro();
    else if (mode === 'tower') showTowerIntro();
    else if (mode === 'duo') showDuoIntro();
    else if (mode === 'training') showTrainingSetup();
    else if (mode === 'weekly') openWeeklyModal();
  }

  function showHome() {
    active = null;
    setView(homeHTML());
    bindHome();
  }

  // ------------------------------------------------------------
  // simple date / formatting
  // ------------------------------------------------------------
  function todayStr() {
    const now = new Date(Date.now() + 8 * 3600 * 1000);
    return now.toISOString().slice(0, 10);
  }
  function dateLabel(day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return day || '';
    return `${Number(day.slice(0, 4))} 年 ${Number(day.slice(5, 7))} 月 ${Number(day.slice(8, 10))} 日`;
  }
  function shiftDay(day, delta) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || '');
    if (!m) return day || '';
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    d.setUTCDate(d.getUTCDate() + Number(delta || 0));
    return d.toISOString().slice(0, 10);
  }
  function fmtSeconds(ms) {
    return Math.max(0, Math.round(Number(ms || 0) / 1000)) + 's';
  }
  function fmtDuration(ms) {
    const s = Math.max(0, Number(ms || 0) / 1000);
    if (s < 60) return s.toFixed(1) + ' 秒';
    const m = Math.floor(s / 60);
    return m + ' 分 ' + Math.round(s - m * 60) + ' 秒';
  }
  function timeFactor(ms, diff, minFactor) {
    const full = diff === 'simple' ? 5000 : 25000;
    const half = diff === 'simple' ? 30000 : 60000;
    const floor = Number.isFinite(minFactor) ? minFactor : 0.5;
    if (ms <= full) return 1;
    if (ms >= half) return floor;
    return 1 - (1 - floor) * (ms - full) / (half - full);
  }
  function timeClass(ms, diff) {
    const full = diff === 'simple' ? 5000 : 25000;
    const half = diff === 'simple' ? 30000 : 60000;
    if (ms >= half) return 'verylate';
    if (ms >= full) return 'late';
    return '';
  }
  function shuffleWith(arr, rand) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function xmur3(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return function () {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return (h ^= h >>> 16) >>> 0;
    };
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function rng(seed) { return mulberry32(xmur3(String(seed))()); }
  function weightedIndex(weights, rand) {
    const total = weights.reduce((a, b) => a + b, 0);
    let r = rand() * total;
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i];
      if (r <= 0) return i;
    }
    return weights.length - 1;
  }
  function weightedPick(keys, weights, rand) {
    return keys[weightedIndex(weights, rand)];
  }

  function goHome() {
    showHome();
  }

  // ------------------------------------------------------------
  // scoring
  // ------------------------------------------------------------
  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  // 单选类题目满分 500；分类树和多选标签仍按 1000 分制。
  function isSingleChoiceQuestion(q, diff) {
    if (!q) return false;
    if (q.type === 'reverse' || q.type === 'prop' || q.type === 'know') return true;
    return q.type === 'id' && diff === 'simple';
  }
  function questionMaxScore(q, diff) {
    return isSingleChoiceQuestion(q, diff) ? 500 : 1000;
  }

  function commonPrefix(a, b) {
    let n = 0;
    while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
    return n;
  }

  // 从某个分类树节点（可以是内部层级，也可以是具体标本叶子）回溯到根。
  function treeNodeTrail(id) {
    const nodes = (BANK.tree && BANK.tree.nodes) || {};
    const path = [];
    const seen = new Set();
    let cur = id;
    while (cur && nodes[cur] && !seen.has(cur)) {
      seen.add(cur);
      path.unshift(cur);
      cur = nodes[cur].parentId;
    }
    return path;
  }

  function evaluateQuestion(q, selection, elapsedMs, diff, applyTime, minTimeFactor) {
    let base = 0;
    let perfect = false;
    let levels = 0;
    let depth = 0;
    const elapsed = Math.max(0, Number(elapsedMs) || 0);

    if (q.type === 'id') {
      if (selection === q.baseId) {
        base = diff === 'simple' ? 500 : 1000;
        perfect = true;
      } else if (diff === 'hard' && selection && itemsById.has(q.baseId)) {
        const correctItem = itemsById.get(q.baseId);
        let selectedTree = null;
        if (itemsById.has(selection)) {
          selectedTree = itemsById.get(selection).tree;
        } else if (BANK.tree && BANK.tree.nodes && BANK.tree.nodes[selection]) {
          // 允许直接选到某个分类层级（不必选到具体标本）。
          selectedTree = treeNodeTrail(selection);
        }
        if (correctItem.tree && selectedTree && selectedTree.length) {
          depth = correctItem.tree.length;
          levels = commonPrefix(correctItem.tree, selectedTree);
          if (levels >= depth) {
            base = 1000;
            perfect = true;
          } else if (levels >= 1 && depth > 1) {
            base = Math.round(100 + 900 * Math.pow((levels - 1) / (depth - 1), 1.3));
          }
        }
      }
    } else if (q.type === 'reverse') {
      if (selection === q.baseId) {
        base = 500;
        perfect = true;
      }
    } else if (q.type === 'prop' || q.type === 'know') {
      if (selection === q.answerIndex) {
        base = 500;
        perfect = true;
      }
    } else if (q.type === 'tag') {
      const selected = new Set(Array.isArray(selection) ? selection : []);
      const correctCount = q.options.filter((o) => o.correct).length;
      if (correctCount > 0) {
        let hits = 0;
        let misses = 0;
        for (let i = 0; i < q.options.length; i++) {
          const chosen = selected.has(i);
          if (q.options[i].correct && chosen) hits += 1;
          if (!q.options[i].correct && chosen) misses += 1;
        }
        base = Math.round(1000 * Math.max(0, (hits - misses) / correctCount));
        perfect = hits === correctCount && misses === 0;
      }
    }

    const factor = applyTime ? timeFactor(elapsed, diff, minTimeFactor) : 1;
    const score = Math.round(base * factor);
    return { base, factor, score, perfect, levels, depth, elapsed };
  }

  function resultBadge(res) {
    if (res.perfect) return { label: '完全正确', cls: 'green' };
    if (res.base > 0) return { label: '部分正确', cls: 'gold' };
    return { label: '答错了', cls: 'red' };
  }

  function answerText(q) {
    if (q.type === 'id' || q.type === 'reverse') {
      return (itemsById.get(q.baseId) || {}).name || q.baseId;
    }
    if (q.type === 'prop' || q.type === 'know') return q.options[q.answerIndex] || '';
    if (q.type === 'tag') {
      return q.options.filter((o) => o.correct).map((o) => o.text).join('；');
    }
    return '';
  }

  function answerEn(q) {
    if (q.type === 'id' || q.type === 'reverse') {
      const it = itemsById.get(q.baseId);
      if (!it) return '';
      return [it.nameEn, it.type === 'rock' || it.type === 'structure' || it.type === 'fossil' || it.type === 'weather' || it.type === 'meteorite' ? CAT_LABEL[it.type] : ''].filter(Boolean).join(' · ');
    }
    return '';
  }

  function selectionText(q, selection) {
    if (q.type === 'id' || q.type === 'reverse') {
      if (selection === null || selection === undefined) return '未作答';
      const it = itemsById.get(selection);
      if (it) return it.name;
      if (q.type === 'id' && BANK.tree && BANK.tree.nodes && BANK.tree.nodes[selection]) {
        return treeNodeTrail(selection).map((id) => (BANK.tree.nodes[id] && BANK.tree.nodes[id].name) || id).join(' › ') + '（只选到这一层）';
      }
      return String(selection);
    }
    if (q.type === 'prop' || q.type === 'know') {
      if (selection === null || selection === undefined) return '未作答';
      return q.options[selection] || '未作答';
    }
    if (q.type === 'tag') {
      const arr = Array.isArray(selection) ? selection : [];
      if (!arr.length) return '未选择';
      return arr.map((i) => q.options[i] && q.options[i].text).filter(Boolean).join('；');
    }
    return '';
  }

  function itemCreditHTML(q) {
    const item = itemsById.get(q.baseId);
    const im = q.image || (item && item.images && item.images[0]);
    if (!im) return '';
    const author = im.author || 'Wikimedia Commons 贡献者';
    const lic = im.license || '开放许可';
    const licHtml = im.licenseUrl
      ? `<a href="${esc(im.licenseUrl)}" target="_blank" rel="noopener">${esc(lic)}</a>`
      : esc(lic);
    const sourceName = im.sourceName || 'Wikimedia Commons';
    const source = im.sourceUrl
      ? `<a href="${esc(im.sourceUrl)}" target="_blank" rel="noopener">${esc(sourceName)}</a>`
      : esc(sourceName);
    return `<div class="credit">图源：${esc(author)} · ${licHtml} · ${source}</div>`;
  }

  function correctItemMediaHTML(q) {
    if (!q || (q.type !== 'reverse' && q.type !== 'id')) return '';
    const item = itemsById.get(q.baseId);
    const im = item && item.images && item.images[0];
    if (!item || !im) return '';
    const en = answerEn(q);
    return `<div class="answer-reveal answer-reveal-always">
      <img src="${esc(imgSrc(im.src))}" alt="${esc(item.name)} 的正确图片" draggable="false">
      <div class="answer-reveal-cap">正确答案：${esc(item.name)}</div>
      ${en ? `<div class="result-en">${esc(en)}</div>` : ''}
    </div>`;
  }

  function optionSelectedFor(question, selection, index) {
    if (question.type === 'tag') return Array.isArray(selection) && selection.includes(index);
    if (question.type === 'prop' || question.type === 'know') return selection === index;
    return false;
  }

  function optionIsCorrect(question, index) {
    if (question.type === 'tag') return !!(question.options[index] && question.options[index].correct);
    return question.answerIndex === index;
  }

  function answerUnderlinesHTML(question, index, selections, duo) {
    if (duo) {
      const picked = [0, 1].map((p) => optionSelectedFor(question, selections[p], index));
      if (!picked[0] && !picked[1]) {
        return '<div class="answer-ulines"><span class="answer-ul none">都未选</span></div>';
      }
      return `<div class="answer-ulines">${picked[0] ? '<span class="answer-ul p1">玩家 1</span>' : ''}${picked[1] ? '<span class="answer-ul p2">玩家 2</span>' : ''}</div>`;
    }
    const selected = optionSelectedFor(question, selections[0], index);
    return `<div class="answer-ulines"><span class="answer-ul ${selected ? 'selected' : 'none'}">${selected ? '已选' : '未选'}</span></div>`;
  }

  function answerReviewHTML(question, selections, opts) {
    const options = opts || {};
    const duo = !!options.duo;
    if (question.type === 'id' || question.type === 'reverse') {
      return correctItemMediaHTML(question);
    }
    if (question.type !== 'prop' && question.type !== 'know' && question.type !== 'tag') return '';
    const rows = question.options.map((option, index) => {
      const text = question.type === 'tag'
        ? String(option && option.text != null ? option.text : '')
        : String(option == null ? '' : option);
      const correct = optionIsCorrect(question, index);
      return `<div class="answer-option">
        <div class="answer-option-line">
          <span class="answer-letter">${LETTERS[index] || ''}</span>
          <span class="answer-text">${esc(text)}</span>
          <span class="answer-status ${correct ? 'ok' : 'bad'}">${correct ? '正确' : '错误'}</span>
        </div>
        ${options.reviewOnly ? '' : answerUnderlinesHTML(question, index, selections, duo)}
      </div>`;
    }).join('');
    return `<div class="answer-review" aria-label="答案与选项">${rows}</div>`;
  }

  function correctTreePathHTML(q) {
    if (!q || q.type !== 'id') return '';
    const item = itemsById.get(q.baseId);
    if (!item || !item.tree) return '';
    const nodes = BANK.tree.nodes;
    const nm = (id) => (nodes[id] && nodes[id].name) || id;
    return `<div class="result-paths"><div class="path-row"><span class="path-label">正确分类</span>${item.tree.map((id) => `<span class="path-chip good">${esc(nm(id))}</span>`).join('')}</div></div>`;
  }

  function treePathsHTML(q, selection, res, diff) {
    if (q.type !== 'id' || diff !== 'hard') return '';
    const item = itemsById.get(q.baseId);
    if (!item || !item.tree) return '';
    const nodes = BANK.tree.nodes;
    const nm = (id) => (nodes[id] && nodes[id].name) || id;
    const correctRow = `<div class="path-row"><span class="path-label">正确分类</span>${item.tree.map((id) => `<span class="path-chip good">${esc(nm(id))}</span>`).join('')}</div>`;
    let selectedTree = null;
    if (selection && itemsById.has(selection)) selectedTree = itemsById.get(selection).tree;
    else if (selection && nodes[selection]) selectedTree = treeNodeTrail(selection);
    let userRow;
    if (selectedTree && selectedTree.length) {
      const levels = res.levels || 0;
      const isPartialLevel = selectedTree.length < item.tree.length && item.tree.slice(0, selectedTree.length).every((id, i) => id === selectedTree[i]);
      userRow = `<div class="path-row"><span class="path-label">你的分类</span>${selectedTree.map((id, i) => `<span class="path-chip ${i < levels ? 'good' : 'bad'}">${esc(nm(id))}</span>`).join('')}${isPartialLevel ? '<span class="path-chip note">只选到这一层</span>' : ''}</div>`;
    } else {
      userRow = '<div class="path-row"><span class="path-label">你的分类</span><span class="result-note">未作答</span></div>';
    }
    return `<div class="result-paths">${correctRow}${userRow}</div>`;
  }

  function openAnswerModal(opts) {
    const q = opts.question;
    const res = opts.result;
    const selection = opts.selection;
    const diff = opts.difficulty;
    const badge = resultBadge(res);
    const cellsHtml = (opts.cells || []).map((c) => (
      `<div class="score-cell ${c.tone || ''}"><span>${esc(c.label)}</span><b>${esc(c.value)}</b></div>`
    )).join('');
    const actions = opts.actions || [];
    const actionHtml = actions.map((a, i) => (
      `<button class="btn ${a.primary ? 'primary' : ''} ${a.danger ? 'danger' : ''}" type="button" data-act="${i}">${esc(a.label)}</button>`
    )).join('');
    const paths = opts.showPaths ? treePathsHTML(q, selection, res, diff) : '';
    openModal(`<div class="modal-card">
      <div class="result-head"><span class="badge ${badge.cls}">${badge.label}</span><span class="result-note">${esc(opts.headerRight || '')}</span></div>
      ${answerReviewHTML(q, [selection], { duo: false })}
      ${paths}
      ${cellsHtml ? `<div class="result-score-grid">${cellsHtml}</div>` : ''}
      ${q.explanation ? `<div class="explain">${esc(q.explanation)}</div>` : ''}
      ${q.source ? `<div class="result-note" style="margin-top:8px">题目来源：${esc(q.source)}</div>` : ''}
      ${itemCreditHTML(q)}
      <div class="modal-actions">${actionHtml}</div>
    </div>`, { dismissible: false });
    $$('.modal-actions [data-act]', modal).forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.getAttribute('data-act'));
        closeModal();
        const a = actions[i];
        if (a && a.onClick) a.onClick();
      });
    });
  }

  // ------------------------------------------------------------
  // media preload + timers
  // ------------------------------------------------------------
  function questionMedia(q) {
    if (q.image && q.image.src) return q.image;
    if (q.type === 'id' || q.type === 'prop' || q.type === 'tag') {
      const it = itemsById.get(q.baseId);
      return it && it.images && it.images[0] ? it.images[0] : null;
    }
    return null;
  }
  function questionPreloadList(q) {
    if (q.type === 'reverse') {
      return q.options.map((id) => {
        const it = itemsById.get(id);
        return it && it.images && it.images[0] ? it.images[0].src : '';
      }).filter(Boolean);
    }
    const m = questionMedia(q);
    return m ? [m.src] : [];
  }
  function preloadQuestion(q) {
    const urls = Array.from(new Set(questionPreloadList(q)));
    if (!urls.length) return Promise.resolve();
    return new Promise((resolve) => {
      let done = 0;
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        resolve();
      };
      const timeoutId = setTimeout(finish, 4000);
      for (const src of urls) {
        const img = new Image();
        const one = () => {
          done += 1;
          if (done >= urls.length) finish();
        };
        img.onload = one;
        img.onerror = one;
        img.src = imgSrc(src);
      }
    });
  }

  function startElapsedTimer(s) {
    const el = document.getElementById('timerText');
    if (!el) return;
    const update = () => {
      if (!s.startedAt) return;
      const ms = Date.now() - s.startedAt;
      el.textContent = '⏱ ' + fmtSeconds(ms);
      el.classList.remove('late', 'verylate');
      const cls = timeClass(ms, s.difficulty);
      if (cls) el.classList.add(cls);
    };
    update();
    s._timerId = setInterval(update, 250);
    addCleanup(() => {
      if (s._timerId) clearInterval(s._timerId);
    });
  }
  function stopTimer(s) {
    if (s && s._timerId) {
      clearInterval(s._timerId);
      s._timerId = null;
    }
  }

  // ------------------------------------------------------------
  // answer zone (choice / image / tag / classification tree)
  // ------------------------------------------------------------
  function createAnswerZone(container, q, opts) {
    const diff = opts.difficulty || 'hard';
    const keymap = opts.keymap || null;
    let done = false;
    let keyHandler = null;
    let keyListener = null;
    let applyTreeHint = null;

    function removeKeyListener() {
      if (keyListener) {
        window.removeEventListener('keydown', keyListener);
        keyListener = null;
      }
    }

    function finish(selection) {
      if (done) return;
      done = true;
      container.classList.add('zone-done');
      removeKeyListener();
      if (opts.onSubmit) opts.onSubmit(selection);
    }

    function actionFromKey(e) {
      if (!keymap || e.ctrlKey || e.metaKey || e.altKey) return null;
      const k = e.key;
      if (keymap.up && keymap.up.includes(k)) return 'up';
      if (keymap.down && keymap.down.includes(k)) return 'down';
      if (keymap.left && keymap.left.includes(k)) return 'left';
      if (keymap.right && keymap.right.includes(k)) return 'right';
      if (keymap.confirm) {
        if (keymap.confirm.includes(k)) return 'confirm';
        if (e.code === 'Space' && keymap.confirm.includes(' ')) return 'confirm';
      }
      return null;
    }

    if (keymap) {
      keyListener = (e) => {
        if (done) return;
        if (modal && !modal.hidden) return;
        const el = document.activeElement;
        const tag = el && el.tagName ? el.tagName.toLowerCase() : '';
        if ((tag === 'input' || tag === 'textarea' || tag === 'select') && container.contains(el)) return;
        const action = actionFromKey(e);
        if (!action || !keyHandler) return;
        const handled = keyHandler(action, e);
        if (handled !== false) e.preventDefault();
      };
      window.addEventListener('keydown', keyListener);
      addCleanup(removeKeyListener);
    }

    function paintFocus(buttons, focus) {
      buttons.forEach((b, i) => b.classList.toggle('key-focus', i === focus));
      const el = buttons[focus];
      if (el && el.scrollIntoView) {
        try { el.scrollIntoView({ block: 'nearest' }); } catch (e) { /* noop */ }
      }
    }

    function renderChoices(choices) {
      const long = choices.some((c) => String(c.label).length > 22);
      const cols = long ? 1 : 2;
      container.innerHTML = `<div class="options ${long ? '' : 'two-col'}">${choices.map((c, i) => (
        `<button class="option ${long ? 'long' : ''}" type="button" data-i="${i}">` +
        `<span class="opt-letter">${LETTERS[i]}</span>` +
        `<span class="opt-text">${esc(c.label)}</span>` +
        `</button>`
      )).join('')}</div>`;
      const buttons = $$('.option', container);
      let focus = 0;
      buttons.forEach((btn, i) => {
        btn.addEventListener('click', () => {
          if (done) return;
          focus = i;
          finish(choices[i].value);
        });
      });
      keyHandler = (action) => {
        if (!buttons.length) return false;
        if (action === 'confirm') {
          if (buttons[focus]) finish(choices[focus].value);
          return true;
        }
        if (action === 'up') { focus = (focus - cols + buttons.length) % buttons.length; paintFocus(buttons, focus); return true; }
        if (action === 'down') { focus = (focus + cols) % buttons.length; paintFocus(buttons, focus); return true; }
        if (action === 'left') { focus = (focus - 1 + buttons.length) % buttons.length; paintFocus(buttons, focus); return true; }
        if (action === 'right') { focus = (focus + 1) % buttons.length; paintFocus(buttons, focus); return true; }
        return false;
      };
      if (keymap) paintFocus(buttons, focus);
    }

    function renderImageChoices() {
      container.innerHTML = `<div class="options image-options">${q.options.map((id, i) => {
        const it = itemsById.get(id);
        const im = it && it.images && it.images[0];
        return `<button class="image-option" type="button" data-i="${i}">` +
          `<div class="img-holder">${im ? `<img src="${esc(imgSrc(im.src))}" alt="选项 ${LETTERS[i]}" draggable="false">` : '<span class="muted">无图</span>'}` +
          `<span class="opt-letter">${LETTERS[i]}</span></div></button>`;
      }).join('')}</div>`;
      const buttons = $$('.image-option', container);
      let focus = 0;
      buttons.forEach((btn, i) => {
        btn.addEventListener('click', () => {
          if (done) return;
          focus = i;
          finish(q.options[i]);
        });
      });
      keyHandler = (action) => {
        if (!buttons.length) return false;
        if (action === 'confirm') {
          if (buttons[focus]) finish(q.options[focus]);
          return true;
        }
        if (action === 'up') { focus = (focus - 2 + buttons.length) % buttons.length; paintFocus(buttons, focus); return true; }
        if (action === 'down') { focus = (focus + 2) % buttons.length; paintFocus(buttons, focus); return true; }
        if (action === 'left') { focus = (focus - 1 + buttons.length) % buttons.length; paintFocus(buttons, focus); return true; }
        if (action === 'right') { focus = (focus + 1) % buttons.length; paintFocus(buttons, focus); return true; }
        return false;
      };
      if (keymap) paintFocus(buttons, focus);
    }

    function renderTagOptions() {
      const selected = new Set();
      container.innerHTML = `<div class="options tag-options">${q.options.map((o, i) => (
        `<button class="option tag-option" type="button" data-i="${i}">` +
        `<span class="opt-check"></span><span class="opt-text">${esc(o.text)}</span>` +
        `</button>`
      )).join('')}</div>
      <div class="multi-actions"><button class="btn primary" id="tagSubmit" type="button" disabled>提交答案</button></div>`;
      const submit = $('#tagSubmit', container);
      const buttons = $$('.tag-option', container);
      let focus = 0;
      function updateSubmit() {
        submit.disabled = selected.size === 0;
      }
      buttons.forEach((btn, i) => {
        btn.addEventListener('click', () => {
          if (done) return;
          focus = i;
          if (selected.has(i)) selected.delete(i); else selected.add(i);
          btn.classList.toggle('is-selected', selected.has(i));
          updateSubmit();
        });
      });
      submit.addEventListener('click', () => {
        if (done || selected.size === 0) return;
        finish(Array.from(selected).sort((a, b) => a - b));
      });
      keyHandler = (action) => {
        if (!buttons.length) return false;
        if (action === 'up') { focus = (focus - 1 + buttons.length) % buttons.length; paintFocus(buttons, focus); return true; }
        if (action === 'down') { focus = (focus + 1) % buttons.length; paintFocus(buttons, focus); return true; }
        if (action === 'left' || action === 'right') {
          const i = focus;
          if (selected.has(i)) selected.delete(i); else selected.add(i);
          buttons[i].classList.toggle('is-selected', selected.has(i));
          updateSubmit();
          return true;
        }
        if (action === 'confirm') {
          if (selected.size) finish(Array.from(selected).sort((a, b) => a - b));
          return true;
        }
        return false;
      };
      if (keymap) paintFocus(buttons, focus);
    }

    function renderTree() {
      const item = itemsById.get(q.baseId);
      const rootId = q.treeRoot || (item && item.treeRoot) || (item && item.type);
      const nodes = BANK.tree.nodes;
      const rootNode = nodes[rootId];
      if (!rootNode) {
        renderChoices((q.options || []).map((id) => ({ label: (itemsById.get(id) || {}).name || id, value: id })));
        return;
      }
      const treeState = { current: rootId, selected: null, query: '', focus: 0 };
      container.innerHTML = `<div class="tree">
        <input class="tree-search" id="treeSearchInput" type="search" placeholder="搜索名称（中文 / 英文）" autocomplete="off">
        <div class="tree-tip">可以继续下探到具体标本，也可以只选到某一层作答；层级越粗，得分越低。${keymap ? '键盘：→ 展开，确认键先选层、再按确认提交。' : ''}</div>
        <div id="treeBody"></div>
        <div class="tree-footer">
          <div class="tree-selected" id="treeSelected"></div>
          <button class="btn" id="treeChooseLevel" type="button">选这层</button>
          <button class="btn primary" id="treeSubmit" type="button" disabled>确定</button>
        </div>
      </div>`;
      const searchInput = $('#treeSearchInput', container);
      const rootItems = BANK.items.filter((it) => it.treeRoot === rootId);

      function nodeName(id) { return (nodes[id] && nodes[id].name) || id; }
      function currentButtons() { return $$('.tree-node, .tree-leaf', $('#treeBody', container)); }

      function goToNode(id) {
        treeState.current = id;
        treeState.selected = null;
        treeState.query = '';
        treeState.focus = 0;
        if (searchInput) searchInput.value = '';
        renderTreeBody();
      }

      function clickNode(ev) {
        if (done) return;
        const leaf = ev.target.closest('[data-leaf]');
        if (leaf) {
          treeState.selected = leaf.getAttribute('data-leaf');
          const idx = currentButtons().indexOf(leaf);
          if (idx >= 0) treeState.focus = idx;
          renderTreeBody();
          return;
        }
        const node = ev.target.closest('[data-node]');
        if (node) {
          goToNode(node.getAttribute('data-node'));
          return;
        }
        const crumb = ev.target.closest('[data-crumb]');
        if (crumb) goToNode(crumb.getAttribute('data-crumb'));
      }

      function updateFooter() {
        const selectedEl = $('#treeSelected', container);
        const submit = $('#treeSubmit', container);
        const choose = $('#treeChooseLevel', container);
        const current = nodes[treeState.current];
        if (choose) {
          choose.disabled = !current || !!current.leaf;
          choose.textContent = '就选「' + nodeName(treeState.current) + '」这层';
        }
        if (treeState.selected && itemsById.has(treeState.selected)) {
          selectedEl.innerHTML = '已选：<b>' + esc(itemsById.get(treeState.selected).name) + '</b>';
          submit.disabled = false;
        } else if (treeState.selected && nodes[treeState.selected]) {
          selectedEl.innerHTML = '已选层级：<b>' + esc(nodeName(treeState.selected)) + '</b>（只选到这一层）';
          submit.disabled = false;
        } else {
          selectedEl.textContent = '还没有选择；可以继续选具体标本，或直接选当前层';
          submit.disabled = true;
        }
      }

      function breadcrumb() {
        const path = [];
        let id = treeState.current;
        while (id) {
          path.unshift(id);
          id = nodes[id].parentId;
        }
        return `<div class="tree-breadcrumb">${path.map((id, i) => (
          (i ? '<span class="crumb-sep">›</span>' : '') +
          `<button class="crumb-btn" type="button" data-crumb="${esc(id)}">${esc(nodeName(id))}</button>`
        )).join('')}</div>`;
      }

      function renderTreeBody() {
        const body = $('#treeBody', container);
        if (!body) return;
        const query = treeState.query.trim().toLowerCase();
        if (query) {
          const matches = rootItems.filter((it) => (
            String(it.name).toLowerCase().includes(query) ||
            String(it.nameEn || '').toLowerCase().includes(query)
          ));
          if (!matches.length) {
            body.innerHTML = '<div class="zone-loading">没有找到匹配的标本，换个关键词试试。</div>';
          } else {
            body.innerHTML = `<div class="tree-search-results">${matches.slice(0, 80).map((it) => (
              `<button class="tree-leaf ${treeState.selected === it.id ? 'is-selected' : ''}" type="button" data-leaf="${esc(it.id)}">` +
              `<span><span class="leaf-name">${esc(it.name)}</span><span class="tree-path-note">${esc((it.treePath || []).slice(1).join(' › '))}</span></span>` +
              `</button>`
            )).join('')}</div>`;
          }
        } else {
          const current = nodes[treeState.current];
          const children = (current && current.children) || [];
          const title = treeState.current === rootId
            ? '先选大类：'
            : '在「' + nodeName(treeState.current) + '」中选择：';
          body.innerHTML = `${breadcrumb()}<div class="tree-group-title">${esc(title)}</div>` +
            `<div class="tree-list">${children.map((id) => {
              const n = nodes[id];
              if (!n) return '';
              if (n.leaf) {
                return `<button class="tree-leaf ${treeState.selected === id ? 'is-selected' : ''}" type="button" data-leaf="${esc(id)}"><span class="leaf-name">${esc(n.name)}</span></button>`;
              }
              return `<button class="tree-node" type="button" data-node="${esc(id)}"><span>${esc(n.name)}</span><span class="chev">›</span></button>`;
            }).join('')}</div>`;
        }
        updateFooter();
        if (keymap) {
          const btns = currentButtons();
          if (btns.length) paintFocus(btns, Math.max(0, Math.min(btns.length - 1, treeState.focus)));
        }
      }

      keyHandler = (action) => {
        if (
          (action === 'confirm' || action === 'up' || action === 'down') &&
          searchInput && document.activeElement === searchInput
        ) return false;
        const btns = currentButtons();
        if (!btns.length) {
          if (action === 'left') {
            if (treeState.query) {
              treeState.query = '';
              searchInput.value = '';
              treeState.focus = 0;
              renderTreeBody();
            }
            return true;
          }
          return false;
        }
        const n = btns.length;
        treeState.focus = Math.max(0, Math.min(n - 1, treeState.focus));
        if (action === 'up') {
          treeState.focus = (treeState.focus - 1 + n) % n;
          renderTreeBody();
          return true;
        }
        if (action === 'down') {
          treeState.focus = (treeState.focus + 1) % n;
          renderTreeBody();
          return true;
        }
        if (action === 'left') {
          if (treeState.query) {
            treeState.query = '';
            searchInput.value = '';
            treeState.focus = 0;
            renderTreeBody();
            return true;
          }
          const cur = treeState.current;
          if (cur !== rootId && nodes[cur] && nodes[cur].parentId) goToNode(nodes[cur].parentId);
          return true;
        }
        const el = btns[treeState.focus];
        if (!el) return true;
        if (el.hasAttribute('data-node')) {
          const nodeId = el.getAttribute('data-node');
          if (action === 'right') {
            goToNode(nodeId);
            return true;
          }
          if (action === 'confirm') {
            if (treeState.selected === nodeId) {
              finish(nodeId);
            } else {
              treeState.selected = nodeId;
              renderTreeBody();
            }
            return true;
          }
          return true;
        }
        if (el.hasAttribute('data-leaf')) {
          if (action === 'right') {
            treeState.selected = el.getAttribute('data-leaf');
            renderTreeBody();
            return true;
          }
          if (action === 'confirm') {
            treeState.selected = el.getAttribute('data-leaf');
            finish(treeState.selected);
            return true;
          }
        }
        return false;
      };

      $('#treeBody', container).addEventListener('click', clickNode);
      searchInput.addEventListener('input', () => {
        treeState.query = searchInput.value;
        treeState.focus = 0;
        renderTreeBody();
      });
      $('#treeChooseLevel', container).addEventListener('click', () => {
        if (done) return;
        const id = treeState.current;
        if (!id || !nodes[id] || nodes[id].leaf) return;
        treeState.selected = id;
        if (treeState.query) {
          treeState.query = '';
          if (searchInput) searchInput.value = '';
        }
        renderTreeBody();
      });
      $('#treeSubmit', container).addEventListener('click', () => {
        if (done || !treeState.selected) return;
        finish(treeState.selected);
      });
      searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          searchInput.blur();
        }
      });
      applyTreeHint = (id) => {
        if (done || !id || !nodes[id]) return false;
        const node = nodes[id];
        if (node.leaf) {
          if (!node.parentId || !nodes[node.parentId]) return false;
          treeState.current = node.parentId;
        } else {
          treeState.current = id;
        }
        treeState.selected = id;
        treeState.query = '';
        if (searchInput) searchInput.value = '';
        treeState.focus = 0;
        renderTreeBody();
        return true;
      };
      renderTreeBody();
    }

    if (q.type === 'id' && diff === 'hard') renderTree();
    else if (q.type === 'id') {
      renderChoices(q.options.map((id) => ({ label: (itemsById.get(id) || {}).name || id, value: id })));
    } else if (q.type === 'reverse') renderImageChoices();
    else if (q.type === 'prop' || q.type === 'know') {
      renderChoices(q.options.map((text, i) => ({ label: text, value: i })));
    } else if (q.type === 'tag') renderTagOptions();
    else container.innerHTML = '<div class="zone-loading">暂不支持这种题型。</div>';

    return {
      submitTimeout() { if (!done) finish(null); },
      isDone() { return done; },
      applyHintNode(id) { return applyTreeHint ? applyTreeHint(id) : false; },
    };
  }

  // ------------------------------------------------------------
  // solo question screen
  // ------------------------------------------------------------
  function goBackFromGame() {
    const mode = active && active.mode;
    if (active) { stopTimer(active); active = null; }
    if (mode === 'training') showTrainingSetup();
    else if (mode === 'daily') showDailyIntro();
    else if (mode === 'tower') showTowerIntro();
    else if (mode === 'duo') showDuoIntro();
    else goHome();
  }

  function renderSoloQuestion(opts) {
    const s = active;
    const q = opts.question;
    const media = questionMedia(q);
    const hasMedia = !!media;
    const promptHtml = `<div class="prompt ${q.type === 'know' || (q.type === 'tag' && q.category === 'knowledge') ? 'small' : ''}">${esc(q.prompt)}</div>`;
    const html = `<div class="game">
      <div class="game-bar">
        <button class="back-btn" id="gameBack" type="button">← 返回</button>
        <div class="game-title">${esc(opts.title)}<small>${esc(opts.subtitle || '')}</small></div>
        <div class="game-right">${helpButtonHTML('question')}${opts.showTimer ? '<span class="timer" id="timerText">0s</span>' : ''}</div>
      </div>
      ${opts.hudHTML || ''}
      <div class="play-layout ${hasMedia ? '' : 'no-media'}">
        ${hasMedia ? `<div class="stage-card"><img class="stage-img" src="${esc(imgSrc(media.src))}" alt="${esc(q.imageAlt || '待识别的图片')}" draggable="false"></div>` : ''}
        <div class="qa-panel">
          ${promptHtml}
          <div class="answer-zone" id="answerZone"><div class="zone-loading">${hasMedia ? '图片加载中…' : '准备题目中…'}</div></div>
        </div>
      </div>
    </div>`;
    const token = setView(html);
    const back = $('#gameBack');
    if (back) back.addEventListener('click', goBackFromGame);
    s._timerId = null;
    s.startedAt = 0;
    s.answered = false;
    s._zone = null;
    preloadQuestion(q).then(() => {
      if (!isCurrent(token) || active !== s) return;
      const zoneEl = $('#answerZone');
      if (!zoneEl) return;
      s.startedAt = Date.now();
      s._zone = createAnswerZone(zoneEl, q, {
        difficulty: opts.difficulty || s.difficulty,
        onSubmit: (selection) => {
          if (s.answered) return;
          s.answered = true;
          stopTimer(s);
          opts.onAnswer(selection);
        },
      });
      if (opts.onReady) opts.onReady();
      if (opts.showTimer) startElapsedTimer(s);
    });
  }

  // ------------------------------------------------------------
  // page header helper
  // ------------------------------------------------------------
  function pageBarHTML(title, sub) {
    const small = sub ? `<small>${esc(sub)}</small>` : '';
    return `<div class="game-bar"><button class="back-btn" id="pageBack" type="button">← 返回主页</button><div class="game-title">${esc(title)}${small}</div></div>`;
  }
  function bindPageBack() {
    const b = $('#pageBack');
    if (b) b.addEventListener('click', goHome);
  }
  function factorText(f) {
    return '×' + (Math.round(Number(f || 1) * 100) / 100).toFixed(2);
  }

  function openTowerRulesModal() {
    openModal(`<div class="modal-card">
      <div class="modal-top"><h2 style="margin:0;font-size:26px;font-weight:900">无限挑战规则</h2><button class="modal-close" type="button" data-modal-close aria-label="关闭">×</button></div>
      <ul class="rules-list">
        <li>初始生命 1500；每层一题，按「目标分数 − 本题得分」掉血，完全答对不扣血。护盾会先吸收伤害。</li>
        <li>第 1–50 层基础目标分从 250 逐步升到 650，51 层以后固定 650。单选题（含读图、反向看图、知识题等）满分 500，目标分按满分比例折算为 125–325；分类树和多选标签仍按 1000 分制。</li>
        <li>无限挑战计时：25 秒内时间系数 1.0，60 秒后降为 0.65。得分 = 基础分 × 时间系数；完全答对时得分不会低于本题对应的目标分。</li>
        <li>识别题要逐级选分类树；答到同一分支也能拿部分分。单选题 500 分制；多选标签 1000 分制，答错选项会扣分。</li>
        <li>每通过 5 层，从「回复生命 / 获得护盾 / 提升生命上限」里选一项奖励。</li>
        <li>每通过 10 层，额外获得 1 张提示卡（第 10、20、30……层，自动发放，不占每 5 层的奖励选择）。</li>
        <li>提示卡可在答题前使用一次：分类树会自动定位到按最低时间系数也至少能拿 500 分的层级；单选题、图片题和多选题给出文字线索。</li>
        <li>完全答对会让之后的伤害系数降低 0.05（最低 0.5）。</li>
        <li>生命归零即结束；最高到达层数会记入挑战榜。</li>
      </ul>
      <div class="modal-actions"><button class="btn primary" type="button" data-modal-close>知道了</button></div>
    </div>`, { dismissible: true });
  }

  // ------------------------------------------------------------
  // daily challenge
  // ------------------------------------------------------------
  const dailyOrderCache = new Map();

  function dayNumber(day) {
    const m = String(day || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return 0;
    return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000);
  }
  function dailyRecordKey(day, mode) {
    return day + '|' + (mode || 'image');
  }
  function getDailyRecord(day, mode) {
    return dailyRecords[dailyRecordKey(day, mode)] || null;
  }
  function getDailyRecordAny(day) {
    for (const mode of ['image', 'olympiad', 'mixed']) {
      const rec = getDailyRecord(day, mode);
      if (rec) return rec;
    }
    return null;
  }
  function normalizeDailyRecords() {
    let changed = false;
    for (const key of Object.keys(dailyRecords)) {
      const rec = dailyRecords[key];
      if (!rec || typeof rec !== 'object') { delete dailyRecords[key]; changed = true; continue; }
      if (/^\d{4}-\d{2}-\d{2}$/.test(key)) {
        const nextKey = dailyRecordKey(key, 'image');
        if (!dailyRecords[nextKey]) dailyRecords[nextKey] = Object.assign({}, rec, { bankMode: 'image' });
        delete dailyRecords[key];
        changed = true;
        continue;
      }
      const parts = key.split('|');
      if (parts.length === 2 && /^\d{4}-\d{2}-\d{2}$/.test(parts[0]) && ['image', 'olympiad', 'mixed'].includes(parts[1])) {
        if (rec.bankMode !== parts[1]) { rec.bankMode = parts[1]; changed = true; }
      }
    }
    if (changed) saveJson(K.daily, dailyRecords);
    return changed;
  }
  function dailyBankOrder(kind) {
    const examKey = kind === 'olympiad' && bankPrefs.examOnly ? '|exam' : '';
    const cacheKey = kind + '|' + (BANK.version || '') + examKey;
    if (dailyOrderCache.has(cacheKey)) return dailyOrderCache.get(cacheKey);
    let bases = (kind === 'olympiad' ? knowledgeBankBaseIds() : imageBankBaseIds()).slice().sort();
    const order = shuffleWith(bases, rng('daily-order-v3|' + kind + '|' + (BANK.version || '') + examKey));
    dailyOrderCache.set(cacheKey, order);
    return order;
  }
  const DAILY_IMAGE_CATS = ['mineral', 'rock', 'structure', 'fossil', 'weather', 'map'];
  // 每日图片题库按分类均衡抽题，避免被数量最多的偏细矿物题淹没。
  function dailyImageCatsForDay(day, count) {
    const offset = ((dayNumber(day) % DAILY_IMAGE_CATS.length) + DAILY_IMAGE_CATS.length) % DAILY_IMAGE_CATS.length;
    const out = [];
    for (let i = 0; i < count; i++) out.push(DAILY_IMAGE_CATS[(offset + i) % DAILY_IMAGE_CATS.length]);
    return out;
  }
  function dailyCategoryBase(cat, day, salt) {
    const bases = (catalog[cat] || []).slice().sort();
    if (!bases.length) return null;
    const order = shuffleWith(bases, rng('daily-cat-v1|' + cat + '|' + (BANK.version || '')));
    const idx = ((dayNumber(day) + (Number(salt) || 0)) % order.length + order.length) % order.length;
    return order[idx];
  }
  function pickQuestionForBase(baseId, rand, filterFn) {
    let variants = byBase.get(baseId) || [];
    if (filterFn) variants = variants.filter(filterFn);
    if (!variants.length) return null;
    const weights = variants.map((v) => {
      if (v.type === 'id') return 4;
      if (v.type === 'prop') return 2.2;
      if (v.type === 'tag') return 1.5;
      if (v.type === 'reverse') return 1.2;
      return 1;
    });
    return variants[weightedIndex(weights, rand)] || variants[0];
  }
  function buildDailyQuestions(day, mode) {
    const rand = rng(day + '|' + mode + '|daily-v3');
    const dateIndex = dayNumber(day);
    const counts = mode === 'mixed' ? { image: 3, olympiad: 3 } : mode === 'olympiad' ? { olympiad: 6 } : { image: 6 };
    const out = [];
    const used = new Set();
    const imageCount = counts.image || 0;
    if (imageCount) {
      // 图片题库每天按分类均衡抽题：矿物最多占 1/6，读图实践、岩石、构造、古生物、天气轮流出现。
      for (const cat of dailyImageCatsForDay(day, imageCount)) {
        const baseId = dailyCategoryBase(cat, day, 0);
        if (!baseId || used.has(baseId)) continue;
        const q = pickQuestionForBase(baseId, rng(day + '|' + mode + '|' + baseId + '|cat'));
        if (!q) continue;
        used.add(baseId);
        out.push(q);
      }
      if (out.length < imageCount) {
        const order = dailyBankOrder('image');
        for (const baseId of order) {
          if (out.length >= imageCount) break;
          if (used.has(baseId)) continue;
          const q = pickQuestionForBase(baseId, rng(day + '|' + mode + '|' + baseId + '|v3'));
          if (!q) continue;
          used.add(baseId);
          out.push(q);
        }
      }
    }
    const olympiadCount = counts.olympiad || 0;
    if (olympiadCount) {
      const order = dailyBankOrder('olympiad');
      const start = ((dateIndex * Math.max(1, olympiadCount)) % Math.max(1, order.length) + Math.max(1, order.length)) % Math.max(1, order.length);
      for (let i = 0; i < olympiadCount && order.length; i++) {
        const baseId = order[(start + i) % order.length];
        if (used.has(baseId)) continue;
        const q = pickQuestionForBase(baseId, rng(day + '|' + mode + '|' + baseId + '|v3'));
        if (!q) continue;
        used.add(baseId);
        out.push(q);
      }
    }
    for (const kind of ['image', 'olympiad']) {
      if (out.length >= 6) break;
      const order = dailyBankOrder(kind);
      for (const baseId of order) {
        if (out.length >= 6) break;
        if (used.has(baseId)) continue;
        const q = pickQuestionForBase(baseId, rng(day + '|' + mode + '|' + baseId + '|fill'));
        if (!q) continue;
        used.add(baseId);
        out.push(q);
      }
    }
    return shuffleWith(out.slice(0, 6), rand);
  }

  function showDailyIntro() {
    const day = todayStr();
    const yesterday = shiftDay(day, -1);
    const bankMode = bankModeFromPrefs();
    const online = onlineAuthAvailable();
    const guestLocked = online && !authUser;
    const rec = recordsEnabled() ? getDailyRecordAny(day) : null;
    const completedMode = rec ? (rec.bankMode || 'image') : bankMode;
    let todayBlock;
    if (rec) {
      todayBlock = `
        <div class="inline-status"><span class="badge green">今日已完成</span><span class="badge dark">${esc(bankModeLabel(completedMode))}</span></div>
        <div class="metric-grid">
          <div class="metric accent"><span class="value">${fmt(rec.score)}</span><span class="label">总分 / ${fmt(rec.maxScore || (rec.total || 6) * 1000)}</span></div>
          <div class="metric"><span class="value">${fmt(rec.correct)} / ${fmt(rec.total)}</span><span class="label">满分命中</span></div>
          <div class="metric"><span class="value">${fmtDuration(rec.durationMs)}</span><span class="label">总用时</span></div>
        </div>
        <div id="dailySubmitArea"></div>
        <div class="intro-actions">
          <button class="btn" id="btnDailyRank" type="button">今日排名</button>
        </div>`;
    } else if (guestLocked) {
      todayBlock = `
        <div class="intro-actions">
          <button class="btn primary big" id="btnDailyLogin" type="button">登录后挑战今日</button>
          <button class="btn" id="btnDailyRank" type="button">今日排名</button>
        </div>`;
    } else {
      todayBlock = `
        <div class="intro-actions">
          <button class="btn primary big" id="btnDailyStart" type="button">开始今日挑战</button>
          <button class="btn" id="btnDailyRank" type="button">今日排名</button>
        </div>`;
    }
    const html = `${pageBarHTML('每日挑战', dateLabel(day))}
      <div class="intro-wrap"><div class="intro-card">
        <div class="title-with-help"><h1 class="intro-title">每日挑战</h1>${helpButtonHTML('daily')}</div>
        ${bankSelectorHTML()}
        ${todayBlock}
        <div class="rule-card" style="margin-top:16px">
          <b>往期练习</b>
          <div class="duo-finite" style="margin-top:10px">
            <label class="duo-round-row" for="dailyPastDate"><span>选择日期</span><input id="dailyPastDate" type="date" value="${yesterday}" max="${yesterday}"></label>
            <button class="btn" id="btnDailyPast" type="button">做往期题目</button>
          </div>
        </div>
      </div></div>`;
    setView(html);
    bindPageBack();
    bindBankSelector(showDailyIntro);
    const rank = $('#btnDailyRank'); if (rank) rank.addEventListener('click', () => showLeaderboard('daily', completedMode));
    const start = $('#btnDailyStart'); if (start) start.addEventListener('click', () => startDaily(true));
    const login = $('#btnDailyLogin'); if (login) login.addEventListener('click', () => openAuth('login', showDailyIntro));
    const past = $('#btnDailyPast');
    if (past) past.addEventListener('click', () => {
      const input = $('#dailyPastDate');
      const chosen = input ? input.value : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(chosen) || chosen >= day) {
        if (input) input.value = yesterday;
        return;
      }
      startDaily(false, chosen);
    });
    const submitArea = $('#dailySubmitArea');
    if (rec && submitArea) mountDailySubmitForm(submitArea, rec);
  }

  function startDaily(official, dayOverride) {
    const today = todayStr();
    const day = /^\d{4}-\d{2}-\d{2}$/.test(dayOverride || '') ? dayOverride : today;
    if (day > today) { showDailyIntro(); return; }
    const isToday = day === today;
    if (isToday) {
      if (onlineAuthAvailable() && !authUser) { openAuth('login', showDailyIntro); return; }
      if (!official) { showDailyIntro(); return; }
      if (!recordsEnabled() || getDailyRecordAny(day)) { showDailyIntro(); return; }
    }
    const bankMode = bankModeFromPrefs();
    const questions = buildDailyQuestions(day, bankMode);
    if (!questions.length) return;
    const maxScore = questions.reduce((sum, q) => sum + questionMaxScore(q, 'hard'), 0);
    active = {
      mode: 'daily',
      official: isToday && !!official && recordsEnabled() && !getDailyRecordAny(day),
      day,
      bankMode,
      difficulty: 'hard',
      questions,
      index: 0,
      totalScore: 0,
      maxScore,
      correctCount: 0,
      totalTime: 0,
      startedAt: 0,
      answered: false,
      _timerId: null,
      _zone: null,
    };
    renderDailyQuestion();
  }

  function renderDailyQuestion() {
    const g = active;
    if (!g || g.mode !== 'daily') return;
    const q = g.questions[g.index];
    if (!q) { finishDaily(); return; }
    renderSoloQuestion({
      title: '每日挑战',
      subtitle: `第 ${g.index + 1} / ${g.questions.length} 题 · 困难版 · ${g.official ? '今日正式挑战' : (g.day === todayStr() ? '练习不计榜' : '往期练习 · 不计榜')}`,
      difficulty: 'hard',
      question: q,
      showTimer: true,
      hudHTML: '',
      onAnswer: handleDailyAnswer,
    });
  }

  function handleDailyAnswer(selection) {
    const g = active;
    if (!g || g.mode !== 'daily') return;
    const q = g.questions[g.index];
    const elapsed = Date.now() - g.startedAt;
    const res = evaluateQuestion(q, selection, elapsed, 'hard', true);
    recordAnswerStats(q, res);
    g.totalScore += res.score;
    g.totalTime += elapsed;
    if (res.perfect) g.correctCount += 1;
    const last = g.index + 1 >= g.questions.length;
    openAnswerModal({
      question: q,
      result: res,
      selection,
      difficulty: 'hard',
      headerRight: `第 ${g.index + 1} / ${g.questions.length} 题`,
      cells: [
        { label: '本题得分', value: res.score, tone: 'accent' },
        { label: '时间系数', value: factorText(res.factor), tone: '' },
        { label: '累计得分', value: g.totalScore, tone: '' },
      ],
      showPaths: true,
      actions: [{
        label: last ? '查看成绩' : '下一题',
        primary: true,
        onClick: () => {
          if (last) finishDaily();
          else { g.index += 1; g.answered = false; renderDailyQuestion(); }
        },
      }],
    });
  }

  function finishDaily() {
    const g = active;
    if (!g || g.mode !== 'daily') return;
    const day = g.day;
    const bankMode = g.bankMode || 'image';
    const recordKey = dailyRecordKey(day, bankMode);
    let record = null;
    if (g.official && recordsEnabled()) {
      if (!dailyRecords[recordKey]) {
        dailyRecords[recordKey] = {
          date: day,
          bankMode,
          score: g.totalScore,
          maxScore: g.maxScore,
          correct: g.correctCount,
          total: g.questions.length,
          durationMs: Math.round(g.totalTime),
          completedAt: Date.now(),
          submitted: false,
        };
        saveJson(K.daily, dailyRecords);
        scheduleCloudSave();
      }
      record = dailyRecords[recordKey];
    }
    const summary = {
      official: g.official,
      score: g.totalScore,
      maxScore: g.maxScore,
      correct: g.correctCount,
      total: g.questions.length,
      durationMs: Math.round(g.totalTime),
      bankMode,
    };
    active = null;
    setView(`${pageBarHTML('每日挑战', '成绩')}
      <div class="summary-wrap"><div class="summary-card">
        <div class="summary-head">
          <span class="badge ${summary.official ? 'green' : 'plain'}">${summary.official ? '今日挑战完成' : '练习完成 · 不计榜'}</span>
          <span class="badge dark">困难版 · ${esc(bankModeLabel(bankMode))}</span>
        </div>
        <h1 class="summary-title">${summary.official ? '今日挑战完成' : '这一轮练完了'}</h1>
        <p class="summary-sub">${dateLabel(day)} · ${esc(bankModeLabel(bankMode))} · 共 ${summary.total} 题</p>
        <div class="metric-grid">
          <div class="metric accent"><span class="value">${fmt(summary.score)}</span><span class="label">总分 / ${fmt(summary.maxScore || summary.total * 1000)}</span></div>
          <div class="metric"><span class="value">${fmt(summary.correct)} / ${fmt(summary.total)}</span><span class="label">满分命中</span></div>
          <div class="metric"><span class="value">${fmtDuration(summary.durationMs)}</span><span class="label">总用时</span></div>
        </div>
        ${summary.official && record ? '<div class="summary-block"><h3>每日排行榜</h3><div id="dailySubmitArea"></div></div>' : ''}
        <div class="summary-block">
          <div class="summary-actions">
            ${summary.official ? '' : '<button class="btn primary" id="btnDailyPractice2" type="button">再练一次</button>'}
            <button class="btn" id="btnDailyRank2" type="button">每日排名</button>
            <button class="btn" id="btnDailyBack" type="button">返回每日</button>
          </div>
        </div>
      </div></div>`);
    bindPageBack();
    const rank = $('#btnDailyRank2'); if (rank) rank.addEventListener('click', () => showLeaderboard('daily', bankMode));
    const practice = $('#btnDailyPractice2'); if (practice) practice.addEventListener('click', () => startDaily(false, day));
    const back = $('#btnDailyBack'); if (back) back.addEventListener('click', showDailyIntro);
    const area = $('#dailySubmitArea');
    if (area && record) mountDailySubmitForm(area, record);
  }

  // ------------------------------------------------------------
  // training
  // ------------------------------------------------------------
  function trainingAllowedCategories() {
    const cats = ['all'];
    if (bankPrefs.image) cats.push('mineral', 'rock', 'structure', 'fossil', 'weather', 'meteorite', 'map');
    if (bankPrefs.olympiad) cats.push('knowledge');
    return cats;
  }
  function loadTrainingPrefs() {
    const p = loadJson(K.trainingPrefs, {});
    const allowed = trainingAllowedCategories();
    const category = allowed.includes(p.category) ? p.category : 'all';
    const count = [10, 20, 30].includes(Number(p.count)) ? Number(p.count) : 20;
    const knowledgeCollection = ['all', 'official', 'paper', 'basic'].includes(p.knowledgeCollection)
      ? p.knowledgeCollection : 'all';
    return { category, count, knowledgeCollection, excludeDone: p.excludeDone === true };
  }
  function saveTrainingPrefs(prefs) { saveJson(K.trainingPrefs, prefs); }

  function baseHasUnattemptedQuestion(baseId) {
    const variants = byBase.get(baseId) || [];
    return variants.some((q) => !attemptedQuestionSet.has(q.id));
  }

  function trainingBaseIdsForFilter(baseIds, excludeDone) {
    if (!excludeDone || !recordsEnabled()) return baseIds;
    return baseIds.filter(baseHasUnattemptedQuestion);
  }

  function trainingCategoryCounts(prefs) {
    const collection = (prefs && prefs.knowledgeCollection) || 'all';
    const excludeDone = !!(prefs && prefs.excludeDone && recordsEnabled());
    const counts = { all: 0, mineral: 0, rock: 0, structure: 0, fossil: 0, weather: 0, meteorite: 0, map: 0, knowledge: 0, wrong: validWrongQuestionIds().length };
    const cats = [];
    if (bankPrefs.image) cats.push('mineral', 'rock', 'structure', 'fossil', 'weather', 'meteorite', 'map');
    if (bankPrefs.olympiad) cats.push('knowledge');
    for (const cat of cats) {
      const baseIds = cat === 'knowledge' ? knowledgeTrainingBaseIds(collection) : (catalog[cat] || []);
      counts[cat] = trainingBaseIdsForFilter(baseIds, excludeDone).length;
      counts.all += counts[cat];
    }
    return counts;
  }

  function showTrainingSetup() {
    const prefs = loadTrainingPrefs();
    const counts = trainingCategoryCounts(prefs);
    const cats = [{ key: 'all', title: '全部', unit: '题' }];
    if (bankPrefs.image) {
      cats.push(
        { key: 'mineral', title: '矿物', unit: '母题' },
        { key: 'rock', title: '岩石', unit: '母题' },
        { key: 'structure', title: '地质构造', unit: '母题' },
        { key: 'fossil', title: '古生物', unit: '母题' },
        { key: 'weather', title: '大气与天气', unit: '母题' },
        { key: 'meteorite', title: '陨石', unit: '母题' },
        { key: 'map', title: '读图实践', unit: '道' },
      );
    }
    if (bankPrefs.olympiad) cats.push({ key: 'knowledge', title: '地科奥赛', unit: '道' });
    const collections = [
      { key: 'all', title: '全部' },
      { key: 'official', title: '奥赛真题' },
      { key: 'paper', title: '前沿科研改编' },
      { key: 'basic', title: '基础知识' },
    ];
    const html = `${pageBarHTML('训练场')}
      <div class="setup-card">
        <div class="title-with-help"><h1 class="setup-title">训练场</h1>${helpButtonHTML('training')}</div>
        <div class="difficulty-panel" style="margin-bottom:16px">
          <div><span class="diff-label">难度</span></div>
          ${difficultySegHTML()}
        </div>
        ${bankSelectorHTML({ hideExamOnly: true })}
        ${bankPrefs.olympiad ? `<div class="collection-panel">
          <div class="collection-title">地科奥赛题集</div>
          <div class="choice-row collection-row">
            ${collections.map((c) => `<button class="btn small ${prefs.knowledgeCollection === c.key ? 'primary' : 'soft'}" type="button" data-kcollection="${c.key}">${c.title} · ${fmt(knowledgeTrainingBaseIds(c.key).length)}</button>`).join('')}
          </div>
        </div>` : ''}
        <div class="choice-grid cat-grid">
          ${cats.map((c) => {
            return `
            <button class="choice ${prefs.category === c.key ? 'active' : ''}" type="button" data-cat="${c.key}">
              <span class="choice-count">${fmt(counts[c.key]) + ' ' + (c.unit || '道')}</span>
              <span class="choice-title">${c.title}</span>
            </button>`;
          }).join('')}
        </div>
        <button class="wrongbook-entry" id="btnWrongBook" type="button" data-locked="${recordsEnabled() ? '0' : '1'}">
          <span class="wrongbook-entry-title">错题本</span>
          <span class="wrongbook-entry-count">${recordsEnabled() ? fmt(counts.wrong) + ' 道 · 查看' : '登录后查看'}</span>
        </button>
        ${recordsEnabled()
          ? `<label class="training-exclude" for="trainingExcludeDone">
              <input id="trainingExcludeDone" type="checkbox" ${prefs.excludeDone ? 'checked' : ''}>
              <span>去除已做题目</span>
              <em>已做 ${fmt(attemptedQuestionSet.size)} 道</em>
            </label>`
          : '<button class="training-exclude locked" id="btnTrainingExcludeLogin" type="button"><span>去除已做题目</span><em>登录后开放</em></button>'}
        <div class="choice-row" style="margin-top:16px">
          ${[10, 20, 30].map((n) => `<button class="btn ${prefs.count === n ? 'primary' : 'soft'}" type="button" data-count="${n}">${n} 题</button>`).join('')}
        </div>
        <div class="intro-actions">
          <button class="btn primary big" id="btnTrainingStart" type="button">开始训练</button>
        </div>
      </div>`;
    setView(html);
    bindPageBack();
    bindDifficultySeg(app, showTrainingSetup);
    bindBankSelector(showTrainingSetup);
    $$('[data-cat]', app).forEach((btn) => btn.addEventListener('click', () => {
      if (btn.disabled) return;
      prefs.category = btn.getAttribute('data-cat');
      saveTrainingPrefs(prefs);
      showTrainingSetup();
    }));
    $$('[data-kcollection]', app).forEach((btn) => btn.addEventListener('click', () => {
      prefs.knowledgeCollection = btn.getAttribute('data-kcollection');
      saveTrainingPrefs(prefs);
      showTrainingSetup();
    }));
    const wrongBtn = $('#btnWrongBook');
    if (wrongBtn) wrongBtn.addEventListener('click', () => {
      if (wrongBtn.dataset.locked === '1') openAuth('login', showWrongBook);
      else showWrongBook();
    });
    const excludeLogin = $('#btnTrainingExcludeLogin');
    if (excludeLogin) excludeLogin.addEventListener('click', () => openAuth('login', showTrainingSetup));
    const excludeDone = $('#trainingExcludeDone');
    if (excludeDone) excludeDone.addEventListener('change', () => {
      prefs.excludeDone = excludeDone.checked;
      saveTrainingPrefs(prefs);
      showTrainingSetup();
    });
    $$('[data-count]', app).forEach((btn) => btn.addEventListener('click', () => {
      prefs.count = Number(btn.getAttribute('data-count'));
      saveTrainingPrefs(prefs);
      showTrainingSetup();
    }));
    const startBtn = $('#btnTrainingStart');
    if (startBtn) startBtn.addEventListener('click', () => {
      const qs = buildTrainingQuestions(prefs.category, prefs.count, prefs.knowledgeCollection, prefs.excludeDone);
      if (!qs.length) {
        startBtn.textContent = '这个模块暂时没有题目';
        startBtn.disabled = true;
        return;
      }
      startTraining(qs, prefs.category);
    });
  }

  function wrongCardHTML(q) {
    const media = q.type === 'id' || q.type === 'reverse' ? null : questionMedia(q);
    const image = media
      ? `<div class="wrong-media"><img src="${esc(imgSrc(media.src))}" alt="${esc(q.imageAlt || '题目图片')}" draggable="false"></div>`
      : '';
    const answer = answerReviewHTML(q, [], { reviewOnly: true });
    const tree = q.type === 'id' ? correctTreePathHTML(q) : '';
    const meta = [CAT_LABEL[q.category] || '题目', q.topic].filter(Boolean).join(' · ');
    return `<article class="wrong-card" data-wrong-card="${esc(q.id)}">
      <div class="wrong-card-head">
        <span class="wrong-meta">${esc(meta)}</span>
        <button class="btn small danger" type="button" data-del-wrong="${esc(q.id)}">删除</button>
      </div>
      <div class="wrong-prompt">${esc(q.prompt || '')}</div>
      ${image}
      <div class="section-label">答案</div>
      ${answer}
      ${tree}
      ${q.explanation ? `<div class="explain">${esc(q.explanation)}</div>` : ''}
      ${q.source ? `<div class="result-note" style="margin-top:8px">来源：${esc(q.source)}</div>` : ''}
      ${itemCreditHTML(q)}
      <label class="wrong-note-label" for="wrong-note-${esc(q.id)}">我的标注</label>
      <textarea class="wrong-note" id="wrong-note-${esc(q.id)}" data-wrong-note="${esc(q.id)}" rows="2" placeholder="写标注…">${esc(wrongNotes[q.id] || '')}</textarea>
      <span class="wrong-note-status" aria-live="polite"></span>
    </article>`;
  }

  function showWrongBook() {
    if (!recordsEnabled()) { openAuth('login', showWrongBook); return; }
    const ids = validWrongQuestionIds();
    const cards = ids.map((id) => questionsById.get(id)).filter(Boolean).map(wrongCardHTML).join('');
    setView(`${pageBarHTML('错题本', `${fmt(ids.length)} 道`)}
      <div class="wrongbook-wrap">
        <div class="wrongbook-toolbar">
          <button class="btn soft" id="btnWrongToTraining" type="button">← 训练场</button>
          ${helpButtonHTML('wrongbook')}
        </div>
        ${cards || '<div class="empty">错题本还是空的。</div>'}
      </div>`);
    bindPageBack();
    const toTraining = $('#btnWrongToTraining');
    if (toTraining) toTraining.addEventListener('click', showTrainingSetup);
    $$('[data-wrong-note]', app).forEach((ta) => {
      const status = ta.parentElement ? $('.wrong-note-status', ta.parentElement) : null;
      ta.addEventListener('input', () => {
        const qid = ta.getAttribute('data-wrong-note');
        const value = ta.value.slice(0, 1200);
        if (value.trim()) wrongNotes[qid] = value;
        else delete wrongNotes[qid];
        saveJson(K.wrongNotes, wrongNotes);
        scheduleCloudSave();
        if (status) status.textContent = '已保存';
      });
    });
    $$('[data-del-wrong]', app).forEach((btn) => {
      btn.addEventListener('click', () => {
        const qid = btn.getAttribute('data-del-wrong');
        if (!window.confirm('从错题本删除这道题？')) return;
        wrongBook = wrongBook.filter((id) => id !== qid);
        delete wrongNotes[qid];
        saveJson(K.wrong, wrongBook);
        saveJson(K.wrongNotes, wrongNotes);
        scheduleCloudSave();
        showWrongBook();
      });
    });
  }

  function recentBaseSet() {
    return new Set(recentBaseList);
  }
  function addRecentBases(ids) {
    const fresh = Array.from(new Set(ids || []));
    if (!fresh.length) return;
    recentBaseList = fresh.concat(recentBaseList.filter((id) => !fresh.includes(id))).slice(0, 300);
    saveJson(K.recentBases, recentBaseList);
  }
  function drawTrainingPool(pool, n, rand, excludeDone) {
    const exclude = !!excludeDone && recordsEnabled();
    const available = trainingBaseIdsForFilter(pool, exclude);
    if (!available.length) return [];
    const recent = recentBaseSet();
    const fresh = shuffleWith(available.filter((id) => !recent.has(id)), rand);
    const older = shuffleWith(available.filter((id) => recent.has(id)), rand);
    const picked = fresh.concat(older).slice(0, n);
    const out = [];
    for (const id of picked) {
      const q = pickQuestionForBase(id, rand, exclude ? (item) => !attemptedQuestionSet.has(item.id) : null);
      if (q) out.push(q);
    }
    addRecentBases(picked);
    return out;
  }
  function buildTrainingQuestions(category, count, knowledgeCollection, excludeDone) {
    const rand = rng(String(Date.now()) + '|' + Math.random());
    const n = Math.max(1, Number(count) || 20);
    const collection = knowledgeCollection || 'all';
    const exclude = !!excludeDone && recordsEnabled();
    if (category === 'knowledge') {
      if (!bankPrefs.olympiad) return [];
      return drawTrainingPool(knowledgeTrainingBaseIds(collection), n, rand, exclude);
    }
    if (category === 'wrong') {
      if (!recordsEnabled()) return [];
      return shuffleWith(validWrongQuestionIds(), rand).slice(0, n).map((id) => questionsById.get(id)).filter(Boolean);
    }
    if (category === 'all') {
      const banks = [];
      if (bankPrefs.image) banks.push('image');
      if (bankPrefs.olympiad) banks.push('olympiad');
      if (!banks.length) return [];
      if (banks.length === 1) {
        return drawTrainingPool(banks[0] === 'olympiad' ? knowledgeTrainingBaseIds(collection) : bankBaseIds(banks[0]), n, rand, exclude);
      }
      const first = Math.ceil(n / 2);
      const imageQs = drawTrainingPool(imageBankBaseIds(), first, rand, exclude);
      const olympiadQs = drawTrainingPool(knowledgeTrainingBaseIds(collection), n - first, rand, exclude);
      const out = imageQs.concat(olympiadQs);
      if (out.length < n) {
        const missing = n - out.length;
        const moreImage = imageQs.length ? drawTrainingPool(imageBankBaseIds(), missing, rand, exclude) : [];
        const moreOlympiad = moreImage.length < missing ? drawTrainingPool(knowledgeTrainingBaseIds(collection), missing - moreImage.length, rand, exclude) : [];
        out.push(...moreImage, ...moreOlympiad);
      }
      return shuffleWith(out, rand).slice(0, n);
    }
    if (!bankPrefs.image) return [];
    return drawTrainingPool(catalog[category] || [], n, rand, exclude);
  }

  function startTraining(questions, category) {
    active = {
      mode: 'training',
      difficulty,
      category,
      questions,
      index: 0,
      correctCount: 0,
      total: questions.length,
      startedAt: 0,
      answered: false,
      _timerId: null,
      _zone: null,
    };
    renderTrainingQuestion();
  }

  function renderTrainingQuestion() {
    const g = active;
    if (!g || g.mode !== 'training') return;
    const q = g.questions[g.index];
    if (!q) { finishTraining(); return; }
    renderSoloQuestion({
      title: '训练场',
      subtitle: `${CAT_LABEL[g.category] || '全部'} · 第 ${g.index + 1} / ${g.total} 题 · ${diffShort(g.difficulty)}`,
      difficulty: g.difficulty,
      question: q,
      showTimer: false,
      hudHTML: '',
      onAnswer: handleTrainingAnswer,
    });
  }

  function handleTrainingAnswer(selection) {
    const g = active;
    if (!g || g.mode !== 'training') return;
    const q = g.questions[g.index];
    const elapsed = Date.now() - g.startedAt;
    const res = evaluateQuestion(q, selection, elapsed, g.difficulty, false);
    recordAnswerStats(q, res);
    if (res.perfect) g.correctCount += 1;
    const last = g.index + 1 >= g.total;
    openAnswerModal({
      question: q,
      result: res,
      selection,
      difficulty: g.difficulty,
      headerRight: `第 ${g.index + 1} / ${g.total} 题`,
      cells: [{ label: '本题基础分', value: res.base, tone: res.perfect ? 'accent' : '' }],
      showPaths: true,
      actions: [{
        label: last ? '查看成绩' : '下一题',
        primary: true,
        onClick: () => {
          if (last) finishTraining();
          else { g.index += 1; g.answered = false; renderTrainingQuestion(); }
        },
      }],
    });
  }

  function finishTraining() {
    const g = active;
    if (!g || g.mode !== 'training') return;
    const summary = { total: g.total, correct: g.correctCount, category: g.category };
    active = null;
    const rate = summary.total ? Math.round(summary.correct / summary.total * 100) : 0;
    setView(`${pageBarHTML('训练场', '本轮成绩')}
      <div class="summary-wrap"><div class="summary-card">
        <div class="summary-head"><span class="badge green">本轮完成</span><span class="badge dark">${CAT_LABEL[summary.category] || '全部'}</span></div>
        <h1 class="summary-title">这一组练完了</h1>
        <div class="metric-grid">
          <div class="metric accent"><span class="value">${fmt(summary.correct)} / ${fmt(summary.total)}</span><span class="label">完全正确</span></div>
          <div class="metric"><span class="value">${rate}%</span><span class="label">正确率</span></div>
          ${recordsEnabled()
            ? `<div class="metric"><span class="value">${fmt(validWrongQuestionIds().length)}</span><span class="label">错题本现有题数</span></div>`
            : '<div class="metric"><span class="value">—</span><span class="label">错题本 · 登录后</span></div>'}
        </div>
        <div class="summary-actions">
          <button class="btn primary" id="btnTrainAgain" type="button">再练一组</button>
          ${recordsEnabled() ? `<button class="btn" id="btnTrainWrong" type="button">查看错题本</button>` : ''}
        </div>
      </div></div>`);
    bindPageBack();
    const again = $('#btnTrainAgain'); if (again) again.addEventListener('click', showTrainingSetup);
    const wrong = $('#btnTrainWrong');
    if (wrong) wrong.addEventListener('click', () => {
      showWrongBook();
    });
  }

  // ------------------------------------------------------------
  // tower
  // ------------------------------------------------------------
  // 无限挑战的最高目标分是 650；时间系数下限设为 0.65，
  // 保证完全答对的保底得分正好不低于最高目标分，慢答只影响总分，不再扣血。
  const TOWER_MIN_TIME_FACTOR = 0.65;

  function towerTarget(floor) {
    if (floor <= 50) return Math.round(250 + 400 * (floor - 1) / 49);
    return 650;
  }
  // 单选题等 500 分制题目的目标分按满分比例折算，避免“答对仍扣血”。
  function towerTargetForQuestion(floor, q) {
    const base = towerTarget(floor);
    const max = questionMaxScore(q, 'hard');
    return Math.max(1, Math.round(base * max / 1000));
  }
  function towerCoeff(floor, mitigation) {
    const base = floor >= 51 ? 1.05 + 0.05 * (floor - 51) : 1;
    return Math.max(0.5, base - 0.05 * (mitigation || 0));
  }

  const TOWER_HINT_MIN_SCORE = 500;

  function towerNodeName(id) {
    const node = BANK.tree && BANK.tree.nodes && BANK.tree.nodes[id];
    return (node && node.name) || id;
  }

  function towerHintNodeFor(q) {
    const item = itemsById.get(q.baseId);
    const tree = item && item.tree;
    if (!tree || !tree.length) return null;
    const depth = tree.length;
    // 以最低时间系数为基准，保证提示定位到的层级实际得分仍不低于 500。
    const requiredBase = Math.ceil(TOWER_HINT_MIN_SCORE / TOWER_MIN_TIME_FACTOR);
    for (let levels = 1; levels <= depth; levels++) {
      const base = levels >= depth
        ? 1000
        : Math.round(100 + 900 * Math.pow((levels - 1) / (depth - 1), 1.3));
      if (base >= requiredBase) {
        return {
          nodeId: tree[levels - 1],
          levels,
          depth,
          base,
          path: tree.slice(0, levels),
        };
      }
    }
    return null;
  }

  function towerItemHintParts(item, q) {
    const facts = item.facts || {};
    const variant = q.variant || '';
    const parts = [];
    const add = (text) => {
      if (text && !parts.includes(text)) parts.push(text);
    };
    if (facts.formula && variant !== 'formula') add('化学式为 ' + facts.formula);
    if (facts.hardness && variant !== 'hardness') add('莫氏硬度约 ' + facts.hardness);
    if (facts.streak && variant !== 'streak') add('条痕通常为' + facts.streak);
    if (facts.crystal && variant !== 'crystal') add('属于' + facts.crystal);
    if (facts.chemicalClass && variant !== 'class') add('按成分属' + facts.chemicalClass);
    if (facts.rockClass && variant !== 'rockclass') add('属于' + facts.rockClass);
    if (facts.subClass) add('属于' + facts.subClass);
    if (facts.group && variant !== 'group') add('类别为' + facts.group);
    if (facts.definition && variant !== 'desc') add('特征：' + facts.definition);
    if (item.age) add('时代：' + item.age);
    if (item.group && variant !== 'group') add('类群：' + item.group);
    if (!parts.length && item.treePath && item.treePath.length) {
      add('分类位置：' + item.treePath.join(' › '));
    }
    return parts.slice(0, q.type === 'tag' ? 3 : 2);
  }

  function towerHintForQuestion(q) {
    if (!q) return null;
    if (q.type === 'id') {
      const h = towerHintNodeFor(q);
      if (h) {
        const path = h.path.map(towerNodeName).map(esc).join(' › ');
        const minScore = Math.round(h.base * TOWER_MIN_TIME_FACTOR);
        return {
          kind: 'tree',
          nodeId: h.nodeId,
          text: `<b>提示卡：</b>正确答案在「${path}」这一支；已帮你选到这一层，直接提交时即使按最低时间系数也至少能拿 <b>${fmt(minScore)}</b> 分。`,
        };
      }
    }
    const item = itemsById.get(q.baseId);
    const parts = item ? towerItemHintParts(item, q) : [];
    if (parts.length) {
      const lead = q.type === 'tag' ? '可以从这些特征判断：' : '这个对象的线索：';
      return { kind: 'text', text: `<b>提示卡：</b>${esc(lead)}${parts.map(esc).join('；')}。` };
    }
    if (q.explanation) {
      const first = String(q.explanation).split(/[。！？!?]/)[0];
      return { kind: 'text', text: `<b>提示卡：</b>${esc(first)}。` };
    }
    return { kind: 'text', text: '<b>提示卡：</b>结合图片和题干关键词判断。' };
  }

  function showTowerHintBox(html) {
    const box = $('#towerHintBox');
    if (!box) return;
    box.innerHTML = html;
    box.hidden = false;
  }

  function updateTowerHintButton() {
    const btn = $('#btnTowerHint');
    if (!btn) return;
    const g = active;
    const n = g && g.mode === 'tower' ? (Number(g.hints) || 0) : 0;
    btn.innerHTML = '提示卡 <b>×' + fmt(n) + '</b>';
    btn.disabled = !g || g.mode !== 'tower' || !g._zone || g.answered || !!g.hintUsed || n <= 0;
  }

  function useTowerHint() {
    const g = active;
    if (!g || g.mode !== 'tower' || g.answered || g.hintUsed || !(g.hints > 0)) return;
    const q = questionsById.get(g.plan[g.floor - 1]);
    const zone = g._zone;
    if (!q || !zone) return;
    const hint = towerHintForQuestion(q);
    if (!hint) return;
    if (hint.kind === 'tree') {
      if (typeof zone.applyHintNode !== 'function' || !zone.applyHintNode(hint.nodeId)) return;
    }
    g.hints -= 1;
    g.hintUsed = true;
    showTowerHintBox(hint.text);
    updateTowerHintButton();
    saveTowerState();
  }
  function buildTowerPlan(seed, bankMode) {
    const rand = rng(seed);
    const used = new Set();
    const plan = [];
    const mode = bankMode || 'image';
    const cats = ['mineral', 'rock', 'structure', 'fossil', 'weather', 'map', 'meteorite'];
    for (let floor = 1; floor <= 120; floor++) {
      const cap = floor <= 5 ? 1 : floor <= 15 ? 2 : 3;
      let chosenKind = mode;
      if (mode === 'mixed') chosenKind = rand() < 0.5 ? 'image' : 'olympiad';
      let baseId = null;
      if (chosenKind === 'olympiad') {
        let pool = knowledgeBankBaseIds().filter((id) => !used.has(id) && (baseInfo.get(id) || {}).difficulty <= cap);
        if (!pool.length) pool = knowledgeBankBaseIds().filter((id) => !used.has(id));
        if (pool.length) baseId = pool[Math.floor(rand() * pool.length)];
        if (!baseId && mode === 'mixed') {
          // 另一个题库还有题就继续，不让题库组合卡住挑战。
          chosenKind = 'image';
        }
      }
      if (!baseId && chosenKind === 'image') {
        const structureWeight = 1.2 + Math.min(1.2, floor / 70);
        const fossilWeight = 1.0 + Math.min(0.8, floor / 90);
        const weatherWeight = 1.4 + Math.min(0.8, floor / 80);
        // 降低偏细矿物的权重，提高岩石、地质构造、天气以及读图/实践题的比重。
        const weights = [1.6, 2.7, structureWeight + 0.2, fossilWeight + 0.2, weatherWeight + 0.2, 2.2, 0.2];
        let chosenCat = weightedPick(cats, weights, rand);
        let pool = (catalog[chosenCat] || []).filter((id) => !used.has(id) && (baseInfo.get(id) || {}).difficulty <= cap);
        if (!pool.length) {
          for (const cat of cats) {
            if (cat === chosenCat) continue;
            const p = (catalog[cat] || []).filter((id) => !used.has(id) && (baseInfo.get(id) || {}).difficulty <= cap);
            if (p.length) { chosenCat = cat; pool = p; break; }
          }
        }
        if (!pool.length) {
          for (const cat of cats) {
            const p = (catalog[cat] || []).filter((id) => !used.has(id));
            if (p.length) { chosenCat = cat; pool = p; break; }
          }
        }
        if (!pool.length) break;
        baseId = pool[Math.floor(rand() * pool.length)];
      }
      if (!baseId) break;
      used.add(baseId);
      const q = pickQuestionForBase(baseId, rand);
      if (!q) continue;
      plan.push(q.id);
    }
    return plan;
  }

  function loadTowerSave() {
    if (!recordsEnabled()) return null;
    const raw = loadJson(K.towerSave, null);
    if (!raw || typeof raw !== 'object') return null;
    // 题库可以定期更新；只要计划中的题目还在，旧挑战进度就继续有效。
    if (!Array.isArray(raw.plan) || !raw.plan.length) return null;
    if (!(raw.floor >= 1 && raw.floor <= raw.plan.length)) return null;
    if (!raw.plan.every((id) => questionsById.has(id))) return null;
    return raw;
  }
  function saveTowerState() {
    if (!active || active.mode !== 'tower' || !recordsEnabled()) return;
    saveJson(K.towerSave, {
      bankVersion: BANK.version,
      plan: active.plan,
      floor: active.floor,
      hp: active.hp,
      maxHp: active.maxHp,
      shield: active.shield,
      mitigation: active.mitigation,
      totalScore: active.totalScore,
      perfectCount: active.perfectCount,
      hints: Number(active.hints) || 0,
      bankMode: active.bankMode || 'image',
    });
    scheduleCloudSave();
  }

  function showTowerIntro() {
    const save = loadTowerSave();
    const html = `${pageBarHTML('无限挑战')}
      <div class="intro-wrap"><div class="intro-card">
        <div class="title-with-help"><h1 class="intro-title">无限挑战</h1>${helpButtonHTML('tower')}</div>
        ${bankSelectorHTML()}
        ${save ? `<div class="rule-card"><b>上次挑战还在：</b>第 ${fmt(save.floor)} 层，生命 ${fmt(save.hp)} / ${fmt(save.maxHp)}，护盾 ${fmt(save.shield)}，提示卡 ${fmt(Number(save.hints) || 0)} 张 · 题库：${esc(bankModeLabel(save.bankMode || 'image'))}。</div>` : ''}
        <div class="intro-actions">
          ${save ? `<button class="btn primary big" id="btnTowerContinue" type="button">继续上次挑战</button>
            <button class="btn soft" id="btnTowerNew" type="button">重新开始</button>` : `<button class="btn primary big" id="btnTowerStart" type="button">开始挑战</button>`}
          <button class="btn" id="btnTowerRank" type="button">挑战榜</button>
        </div>
      </div></div>`;
    setView(html);
    bindPageBack();
    bindBankSelector(showTowerIntro);
    const rank = $('#btnTowerRank'); if (rank) rank.addEventListener('click', () => showLeaderboard('tower', bankModeFromPrefs()));
    const cont = $('#btnTowerContinue'); if (cont) cont.addEventListener('click', continueTower);
    const start = $('#btnTowerStart'); if (start) start.addEventListener('click', () => startTower());
    const fresh = $('#btnTowerNew'); if (fresh) fresh.addEventListener('click', () => {
      if (window.confirm('重新开始会覆盖上次挑战，确定吗？')) startTower();
    });
  }

  function startTower() {
    const seed = (Math.random() * 0xFFFFFFFF) >>> 0;
    const bankMode = bankModeFromPrefs();
    const plan = buildTowerPlan(seed, bankMode);
    active = {
      mode: 'tower',
      difficulty: 'hard',
      bankMode,
      plan,
      floor: 1,
      hp: 1500,
      maxHp: 1500,
      shield: 0,
      mitigation: 0,
      totalScore: 0,
      perfectCount: 0,
      hints: 0,
      startedAt: 0,
      answered: false,
      _timerId: null,
      _zone: null,
    };
    saveTowerState();
    renderTowerQuestion();
  }
  function continueTower() {
    const save = loadTowerSave();
    if (!save) { showTowerIntro(); return; }
    active = Object.assign({ mode: 'tower', difficulty: 'hard', startedAt: 0, answered: false, _timerId: null, _zone: null }, save);
    active.hints = Number(active.hints) || 0;
    active.bankMode = active.bankMode || 'image';
    renderTowerQuestion();
  }

  function towerHudHTML(g, target) {
    const pct = Math.max(0, Math.min(100, g.hp / g.maxHp * 100));
    const ratio = g.hp / g.maxHp;
    const hpCls = ratio <= 0.3 ? 'low' : ratio <= 0.6 ? 'mid' : '';
    return `<div class="hud-row">
      <span class="hud-chip accent">第 <b>${fmt(g.floor)}</b> 层</span>
      <span class="hud-chip">目标 <b>${fmt(target)}</b> 分</span>
      <div class="hp-wrap"><div class="hp-track"><div class="hp-fill ${hpCls}" style="width:${pct.toFixed(1)}%"></div></div><span class="hp-text">${fmt(g.hp)} / ${fmt(g.maxHp)}</span></div>
      <span class="hud-chip">护盾 <b>${fmt(g.shield)}</b></span>
      <span class="hud-chip">伤害系数 <b>×${towerCoeff(g.floor, g.mitigation).toFixed(2)}</b></span>
      <button class="hud-chip hint-card-btn" id="btnTowerHint" type="button" disabled>提示卡 <b>×${fmt(Number(g.hints) || 0)}</b></button>
    </div>
    <div id="towerHintBox" class="tower-hint-box" hidden></div>`;
  }

  function renderTowerQuestion() {
    const g = active;
    if (!g || g.mode !== 'tower') return;
    const q = questionsById.get(g.plan[g.floor - 1]);
    if (!q) { finishTower('ended'); return; }
    const target = towerTargetForQuestion(g.floor, q);
    g.hintUsed = false;
    renderSoloQuestion({
      title: '无限挑战',
      subtitle: `第 ${fmt(g.floor)} 层 · 目标 ${fmt(target)} 分 · 困难版 · ${bankModeLabel(g.bankMode || 'image')}`,
      difficulty: 'hard',
      question: q,
      showTimer: true,
      hudHTML: towerHudHTML(g, target),
      onReady: updateTowerHintButton,
      onAnswer: handleTowerAnswer,
    });
    const hintBtn = $('#btnTowerHint');
    if (hintBtn) hintBtn.addEventListener('click', useTowerHint);
  }

  function handleTowerAnswer(selection) {
    const g = active;
    if (!g || g.mode !== 'tower') return;
    const q = questionsById.get(g.plan[g.floor - 1]);
    const elapsed = Date.now() - g.startedAt;
    const res = evaluateQuestion(q, selection, elapsed, 'hard', true, TOWER_MIN_TIME_FACTOR);
    recordAnswerStats(q, res);
    const target = towerTargetForQuestion(g.floor, q);
    const coeff = towerCoeff(g.floor, g.mitigation);
    // 完全答对绝不掉血；即使以后调高目标分，这个约定也不会被破坏。
    const rawDamage = res.perfect ? 0 : Math.max(0, target - res.score);
    const damage = Math.round(rawDamage * coeff);
    const absorbed = Math.min(g.shield, damage);
    g.shield -= absorbed;
    g.hp = Math.max(0, g.hp - (damage - absorbed));
    g.totalScore += res.score;
    if (res.perfect) {
      g.perfectCount += 1;
      g.mitigation += 1;
    }
    let actions;
    if (g.hp <= 0) actions = [{ label: '查看结算', primary: true, onClick: () => finishTower('dead') }];
    else if (g.floor % 5 === 0) actions = [{ label: '领取奖励', primary: true, onClick: showTowerReward }];
    else actions = [{ label: '下一层', primary: true, onClick: advanceTower }];
    openAnswerModal({
      question: q,
      result: res,
      selection,
      difficulty: 'hard',
      headerRight: `第 ${fmt(g.floor)} 层`,
      cells: [
        { label: '本题得分', value: res.score, tone: 'accent' },
        { label: '本层目标', value: target, tone: '' },
        { label: '受到伤害', value: damage, tone: damage > 0 ? 'bad' : '' },
      ],
      showPaths: true,
      actions,
    });
  }

  function showTowerReward() {
    const g = active;
    if (!g || g.mode !== 'tower') return;
    const heal = Math.min(g.maxHp - g.hp, Math.round(g.maxHp * 0.2));
    const shieldAdd = Math.min(900 - g.shield, 300);
    const hintBonus = g.floor % 10 === 0 ? 1 : 0;
    const options = [
      { key: 'heal', title: `回复 ${fmt(Math.max(0, Math.round(g.maxHp * 0.2)))} 生命`, sub: heal > 0 ? `当前 ${fmt(g.hp)} / ${fmt(g.maxHp)}，最多不超过上限` : '生命已满，暂时用不上', disabled: heal <= 0 },
      { key: 'shield', title: '获得 300 护盾', sub: shieldAdd > 0 ? `当前护盾 ${fmt(g.shield)}，护盾上限 900` : '护盾已满，暂时用不上', disabled: shieldAdd <= 0 },
      { key: 'fortify', title: '生命上限 +200', sub: `并回复 200 生命（当前 ${fmt(g.hp)} / ${fmt(g.maxHp)}）`, disabled: false },
    ];
    const nextQ = questionsById.get(g.plan[g.floor]);
    const nextTarget = nextQ ? towerTargetForQuestion(g.floor + 1, nextQ) : towerTarget(g.floor + 1);
    openModal(`<div class="modal-card">
      <div class="result-head"><span class="badge green">第 ${fmt(g.floor)} 层通过</span><span class="result-note">选择一项奖励</span></div>
      <h2 class="result-answer">喘口气，继续往下</h2>
      <p class="result-note">生命 ${fmt(g.hp)} / ${fmt(g.maxHp)} · 护盾 ${fmt(g.shield)} · 提示卡 ×${fmt(Number(g.hints) || 0)} · 下一层目标 ${fmt(nextTarget)} 分</p>
      ${hintBonus ? `<div class="rule-card"><b>第 ${fmt(g.floor)} 层额外奖励：</b>提示卡 ×1。选完下面的奖励后会自动放入背包。</div>` : ''}
      <div class="choice-grid" style="margin-top:14px">
        ${options.map((o) => `<button class="choice" type="button" data-reward="${o.key}" ${o.disabled ? 'disabled' : ''}><span class="choice-title">${o.title}</span><span class="choice-sub">${o.sub}</span></button>`).join('')}
      </div>
    </div>`, { dismissible: false });
    $$('[data-reward]', modal).forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        const key = btn.getAttribute('data-reward');
        if (key === 'heal') g.hp = Math.min(g.maxHp, g.hp + Math.round(g.maxHp * 0.2));
        else if (key === 'shield') g.shield = Math.min(900, g.shield + 300);
        else if (key === 'fortify') { g.maxHp += 200; g.hp = Math.min(g.maxHp, g.hp + 200); }
        if (hintBonus) g.hints = (Number(g.hints) || 0) + hintBonus;
        closeModal();
        advanceTower();
      });
    });
  }

  function advanceTower() {
    const g = active;
    if (!g || g.mode !== 'tower') return;
    if (g.floor >= g.plan.length) { finishTower('clear'); return; }
    g.floor += 1;
    saveTowerState();
    renderTowerQuestion();
  }

  function finishTower(reason) {
    const g = active;
    if (!g || g.mode !== 'tower') return;
    const floor = g.floor;
    const totalScore = g.totalScore;
    const perfectCount = g.perfectCount;
    const bankMode = g.bankMode || 'image';
    if (recordsEnabled()) {
      if (floor > (Number(towerBest.bestFloor) || 0)) {
        towerBest = { bestFloor: floor, at: Date.now() };
        saveJson(K.towerBest, towerBest);
      }
      LS.removeItem(K.towerSave);
      scheduleCloudSave();
    } else {
      LS.removeItem(K.towerSave);
    }
    active = null;
    showTowerSummary({ reason, floor, totalScore, perfectCount, bankMode });
  }

  function showTowerSummary(info) {
    const best = Number(towerBest.bestFloor) || 0;
    const title = info.reason === 'dead'
      ? `在第 ${fmt(info.floor)} 层停住了`
      : info.reason === 'clear' ? '登顶了' : '挑战结束';
    setView(`${pageBarHTML('无限挑战', '结算')}
      <div class="summary-wrap"><div class="summary-card">
        <div class="summary-head"><span class="badge ${info.reason === 'dead' ? 'red' : 'green'}">挑战结束</span><span class="badge dark">固定困难 · ${esc(bankModeLabel(info.bankMode || 'image'))}</span></div>
        <h1 class="summary-title">${esc(title)}</h1>
        <div class="metric-grid">
          <div class="metric accent"><span class="value">${fmt(info.floor)}</span><span class="label">到达层数</span></div>
          <div class="metric"><span class="value">${fmt(info.perfectCount)}</span><span class="label">满分命中</span></div>
          <div class="metric"><span class="value">${fmt(info.totalScore)}</span><span class="label">累计得分</span></div>
        </div>
        <div class="rule-card">${recordsEnabled() ? `本地最高：<b>第 ${fmt(best)} 层</b>` : '登录后可保存最高层数。'}</div>
        <div class="summary-block"><h3>登记到挑战榜</h3><div id="towerSubmitArea"></div></div>
        <div class="summary-block">
          <div class="summary-actions">
            <button class="btn primary" id="btnTowerAgain" type="button">再来一次</button>
            <button class="btn" id="btnTowerRank2" type="button">挑战榜</button>
          </div>
        </div>
      </div></div>`);
    bindPageBack();
    const again = $('#btnTowerAgain'); if (again) again.addEventListener('click', startTower);
    const rank = $('#btnTowerRank2'); if (rank) rank.addEventListener('click', () => showLeaderboard('tower', info.bankMode || 'image'));
    const area = $('#towerSubmitArea');
    if (area) mountTowerSubmitForm(area, { floor: info.floor, score: info.totalScore, bankMode: info.bankMode || 'image' });
  }

  // ------------------------------------------------------------
  // duo (same screen)
  // ------------------------------------------------------------
  const DUO_MAX_HP = 3000;
  const DUO_DAMAGE_START_ROUND = 6;
  const DUO_DAMAGE_STEP = 0.5;
  function saveDuoPrefs() { saveJson(K.duoPrefs, duoPrefs); }
  // 前 5 回合 1 倍，第 6 回合起每回合 +0.5 倍（1.5、2、2.5……）。
  function duoDamageMultiplier(round) {
    return 1 + DUO_DAMAGE_STEP * Math.max(0, (Number(round) || 1) - DUO_DAMAGE_START_ROUND + 1);
  }
  function duoModeTitle(g) {
    if (g.duoMode !== 'infinite') return '有限回合 · 加分赛';
    return g.rewards === false ? '无限回合 · 血量对战 · 无奖励' : '无限回合 · 血量对战';
  }
  function pickDuoQuestion(g) {
    const kinds = g.bankMode === 'mixed' ? ['image', 'olympiad'] : [g.bankMode === 'olympiad' ? 'olympiad' : 'image'];
    let available = kinds.filter((kind) => bankBaseIds(kind).some((id) => !g.usedBases.has(id)));
    if (!available.length) {
      if (!kinds.some((kind) => bankBaseIds(kind).length)) return null;
      g.usedBases = new Set();
      available = kinds.filter((kind) => bankBaseIds(kind).length);
    }
    const kind = available[Math.floor(Math.random() * available.length)];
    const pool = bankBaseIds(kind).filter((id) => !g.usedBases.has(id));
    if (!pool.length) return null;
    const baseId = kind === 'image'
      ? weightedImageBasePick(pool, Math.random)
      : pool[Math.floor(Math.random() * pool.length)];
    if (!baseId) return null;
    g.usedBases.add(baseId);
    return pickQuestionForBase(baseId, Math.random);
  }

  function showDuoIntro() {
    const finite = duoPrefs.mode === 'finite';
    const html = `${pageBarHTML('双人同屏')}
      <div class="intro-wrap"><div class="intro-card">
        <div class="title-with-help"><h1 class="intro-title">双人同屏</h1>${helpButtonHTML('duo')}</div>
        ${bankSelectorHTML()}
        <div class="duo-mode-grid">
          <button class="choice ${!finite ? 'active' : ''}" type="button" data-duo-mode="infinite">
            <span class="choice-title">无限回合</span>
          </button>
          <button class="choice ${finite ? 'active' : ''}" type="button" data-duo-mode="finite">
            <span class="choice-title">有限回合</span>
          </button>
        </div>
        ${finite ? `<div class="duo-finite">
          <label class="duo-round-row" for="duoRoundsInput"><span>回合数</span><input id="duoRoundsInput" type="number" min="1" max="100" step="1" value="${duoPrefs.rounds}"><span>（默认 6 回合）</span></label>
        </div>` : `<label class="duo-option-row" for="duoRewardsInput"><input id="duoRewardsInput" type="checkbox" ${duoPrefs.rewards !== false ? 'checked' : ''}><span>每 5 回合奖励</span></label>`}
        <div class="difficulty-panel" style="margin:14px 0 16px">
          <div><span class="diff-label">难度</span></div>
          ${difficultySegHTML()}
        </div>
        <div class="intro-actions">
          <button class="btn primary big" id="btnDuoStart" type="button">开始对战</button>
        </div>
      </div></div>`;
    setView(html);
    bindPageBack();
    bindBankSelector(showDuoIntro);
    bindDifficultySeg(app, showDuoIntro);
    $$('[data-duo-mode]', app).forEach((btn) => btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-duo-mode') === 'finite' ? 'finite' : 'infinite';
      if (duoPrefs.mode === mode) return;
      duoPrefs.mode = mode;
      saveDuoPrefs();
      showDuoIntro();
    }));
    const rewardsInput = $('#duoRewardsInput');
    if (rewardsInput) rewardsInput.addEventListener('change', () => {
      duoPrefs.rewards = rewardsInput.checked;
      saveDuoPrefs();
    });
    const roundsInput = $('#duoRoundsInput');
    if (roundsInput) roundsInput.addEventListener('change', () => {
      const n = Math.max(1, Math.min(100, Math.round(Number(roundsInput.value) || 6)));
      duoPrefs.rounds = n;
      roundsInput.value = n;
      saveDuoPrefs();
    });
    const start = $('#btnDuoStart'); if (start) start.addEventListener('click', startDuo);
  }

  function startDuo() {
    const roundsInput = $('#duoRoundsInput');
    if (roundsInput) {
      duoPrefs.rounds = Math.max(1, Math.min(100, Math.round(Number(roundsInput.value) || 6)));
      saveDuoPrefs();
    }
    const bankMode = bankModeFromPrefs();
    const kinds = bankMode === 'mixed' ? ['image', 'olympiad'] : [bankMode];
    if (!kinds.some((kind) => bankBaseIds(kind).length)) { showDuoIntro(); return; }
    const mode = duoPrefs.mode === 'finite' ? 'finite' : 'infinite';
    const rounds = mode === 'finite' ? Math.max(1, Math.min(100, Number(duoPrefs.rounds) || 6)) : 0;
    active = {
      mode: 'duo',
      difficulty,
      bankMode,
      duoMode: mode,
      duoRounds: rounds,
      rewards: duoPrefs.rewards !== false,
      index: 0,
      total: rounds,
      currentQuestion: null,
      usedBases: new Set(),
      hp: [DUO_MAX_HP, DUO_MAX_HP],
      maxHp: [DUO_MAX_HP, DUO_MAX_HP],
      shield: [0, 0],
      scores: [0, 0],
      rounds: [],
      startedAt: 0,
      submitted: [null, null],
      timeLimit: difficulty === 'simple' ? 45000 : 120000,
      _timerId: null,
      _zones: [],
      _timeoutFired: false,
      _completing: false,
      _answered: false,
    };
    renderDuoQuestion();
  }

  function duoHpClass(ratio) {
    return ratio <= 0.3 ? 'low' : ratio <= 0.6 ? 'mid' : '';
  }

  function renderDuoQuestion() {
    const g = active;
    if (!g || g.mode !== 'duo') return;
    if (g.duoMode === 'finite' && g.index >= g.duoRounds) { finishDuo(); return; }
    if (!g.currentQuestion) g.currentQuestion = pickDuoQuestion(g);
    const q = g.currentQuestion;
    if (!q) { finishDuo(); return; }
    const media = questionMedia(q);
    const hasMedia = !!media;
    const stageCard = hasMedia
      ? `<div class="stage-card"><img class="stage-img" src="${esc(imgSrc(media.src))}" alt="${esc(q.imageAlt || '待识别的图片')}" draggable="false"></div>`
      : '';
    const hpPanel = (i) => {
      const ratio = g.maxHp[i] ? g.hp[i] / g.maxHp[i] : 0;
      return `<div class="duo-hp-line"><div class="duo-hp-track"><div class="duo-hp-fill ${duoHpClass(ratio)}" id="duoHpFill${i}" style="width:${Math.max(0, Math.min(100, ratio * 100)).toFixed(1)}%"></div></div><span class="duo-hp-text" id="duoHpText${i}">${fmt(g.hp[i])} / ${fmt(g.maxHp[i])}</span>${g.shield[i] > 0 ? `<span class="duo-shield">盾 ${fmt(g.shield[i])}</span>` : ''}</div>`;
    };
    const playerPanel = (i) => `<section class="duo-player ${i === 0 ? 'p1' : 'p2'}" id="duoPlayer${i}">
      <div class="duo-head"><span class="duo-name">玩家 ${i + 1}</span><span class="duo-status" id="duoStatus${i}">作答中…</span></div>
      ${g.duoMode === 'infinite' ? hpPanel(i) : ''}
      <div class="duo-score">${g.duoMode === 'infinite' ? '总分' : '累计得分'} <b>${fmt(g.scores[i])}</b></div>
      <div class="duo-answer" id="duoAnswer${i}"><div class="zone-loading">准备中…</div></div>
    </section>`;
    const roundLabel = g.duoMode === 'finite' ? `第 ${Math.min(g.index + 1, g.duoRounds)} / ${g.duoRounds} 回合` : `第 ${g.index + 1} 回合`;
    const mult = duoDamageMultiplier(g.index + 1);
    const html = `<div class="game">
      <div class="game-bar">
        <button class="back-btn" id="gameBack" type="button">← 返回</button>
        <div class="game-title">双人同屏<small>${esc(roundLabel)} · ${esc(duoModeTitle(g))}${g.duoMode === 'infinite' ? ` · 伤害 ×${mult.toFixed(1)}` : ''} · ${esc(diffShort(g.difficulty))} · ${esc(bankModeLabel(g.bankMode))}</small></div>
        <div class="game-right">${helpButtonHTML('question')}<span class="timer" id="duoTimer">${Math.ceil(g.timeLimit / 1000)}s</span></div>
      </div>
      <div class="duo-board">
        <section class="duo-stage" aria-label="题目">
          ${stageCard}
          <div class="prompt ${q.type === 'know' ? 'small' : ''}">${esc(q.prompt)}</div>
        </section>
        ${playerPanel(0)}
        ${playerPanel(1)}
      </div>
    </div>`;
    const token = setView(html);
    const back = $('#gameBack');
    if (back) back.addEventListener('click', goBackFromGame);
    g.startedAt = 0;
    g.submitted = [null, null];
    g._zones = [];
    g._timeoutFired = false;
    g._completing = false;
    g._answered = false;
    g._timerId = null;

    preloadQuestion(q).then(() => {
      if (!isCurrent(token) || active !== g) return;
      g.startedAt = Date.now();
      for (let i = 0; i < 2; i++) {
        const zoneEl = document.getElementById('duoAnswer' + i);
        if (!zoneEl) continue;
        g._zones[i] = createAnswerZone(zoneEl, q, {
          difficulty: g.difficulty,
          keymap: i === 0
            ? { up: ['w', 'W'], down: ['s', 'S'], left: ['a', 'A'], right: ['d', 'D'], confirm: [' ', 'Spacebar'] }
            : { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'], confirm: ['Enter'] },
          onSubmit: (selection) => handleDuoPlayerSubmit(i, selection),
        });
      }
      startDuoCountdown(g);
    });
  }

  function startDuoCountdown(g) {
    if (!g || g.mode !== 'duo') return;
    const el = document.getElementById('duoTimer');
    const update = () => {
      if (!el) return;
      const remaining = Math.max(0, g.timeLimit - (Date.now() - g.startedAt));
      el.textContent = '剩余 ' + Math.ceil(remaining / 1000) + 's';
      el.classList.remove('late', 'verylate');
      if (remaining <= 10000) el.classList.add('verylate');
      else if (remaining <= Math.min(30000, g.timeLimit / 2)) el.classList.add('late');
      if (remaining <= 0 && !g._timeoutFired) {
        g._timeoutFired = true;
        for (let i = 0; i < 2; i++) {
          if (!g.submitted[i] && g._zones[i]) g._zones[i].submitTimeout();
        }
      }
    };
    update();
    g._timerId = setInterval(update, 250);
    addCleanup(() => {
      if (g._timerId) clearInterval(g._timerId);
    });
  }

  function handleDuoPlayerSubmit(i, selection) {
    const g = active;
    if (!g || g.mode !== 'duo') return;
    if (g.submitted[i]) return;
    g.submitted[i] = { selection, elapsed: Math.max(0, Date.now() - g.startedAt) };
    const status = document.getElementById('duoStatus' + i);
    if (status) {
      status.textContent = selection === null || selection === undefined ? '超时' : '已提交';
      status.classList.add(selection === null || selection === undefined ? '' : 'ok');
    }
    if (g.submitted[0] && g.submitted[1]) completeDuoRound();
  }

  function completeDuoRound() {
    const g = active;
    if (!g || g.mode !== 'duo') return;
    if (g._completing) return;
    g._completing = true;
    stopTimer(g);
    const q = g.currentQuestion;
    if (!q) { g._completing = false; return; }
    const results = [0, 1].map((i) => evaluateQuestion(
      q,
      g.submitted[i] ? g.submitted[i].selection : null,
      g.submitted[i] ? g.submitted[i].elapsed : Date.now() - g.startedAt,
      g.difficulty,
      true,
    ));
    const roundNumber = g.index + 1;
    const isInfinite = g.duoMode === 'infinite';
    const scoreDiff = Math.abs(results[0].score - results[1].score);
    const mult = isInfinite ? duoDamageMultiplier(roundNumber) : 1;
    let loser = null;
    if (results[0].score < results[1].score) loser = 0;
    else if (results[1].score < results[0].score) loser = 1;
    const damage = isInfinite && loser !== null ? Math.round(scoreDiff * mult) : 0;
    let absorbed = 0;
    let hpLoss = 0;
    if (isInfinite && loser !== null) {
      absorbed = Math.min(g.shield[loser], damage);
      g.shield[loser] -= absorbed;
      hpLoss = damage - absorbed;
      g.hp[loser] = Math.max(0, g.hp[loser] - hpLoss);
    }
    g.scores[0] += results[0].score;
    g.scores[1] += results[1].score;
    g.rounds.push({
      round: roundNumber,
      scores: [results[0].score, results[1].score],
      damage,
      absorbed,
      hpLoss,
      loser,
      multiplier: mult,
      scoreDiff,
      hp: g.hp.slice(),
    });
    const finalFinite = !isInfinite && roundNumber >= g.duoRounds;
    const dead = isInfinite && (g.hp[0] <= 0 || g.hp[1] <= 0);
    const over = isInfinite ? dead : finalFinite;
    let nextLabel = '下一回合';
    let nextAction = advanceDuoRound;
    if (over) { nextLabel = '查看战报'; nextAction = finishDuo; }
    else if (isInfinite && g.rewards !== false && roundNumber % 5 === 0) { nextLabel = '领取奖励'; nextAction = showDuoReward; }
    const html = `<div class="modal-card">
      <div class="result-head"><span class="badge dark">第 ${roundNumber} 回合</span><span class="result-note">${esc(duoModeTitle(g))} · ${esc(diffShort(g.difficulty))}</span></div>
      ${answerReviewHTML(q, [
        g.submitted[0] ? g.submitted[0].selection : null,
        g.submitted[1] ? g.submitted[1].selection : null,
      ], { duo: true })}
      <div class="result-score-grid two">
        <div class="score-cell accent"><span>玩家 1 得分</span><b>${fmt(results[0].score)}</b></div>
        <div class="score-cell accent"><span>玩家 2 得分</span><b>${fmt(results[1].score)}</b></div>
      </div>
      ${q.explanation ? `<div class="explain">${esc(q.explanation)}</div>` : ''}
      ${q.source ? `<div class="result-note" style="margin-top:8px">题目来源：${esc(q.source)}</div>` : ''}
      ${itemCreditHTML(q)}
      <div class="modal-actions"><button class="btn primary" type="button" id="duoNextBtn">${nextLabel}</button></div>
    </div>`;
    openModal(html, { dismissible: false });
    $('#duoNextBtn', modal).addEventListener('click', () => {
      closeModal();
      nextAction();
    });
  }

  function advanceDuoRound() {
    const g = active;
    if (!g || g.mode !== 'duo') return;
    if (g.duoMode === 'finite' && g.index + 1 >= g.duoRounds) { finishDuo(); return; }
    g.index += 1;
    g.currentQuestion = null;
    g._completing = false;
    g._answered = false;
    renderDuoQuestion();
  }

  function showDuoReward() {
    const g = active;
    if (!g || g.mode !== 'duo') return;
    if (g.duoMode !== 'infinite' || g.rewards === false) { advanceDuoRound(); return; }
    const options = (i) => {
      const heal = Math.min(g.maxHp[i] - g.hp[i], Math.round(g.maxHp[i] * 0.2));
      const shieldAdd = Math.min(900 - g.shield[i], 300);
      return [
        { key: 'heal', title: `回复 ${fmt(Math.max(0, Math.round(g.maxHp[i] * 0.2)))} 生命`, sub: heal > 0 ? `当前 ${fmt(g.hp[i])} / ${fmt(g.maxHp[i])}` : '生命已满', disabled: heal <= 0 },
        { key: 'shield', title: '获得 300 护盾', sub: shieldAdd > 0 ? `当前护盾 ${fmt(g.shield[i])}，上限 900` : '护盾已满', disabled: shieldAdd <= 0 },
        { key: 'fortify', title: '生命上限 +200', sub: `并回复 200 生命（当前 ${fmt(g.hp[i])} / ${fmt(g.maxHp[i])}）`, disabled: false },
      ];
    };
    const picks = [null, null];
    const html = `<div class="modal-card wide">
      <div class="result-head"><span class="badge green">第 ${fmt(g.index + 1)} 回合通过</span><span class="result-note">每 5 回合奖励</span></div>
      <h2 class="result-answer">双方各选一个强化</h2>
      <div class="duo-reward-grid">
        ${[0, 1].map((i) => `<section class="duo-reward-card">
          <h3>玩家 ${i + 1}</h3>
          <div class="choice-grid">
            ${options(i).map((o) => `<button class="choice" type="button" data-duo-reward="${i}" data-reward-key="${o.key}" ${o.disabled ? 'disabled' : ''}><span class="choice-title">${o.title}</span><span class="choice-sub">${o.sub}</span></button>`).join('')}
          </div>
        </section>`).join('')}
      </div>
      <div class="modal-actions"><button class="btn primary" id="duoRewardContinue" type="button" disabled>继续下一回合</button></div>
    </div>`;
    openModal(html, { dismissible: false });
    const continueBtn = $('#duoRewardContinue', modal);
    const refresh = () => {
      $$('[data-duo-reward]', modal).forEach((btn) => {
        const i = Number(btn.getAttribute('data-duo-reward'));
        btn.classList.toggle('active', picks[i] === btn.getAttribute('data-reward-key'));
      });
      if (continueBtn) continueBtn.disabled = !(picks[0] && picks[1]);
    };
    $$('[data-duo-reward]', modal).forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        const i = Number(btn.getAttribute('data-duo-reward'));
        picks[i] = btn.getAttribute('data-reward-key');
        refresh();
      });
    });
    if (continueBtn) continueBtn.addEventListener('click', () => {
      if (!picks[0] || !picks[1]) return;
      for (let i = 0; i < 2; i++) {
        if (picks[i] === 'heal') g.hp[i] = Math.min(g.maxHp[i], g.hp[i] + Math.round(g.maxHp[i] * 0.2));
        else if (picks[i] === 'shield') g.shield[i] = Math.min(900, g.shield[i] + 300);
        else if (picks[i] === 'fortify') { g.maxHp[i] += 200; g.hp[i] = Math.min(g.maxHp[i], g.hp[i] + 200); }
      }
      closeModal();
      advanceDuoRound();
    });
  }

  function finishDuo() {
    const g = active;
    if (!g || g.mode !== 'duo') return;
    const finite = g.duoMode === 'finite';
    const dead = [g.hp[0] <= 0, g.hp[1] <= 0];
    let winner;
    if (finite) {
      if (g.scores[0] > g.scores[1]) winner = '玩家 1 获胜';
      else if (g.scores[1] > g.scores[0]) winner = '玩家 2 获胜';
      else winner = '平局';
    } else if (dead[0] && dead[1]) winner = '平局';
    else if (dead[0]) winner = '玩家 2 获胜';
    else if (dead[1]) winner = '玩家 1 获胜';
    else if (g.hp[0] > g.hp[1]) winner = '玩家 1 获胜';
    else if (g.hp[1] > g.hp[0]) winner = '玩家 2 获胜';
    else if (g.scores[0] > g.scores[1]) winner = '玩家 1 获胜';
    else if (g.scores[1] > g.scores[0]) winner = '玩家 2 获胜';
    else winner = '平局';
    const modeTitle = duoModeTitle(g);
    active = null;
    setView(`${pageBarHTML('双人同屏', '战报')}
      <div class="summary-wrap"><div class="summary-card">
        <div class="summary-head"><span class="badge ${winner === '平局' ? 'plain' : 'green'}">对战结束</span><span class="badge dark">${esc(modeTitle)} · ${esc(diffShort(g.difficulty))} · ${esc(bankModeLabel(g.bankMode))}</span>${helpButtonHTML('duo')}</div>
        <h1 class="summary-title">${esc(winner)}</h1>
        <div class="metric-grid">
          <div class="metric accent"><span class="value">${fmt(g.scores[0])}</span><span class="label">玩家 1 总分</span></div>
          <div class="metric accent"><span class="value">${fmt(g.scores[1])}</span><span class="label">玩家 2 总分</span></div>
          <div class="metric">${finite ? `<span class="value">${fmt(g.rounds.length)}</span><span class="label">完成回合</span>` : `<span class="value">${fmt(g.hp[0])} : ${fmt(g.hp[1])}</span><span class="label">剩余生命</span>`}</div>
        </div>
        <div class="summary-actions">
          <button class="btn primary" id="btnDuoAgain" type="button">再来一局</button>
          <button class="btn" id="btnDuoChange" type="button">修改设置</button>
        </div>
      </div></div>`);
    bindPageBack();
    const again = $('#btnDuoAgain'); if (again) again.addEventListener('click', startDuo);
    const change = $('#btnDuoChange'); if (change) change.addEventListener('click', showDuoIntro);
  }

  // ------------------------------------------------------------
  // account, cloud records and leaderboards (Supabase)
  // ------------------------------------------------------------
  function cleanText(v, max) {
    return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
  }
  function cloudReady() {
    const url = String(CONFIG.SUPABASE_URL || '');
    const key = String(CONFIG.SUPABASE_ANON_KEY || '');
    return !!(url && key && !url.includes('PASTE') && !key.includes('PASTE'));
  }
  function onlineAuthAvailable() { return !IS_OFFLINE_BUILD && cloudReady(); }
  function recordsEnabled() { return !onlineAuthAvailable() || !!authUser; }

  function saveAuthUser() {
    if (authUser) saveJson(K.authUser, authUser);
    else LS.removeItem(K.authUser);
  }
  function clearAuthUser() {
    authUser = null;
    LS.removeItem(K.authUser);
    authRefreshPromise = null;
  }
  function authHeaders(useAuth) {
    const key = String(CONFIG.SUPABASE_ANON_KEY);
    const token = useAuth && authUser && authUser.jwt ? authUser.jwt : key;
    return { apikey: key, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  }

  function jwtExpMs(token) {
    try {
      const part = String(token || '').split('.')[1];
      if (!part) return 0;
      const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
      return (json.exp || 0) * 1000;
    } catch (e) { return 0; }
  }

  async function refreshAuthSession(force) {
    if (!authUser || !authUser.refresh) return false;
    const exp = jwtExpMs(authUser.jwt);
    if (!force && exp && exp > Date.now() + 120000) return true;
    if (authRefreshPromise) return authRefreshPromise;
    authRefreshPromise = (async () => {
      let res;
      try {
        res = await fetch(String(CONFIG.SUPABASE_URL).replace(/\/+$/, '') + '/auth/v1/token?grant_type=refresh_token', {
          method: 'POST',
          headers: { apikey: String(CONFIG.SUPABASE_ANON_KEY), 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: authUser.refresh }),
        });
      } catch (e) {
        throw new Error('连不上服务器，检查网络后再试');
      }
      if (res.status === 400 || res.status === 401) { clearAuthUser(); return false; }
      if (!res.ok) throw new Error('登录续期失败（' + res.status + '）');
      const j = await res.json().catch(() => ({}));
      if (!j.access_token) { clearAuthUser(); return false; }
      authUser.jwt = j.access_token;
      authUser.refresh = j.refresh_token || authUser.refresh;
      saveAuthUser();
      return true;
    })();
    try { return await authRefreshPromise; } finally { authRefreshPromise = null; }
  }

  async function authPost(path, body, timeout) {
    const controller = new AbortController();
    const to = setTimeout(() => controller.abort(), timeout || 20000);
    try {
      return await fetch(String(CONFIG.SUPABASE_URL).replace(/\/+$/, '') + path, {
        method: 'POST',
        headers: { apikey: String(CONFIG.SUPABASE_ANON_KEY), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('网络超时，稍后再试');
      throw new Error('连不上服务器，检查网络后再试');
    } finally { clearTimeout(to); }
  }

  async function rpc(name, args, opts) {
    if (!cloudReady()) throw new Error('登录服务未配置');
    const useAuth = !opts || opts.useAuth !== false;
    const url = String(CONFIG.SUPABASE_URL).replace(/\/+$/, '') + '/rest/v1/rpc/' + name;
    const send = async () => {
      const controller = new AbortController();
      const to = setTimeout(() => controller.abort(), 15000);
      try {
        return await fetch(url, {
          method: 'POST',
          headers: authHeaders(useAuth),
          body: JSON.stringify(args || {}),
          signal: controller.signal,
        });
      } finally { clearTimeout(to); }
    };
    let res;
    try {
      res = await send();
      if (res.status === 401 && useAuth && authUser && authUser.refresh) {
        const ok = await refreshAuthSession(true);
        if (ok) res = await send();
      }
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('网络超时，稍后再试');
      throw new Error('连不上服务器，检查网络后再试');
    }
    const text = await res.text();
    if (!res.ok) {
      let detail = text;
      try {
        const j = JSON.parse(text);
        detail = j.message || j.hint || text;
        if (/permission denied/i.test(String(detail))) detail = '请先登录';
      } catch (e) { /* keep raw */ }
      throw new Error(String(detail || ('HTTP ' + res.status)).slice(0, 240));
    }
    try { return text ? JSON.parse(text) : null; } catch (e) { return null; }
  }

  async function fetchProfileNickname(id, fallback) {
    try {
      const r = await fetch(String(CONFIG.SUPABASE_URL).replace(/\/+$/, '') + '/rest/v1/profiles?select=nickname&id=eq.' + encodeURIComponent(id) + '&limit=1', {
        headers: authHeaders(false),
      });
      if (r.ok) {
        const rows = await r.json();
        if (rows && rows[0] && rows[0].nickname) return cleanText(rows[0].nickname, 24);
      }
    } catch (e) { /* fall back to metadata */ }
    return fallback;
  }

  async function applyAuthSession(j) {
    const user = j.user || {};
    let nickname = cleanText(user.user_metadata && user.user_metadata.nickname, 24);
    nickname = await fetchProfileNickname(user.id, nickname);
    authUser = {
      jwt: j.access_token,
      refresh: j.refresh_token || '',
      id: user.id || '',
      email: user.email || '',
      nickname: nickname || '玩家',
    };
    saveAuthUser();
  }

  async function loginAccount(account, password) {
    if (!onlineAuthAvailable()) throw new Error('当前版本不支持登录');
    const acc = cleanText(account, 64);
    if (!acc) throw new Error('先填账号');
    if (!password) throw new Error('先填密码');
    let email = acc.includes('@') ? acc.toLowerCase() : '';
    if (!email) {
      let resolved = null;
      try {
        resolved = await rpc('login_email_for', { p_nickname: acc, p_password: password }, { useAuth: false });
      } catch (e) {
        throw new Error('登录检查失败：' + (e && e.message ? e.message : '网络错误'));
      }
      if (!resolved) throw new Error('账号或密码不对，再试一次');
      email = String(resolved);
    }
    const r = await authPost('/auth/v1/token?grant_type=password', { email, password });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status === 400) throw new Error('账号或密码不对，再试一次');
      if (r.status === 429) throw new Error('尝试次数太多了，稍后再试');
      throw new Error(j.msg || j.error_description || '登录失败，稍后再试');
    }
    await applyAuthSession(j);
  }

  async function registerAccount(nickname, email, password, invite) {
    if (!onlineAuthAvailable()) throw new Error('当前版本不支持注册');
    const r = await rpc('register_user', {
      p_nickname: nickname,
      p_email: email,
      p_password: password,
      p_invite: invite,
    }, { useAuth: false });
    if (r && r.error) throw new Error(r.error);
    await loginAccount(nickname, password);
  }

  async function inviteRequired() {
    try { return !!(await rpc('invite_required', {}, { useAuth: false })); }
    catch (e) { return false; }
  }

  let authOnDone = null;
  function requireLogin(onDone) {
    if (!onlineAuthAvailable()) return false;
    if (authUser) { if (onDone) onDone(); return true; }
    openAuth('login', onDone);
    return false;
  }

  function openAuth(mode, onDone, seed) {
    if (!onlineAuthAvailable()) return;
    const isReg = mode === 'register';
    authOnDone = onDone || null;
    const s = seed || {};
    openModal(`<div class="modal-card auth-card">
      <div class="modal-top"><h2 class="auth-title">${isReg ? '注册' : '登录'}</h2><button class="modal-close" type="button" data-modal-close aria-label="关闭">×</button></div>
      <form id="authForm" class="auth-form" autocomplete="off" novalidate>
        <label class="field"><span>${isReg ? '昵称' : '账号（昵称或邮箱）'}</span><input name="account" maxlength="${isReg ? 24 : 64}" value="${esc(s.account || '')}" placeholder="${isReg ? '1–24 个字符' : '昵称，或注册时的邮箱'}" required></label>
        <label class="field" id="authEmailRow" ${isReg ? '' : 'hidden'}><span>邮箱（注册必填）</span><input type="email" name="email" maxlength="128" value="${esc(s.email || '')}" placeholder="example@qq.com" novalidate></label>
        <label class="field" id="authInviteRow" hidden><span>邀请码</span><input name="invite" maxlength="40" placeholder="找社团管理员要"></label>
        <label class="field"><span>密码${isReg ? '（至少 8 位）' : ''}</span><input type="password" name="password" maxlength="72" placeholder="${isReg ? '至少 8 位' : '密码'}" required></label>
        <label class="field" id="authPassword2Row" ${isReg ? '' : 'hidden'}><span>确认密码</span><input type="password" name="password2" maxlength="72" placeholder="再输一遍"></label>
        <div class="status-line" id="authHint"></div>
        <div class="auth-actions">
          <button class="btn" type="button" id="authSwitch">${isReg ? '已有账号？去登录' : '没有账号？去注册'}</button>
          <button class="btn primary" type="submit" id="authSubmit">${isReg ? '注册' : '登录'}</button>
        </div>
      </form>
    </div>`, { dismissible: true });
    if (isReg) {
      inviteRequired().then((need) => {
        const row = $('#authInviteRow');
        if (row && isReg) row.hidden = !need;
      });
    }
    const form = $('#authForm');
    const hint = (msg) => {
      const el = $('#authHint');
      if (el) { el.className = 'status-line' + (msg ? ' err' : ''); el.textContent = msg || ''; }
    };
    const switchBtn = $('#authSwitch');
    if (switchBtn) switchBtn.addEventListener('click', () => {
      openAuth(isReg ? 'login' : 'register', authOnDone, {
        account: form && form.elements.account ? form.elements.account.value : '',
        email: form && form.elements.email ? form.elements.email.value : '',
      });
    });
    if (form) form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (authBusy) return;
      const account = cleanText(form.elements.account.value, 64);
      const password = form.elements.password.value || '';
      const email = cleanText(form.elements.email ? form.elements.email.value : '', 128);
      const invite = cleanText(form.elements.invite ? form.elements.invite.value : '', 40);
      if (!account) return hint(isReg ? '先填昵称' : '先填账号');
      if (password.length < 8) return hint('密码太短了，至少 8 位');
      if (isReg) {
        if (!email) return hint('请填一个邮箱');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return hint('邮箱格式好像不太对，再检查一下？');
        if (form.elements.password2.value !== password) return hint('两次输入的密码不一样，再对一遍');
      }
      const submit = $('#authSubmit');
      authBusy = true;
      if (submit) { submit.disabled = true; submit.textContent = '稍等…'; }
      hint('');
      try {
        if (isReg) await registerAccount(account, email, password, invite);
        else await loginAccount(account, password);
        try { await syncCloudState(); }
        catch (syncErr) { console.warn('cloud sync failed:', syncErr); }
        closeModal();
        if (authOnDone) authOnDone(); else showHome();
      } catch (err) {
        hint((err && err.message) || '登录失败，稍后再试');
      } finally {
        authBusy = false;
        const btn = $('#authSubmit');
        if (btn) { btn.disabled = false; btn.textContent = isReg ? '注册' : '登录'; }
      }
    });
  }

  function cloudStateSnapshot() {
    return {
      v: 1,
      stats,
      wrongBook,
      wrongNotes,
      attemptedQuestions,
      dailyRecords,
      towerBest,
      towerSave: loadJson(K.towerSave, null),
    };
  }

  function applyCloudState(data) {
    if (!data || typeof data !== 'object') return false;
    if (data.stats) stats = normalizeStats(data.stats);
    if (Array.isArray(data.wrongBook)) {
      const seen = new Set();
      wrongBook = data.wrongBook.filter((id) => {
        if (typeof id !== 'string' || !questionsById.has(id) || seen.has(id)) return false;
        seen.add(id); return true;
      }).slice(0, 300);
    }
    if (data.wrongNotes && typeof data.wrongNotes === 'object' && !Array.isArray(data.wrongNotes)) {
      const notes = {};
      for (const [id, value] of Object.entries(data.wrongNotes)) {
        if (questionsById.has(id) && typeof value === 'string' && value.trim()) notes[id] = value.slice(0, 1200);
      }
      wrongNotes = notes;
    }
    if (Array.isArray(data.attemptedQuestions)) {
      const seen = new Set();
      attemptedQuestions = data.attemptedQuestions.filter((id) => {
        if (typeof id !== 'string' || !questionsById.has(id) || seen.has(id)) return false;
        seen.add(id); return true;
      }).slice(0, 6000);
      attemptedQuestionSet = new Set(attemptedQuestions);
    }
    if (data.dailyRecords && typeof data.dailyRecords === 'object') {
      // Keep local daily results that have not reached the cloud yet (e.g. browser reloaded
      // right after finishing). Remote wins when both sides have the same day|mode key.
      const merged = Object.assign({}, data.dailyRecords);
      for (const key of Object.keys(dailyRecords)) {
        if (!merged[key]) merged[key] = dailyRecords[key];
      }
      dailyRecords = merged;
    }
    normalizeDailyRecords();
    if (data.towerBest && typeof data.towerBest === 'object') {
      towerBest = { bestFloor: Number(data.towerBest.bestFloor) || 0, at: data.towerBest.at || 0 };
    }
    if (Object.prototype.hasOwnProperty.call(data, 'towerSave')) {
      if (data.towerSave && typeof data.towerSave === 'object') saveJson(K.towerSave, data.towerSave);
      else LS.removeItem(K.towerSave);
    }
    saveStats();
    saveJson(K.wrong, wrongBook);
    saveJson(K.wrongNotes, wrongNotes);
    saveJson(K.attempted, attemptedQuestions);
    saveJson(K.daily, dailyRecords);
    saveJson(K.towerBest, towerBest);
    loadTowerSave();
    return true;
  }

  async function syncCloudState() {
    if (!onlineAuthAvailable() || !authUser) return false;
    const remote = await rpc('rg_load_state', {});
    if (remote && typeof remote === 'object') {
      applyCloudState(remote);
      return true;
    }
    await flushCloudSave();
    return true;
  }

  function scheduleCloudSave() {
    if (!onlineAuthAvailable() || !authUser) return;
    saveJson(K.wrongNotes, wrongNotes);
    saveJson(K.attempted, attemptedQuestions);
    if (cloudSaveTimer) clearTimeout(cloudSaveTimer);
    cloudSaveTimer = setTimeout(() => {
      cloudSaveTimer = null;
      flushCloudSave().catch((err) => console.warn('cloud save failed:', err));
    }, 700);
  }

  async function flushCloudSave() {
    if (!onlineAuthAvailable() || !authUser) return false;
    if (cloudSaveTimer) { clearTimeout(cloudSaveTimer); cloudSaveTimer = null; }
    cloudSavePromise = cloudSavePromise.catch(() => {}).then(() => rpc('rg_save_state', { p_data: cloudStateSnapshot() }));
    await cloudSavePromise;
    return true;
  }

  async function logoutAccount() {
    if (!authUser) return;
    try { await flushCloudSave(); } catch (e) { console.warn('cloud save before logout failed:', e); }
    clearAuthUser();
    stats = normalizeStats(null);
    wrongBook = [];
    wrongNotes = {};
    attemptedQuestions = [];
    attemptedQuestionSet = new Set();
    dailyRecords = {};
    towerBest = { bestFloor: 0 };
    saveStats();
    saveJson(K.wrong, wrongBook);
    saveJson(K.wrongNotes, wrongNotes);
    saveJson(K.attempted, attemptedQuestions);
    saveJson(K.daily, dailyRecords);
    saveJson(K.towerBest, towerBest);
    LS.removeItem(K.towerSave);
    closeModal();
    showHome();
  }

  function mountDailySubmitForm(container, record) {
    if (!onlineAuthAvailable()) {
      container.innerHTML = '<div class="nick-hint">排行榜只支持联网登录版。</div>';
      return;
    }
    if (!authUser) {
      container.innerHTML = '<button class="btn primary" id="dailyLoginToSubmit" type="button">登录后登记到每日榜</button><div class="status-line" id="dailySubmitStatus"></div>';
      const btn = $('#dailyLoginToSubmit', container);
      if (btn) btn.addEventListener('click', () => openAuth('login', () => mountDailySubmitForm(container, record)));
      return;
    }
    if (record.submitted) {
      container.innerHTML = '<div class="status-line ok">已登记到每日排行榜。</div>';
      return;
    }
    container.innerHTML = `<button class="btn primary" id="dailySubmitBtn" type="button">登记到每日榜</button>
      <div class="status-line" id="dailySubmitStatus"></div>`;
    const btn = $('#dailySubmitBtn', container);
    const status = $('#dailySubmitStatus', container);
    if (btn) btn.addEventListener('click', async () => {
      btn.disabled = true;
      status.className = 'status-line';
      status.textContent = '正在登记…';
      try {
        const res = await rpc('rg_submit_daily', {
          p_day: record.date,
          p_difficulty: 'hard',
          p_score: Math.round(record.score),
          p_correct: Math.round(record.correct),
          p_total: Math.round(record.total),
          p_duration_ms: Math.round(record.durationMs || 0),
          p_bank_mode: record.bankMode || 'image',
        });
        record.submitted = true;
        saveJson(K.daily, dailyRecords);
        scheduleCloudSave();
        status.className = 'status-line ok';
        if (res && res.is_new === false) {
          status.textContent = '今天已经登记过了，榜上成绩是 ' + fmt(res.score) + ' 分。';
        } else {
          status.textContent = '已登记到每日榜：' + fmt(record.score) + ' 分。';
        }
      } catch (err) {
        btn.disabled = false;
        status.className = 'status-line err';
        status.textContent = '登记失败：' + (err && err.message ? err.message : '网络错误');
        console.warn('daily submit failed:', err);
      }
    });
  }

  function mountTowerSubmitForm(container, info) {
    if (!onlineAuthAvailable()) {
      container.innerHTML = '<div class="nick-hint">排行榜只支持联网登录版。</div>';
      return;
    }
    if (!authUser) {
      container.innerHTML = '<button class="btn primary" id="towerLoginToSubmit" type="button">登录后登记到挑战榜</button><div class="status-line" id="towerSubmitStatus"></div>';
      const btn = $('#towerLoginToSubmit', container);
      if (btn) btn.addEventListener('click', () => openAuth('login', () => mountTowerSubmitForm(container, info)));
      return;
    }
    container.innerHTML = `<button class="btn primary" id="towerSubmitBtn" type="button">登记到挑战榜</button>
      <div class="status-line" id="towerSubmitStatus"></div>`;
    const btn = $('#towerSubmitBtn', container);
    const status = $('#towerSubmitStatus', container);
    if (btn) btn.addEventListener('click', async () => {
      btn.disabled = true;
      status.className = 'status-line';
      status.textContent = '正在登记…';
      try {
        const res = await rpc('rg_submit_tower', {
          p_difficulty: 'hard',
          p_floor: Math.round(info.floor),
          p_score: Math.round(info.score || 0),
          p_bank_mode: info.bankMode || 'image',
        });
        status.className = 'status-line ok';
        if (res && res.floor > info.floor) {
          status.textContent = '已登记；你目前的最高成绩是第 ' + fmt(res.floor) + ' 层。';
        } else if (res && res.is_new === false) {
          status.textContent = '已登记；最高成绩仍是第 ' + fmt(res.floor) + ' 层。';
        } else {
          status.textContent = '已登记到挑战榜：第 ' + fmt(info.floor) + ' 层。';
        }
      } catch (err) {
        btn.disabled = false;
        status.className = 'status-line err';
        status.textContent = '登记失败：' + (err && err.message ? err.message : '网络错误');
        console.warn('tower submit failed:', err);
      }
    });
  }

  function showLeaderboard(kind, bankMode) {
    const isDaily = kind === 'daily';
    const boardMode = ['image', 'olympiad', 'mixed'].includes(bankMode) ? bankMode : bankModeFromPrefs();
    if (!onlineAuthAvailable()) {
      setView(`${pageBarHTML(isDaily ? '每日挑战' : '无限挑战', '排行榜')}
        <div class="intro-wrap"><div class="intro-card">
          <div class="title-with-help"><h1 class="intro-title">排行榜</h1>${helpButtonHTML('leaderboard')}</div>
          <div class="empty">排行榜需要联网并登录后查看。</div>
        </div></div>`);
      bindPageBack();
      return;
    }
    if (!authUser) {
      openAuth('login', () => showLeaderboard(kind, boardMode));
      return;
    }
    const day = todayStr();
    const title = isDaily ? '每日挑战排行榜' : '无限挑战排行榜';
    const sub = isDaily
      ? `${dateLabel(day)} · 困难版 · ${bankModeLabel(boardMode)} · 前 50 名`
      : `固定困难 · ${bankModeLabel(boardMode)} · 前 50 名`;
    setView(`${pageBarHTML(isDaily ? '每日挑战' : '无限挑战', '排行榜')}
      <div class="leaderboard-wrap"><div class="leaderboard-card">
        <div class="leader-head">
          <div><h1 class="leader-title">${title}</h1><p class="leader-sub">${esc(sub)}</p></div>
          <div class="leader-actions">${helpButtonHTML('leaderboard')}<button class="btn small" id="boardRefresh" type="button">刷新</button></div>
        </div>
        <div class="choice-row" style="margin:0 0 12px">
          ${['image', 'olympiad', 'mixed'].map((m) => `<button class="btn small ${m === boardMode ? 'primary' : 'soft'}" type="button" data-board-mode="${m}">${bankModeShortLabel(m)}</button>`).join('')}
        </div>
        <div id="boardBody"><div class="loading">正在读取排行榜…</div></div>
      </div></div>`);
    bindPageBack();
    $$('[data-board-mode]', app).forEach((btn) => btn.addEventListener('click', () => {
      showLeaderboard(kind, btn.getAttribute('data-board-mode'));
    }));
    const token = navToken;
    async function load() {
      const body = $('#boardBody');
      if (!body) return;
      body.innerHTML = '<div class="loading">正在读取排行榜…</div>';
      if (!cloudReady()) {
        body.innerHTML = '<div class="error">排行榜服务未配置。</div>';
        return;
      }
      try {
        const rows = isDaily
          ? await rpc('rg_daily_leaderboard', { p_day: day, p_difficulty: 'hard', p_limit: 50, p_bank_mode: boardMode })
          : await rpc('rg_tower_leaderboard', { p_difficulty: 'hard', p_limit: 50, p_bank_mode: boardMode });
        if (token !== navToken) return;
        const list = Array.isArray(rows) ? rows : [];
        if (!list.length) {
          body.innerHTML = '<div class="empty">还没有人上榜，去抢第一吧。</div>';
          return;
        }
        const rowsHtml = list.map((r) => {
          if (isDaily) {
            return `<tr>
              <td class="col-rank ${Number(r.rank) <= 3 ? 'top' : ''}">${fmt(r.rank)}</td>
              <td class="col-name">${esc(r.nickname)}</td>
              <td class="col-score">${fmt(r.score)}</td>
              <td class="col-meta optional">${fmt(r.correct)} / ${fmt(r.total)}</td>
              <td class="col-meta optional">${r.duration_ms == null ? '—' : fmtDuration(r.duration_ms)}</td>
            </tr>`;
          }
          return `<tr>
            <td class="col-rank ${Number(r.rank) <= 3 ? 'top' : ''}">${fmt(r.rank)}</td>
            <td class="col-name">${esc(r.nickname)}</td>
            <td class="col-score">第 ${fmt(r.floor)} 层</td>
            <td class="col-meta optional">${fmt(r.score)} 分</td>
          </tr>`;
        }).join('');
        body.innerHTML = isDaily
          ? `<table class="leader-table"><thead><tr><th>#</th><th>昵称</th><th>得分</th><th class="optional">满分命中</th><th class="optional">用时</th></tr></thead><tbody>${rowsHtml}</tbody></table>`
          : `<table class="leader-table"><thead><tr><th>#</th><th>昵称</th><th>到达层数</th><th class="optional">累计得分</th></tr></thead><tbody>${rowsHtml}</tbody></table>`;
        if (list.length === 1) {
          body.insertAdjacentHTML('beforeend', '<div class="board-note">目前只有 1 条记录。</div>');
        }
      } catch (err) {
        if (token !== navToken) return;
        body.innerHTML = '<div class="error">读取失败：' + esc(err && err.message ? err.message : '网络错误') + '</div>';
        console.warn('leaderboard failed:', err);
      }
    }
    const refresh = $('#boardRefresh');
    if (refresh) refresh.addEventListener('click', load);
    load();
  }

  // ------------------------------------------------------------
  // stats modal
  // ------------------------------------------------------------
  function openStatsModal() {
    if (onlineAuthAvailable() && !authUser) {
      openAuth('login', openStatsModal);
      return;
    }
    const total = Number(stats.total) || 0;
    const correct = Number(stats.correct) || 0;
    const rate = total ? Math.round(correct / total * 100) : 0;
    const cats = ['mineral', 'rock', 'structure', 'fossil', 'weather', 'meteorite', 'map', 'knowledge'];
    const rows = cats.map((cat) => {
      const c = stats.categories[cat] || { total: 0, correct: 0 };
      if (!c.total) return '';
      const pct = c.total ? Math.round(c.correct / c.total * 100) : 0;
      return `<div class="stat-row"><span class="stat-name">${CAT_LABEL[cat]}</span><div class="stat-bar"><span style="width:${pct}%"></span></div><span class="stat-val">${fmt(c.correct)} / ${fmt(c.total)} · ${pct}%</span></div>`;
    }).join('');
    const wrongCount = validWrongQuestionIds().length;
    const who = authUser
      ? `<p class="auth-who">已登录：<b>${esc(authUser.nickname || '玩家')}</b>${authUser.email ? ' · ' + esc(authUser.email) : ''}</p>`
      : (IS_OFFLINE_BUILD ? '<p class="auth-who">离线版：记录只保存在本机。</p>' : '');
    openModal(`<div class="modal-card wide">
      <div class="modal-top"><h2 class="auth-title">我的记录</h2><button class="modal-close" type="button" data-modal-close aria-label="关闭">×</button></div>
      ${who}
      <div class="metric-grid">
        <div class="metric accent"><span class="value">${fmt(total)}</span><span class="label">累计答题</span></div>
        <div class="metric"><span class="value">${fmt(correct)}</span><span class="label">完全正确</span></div>
        <div class="metric"><span class="value">${rate}%</span><span class="label">正确率</span></div>
      </div>
      <div class="section-label">分项记录</div>
      ${rows ? `<div class="stat-list">${rows}</div>` : '<div class="empty">还没有答题记录。</div>'}
      <div class="rule-card">错题本现有 <b>${fmt(wrongCount)}</b> 道 · 本地挑战最高 <b>第 ${fmt(Number(towerBest.bestFloor) || 0)} 层</b></div>
      <div class="modal-actions">
        ${authUser ? '<button class="btn danger" id="btnLogout" type="button">退出登录</button><span class="left"></span>' : ''}
        <button class="btn primary" type="button" data-modal-close>关闭</button>
      </div>
    </div>`, { dismissible: true });
    const logout = $('#btnLogout', modal);
    if (logout) logout.addEventListener('click', async () => {
      logout.disabled = true;
      logout.textContent = '正在退出…';
      await logoutAccount();
    });
  }

  // ------------------------------------------------------------
  // weekly dispatches
  // ------------------------------------------------------------
  function weeklyImageHTML(item) {
    const im = item && item.image;
    if (!im || !im.src) return '';
    const lic = im.licenseUrl
      ? `<a href="${esc(im.licenseUrl)}" target="_blank" rel="noopener">${esc(im.license || '许可')}</a>`
      : esc(im.license || '许可');
    const imgSource = im.sourceUrl
      ? `<a href="${esc(im.sourceUrl)}" target="_blank" rel="noopener">${esc(im.sourceName || '来源')}</a>`
      : esc(im.sourceName || '');
    return `<figure class="weekly-figure">
      <img src="${imgSrc(im.src)}" alt="${esc(im.alt || '')}" loading="lazy">
      <figcaption>${esc(im.caption || '')}${im.caption ? ' · ' : ''}图：${esc(im.author || '')} · ${lic}${imgSource ? ' · ' + imgSource : ''}</figcaption>
    </figure>`;
  }

  function weeklyEntryHTML(item, open) {
    const body = (Array.isArray(item.body) ? item.body : [item.body]).filter(Boolean)
      .map((p) => `<p>${esc(p)}</p>`).join('');
    const tags = (Array.isArray(item.tags) ? item.tags : []).map((t) => `<span>${esc(t)}</span>`).join('');
    const source = item.sourceUrl
      ? `<a href="${esc(item.sourceUrl)}" target="_blank" rel="noopener">${esc(item.sourceName || '来源')}</a>`
      : esc(item.sourceName || '');
    return `<details class="weekly-item" ${open ? 'open' : ''}>
      <summary>
        <span class="weekly-meta"><b>${esc(dateLabel(item.date))}</b><em>${esc(item.category || '地科')}</em></span>
        <span class="weekly-title">${esc(item.title || '')}</span>
      </summary>
      <div class="weekly-body">
        ${weeklyImageHTML(item)}
        ${item.summary ? `<p class="weekly-summary">${esc(item.summary)}</p>` : ''}
        <div class="weekly-copy">${body}</div>
        <div class="weekly-source">${source ? '来源：' + source : ''}${tags ? `<span class="weekly-tags">${tags}</span>` : ''}</div>
      </div>
    </details>`;
  }

  function openWeeklyModal() {
    const content = WEEKLY.length
      ? WEEKLY.map((w, i) => weeklyEntryHTML(w, i === 0)).join('')
      : '<div class="empty">还没有周报。每周一、周四会有新的地科趣闻。</div>';
    openModal(`<div class="modal-card wide weekly-modal">
      <div class="modal-top">
        <div><div class="section-label">每周两期 · 可查历史</div><h2 class="weekly-heading">地科周报</h2></div>
        <div class="modal-top-actions">${helpButtonHTML('weekly')}<button class="modal-close" type="button" data-modal-close aria-label="关闭">×</button></div>
      </div>
      <div class="weekly-list">${content}</div>
      <div class="modal-actions">
        <button class="btn primary" type="button" data-modal-close>关闭</button>
      </div>
    </div>`, { dismissible: true });
  }

  // ------------------------------------------------------------
  // credits modal
  // ------------------------------------------------------------
  function openCreditsModal() {
    const groups = [
      ['mineral', '矿物'],
      ['rock', '岩石'],
      ['structure', '地质构造'],
      ['fossil', '古生物'],
      ['weather', '大气与天气'],
      ['meteorite', '陨石'],
    ];
    const sections = groups.map(([type, label]) => {
      const items = BANK.items.filter((it) => it.type === type).sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
      const lines = items.map((it) => {
        const im = it.images && it.images[0];
        if (!im) return '';
        const lic = im.licenseUrl
          ? `<a href="${esc(im.licenseUrl)}" target="_blank" rel="noopener">${esc(im.license || '开放许可')}</a>`
          : esc(im.license || '开放许可');
        const src = im.sourceUrl
          ? `<a href="${esc(im.sourceUrl)}" target="_blank" rel="noopener">${esc(im.sourceName || '来源')}</a>`
          : esc(im.sourceName || '未注明来源');
        return `<div class="credit-item"><b>${esc(it.name)}</b> · ${esc(im.author || 'Wikimedia Commons 贡献者')} · ${lic} · ${src}</div>`;
      }).join('');
      return `<details ${type === 'mineral' ? 'open' : ''}><summary style="cursor:pointer;font-weight:900;padding:8px 0">${label} · ${fmt(items.length)} 张</summary>${lines}</details>`;
    }).join('');
    openModal(`<div class="modal-card wide">
      <div class="modal-top"><h2 style="margin:0;font-size:27px;font-weight:900">图片来源与许可</h2><button class="modal-close" type="button" data-modal-close aria-label="关闭">×</button></div>
      <p class="credit-note">本题库的知识题与解析由 RockGuessr 编写/整理；地科奥赛题取自本机《普通地质学》知识点资料、舒良树《普通地质学》（第三版）可读部分、地科章节课件以及 2023–2025 CESO 真题解析，每题的 source 字段都标注来源。图像题主要收录明确标注为 CC0、CC BY、CC BY-SA 或公有领域的图片（来源包括 Wikimedia Commons 和部分 iNaturalist 观察照片），以及经用户授权使用的 2026 年 7 月南京相册照片。每张图的作者、许可和来源都可在下方逐项查看。矿物、岩石的部分结构化资料来自 Wikidata（CC0），古生物分类资料参考公开分类学资料。图片经过缩放压缩，原图请查看来源链接。</p>
      <div class="credits-list">${sections}</div>
      <div class="modal-actions">
        ${CONFIG.REPO_URL ? `<a class="btn small" href="${esc(CONFIG.REPO_URL)}" target="_blank" rel="noopener">GitHub 仓库</a>` : ''}
        <button class="btn primary" type="button" data-modal-close>关闭</button>
      </div>
    </div>`, { dismissible: true });
  }

  // ------------------------------------------------------------
  // boot
  // ------------------------------------------------------------
  function trimOldDailyRecords() {
    let changed = false;
    try {
      const keys = Object.keys(dailyRecords);
      if (keys.length > 180) {
        const cutoff = new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10);
        for (const k of keys) if (String(k).slice(0, 10) < cutoff) { delete dailyRecords[k]; changed = true; }
        if (changed) saveJson(K.daily, dailyRecords);
      }
    } catch (e) { /* noop */ }
    return changed;
  }

  async function init() {
    normalizeDailyRecords();
    trimOldDailyRecords();
    if (onlineAuthAvailable() && authUser) {
      app.innerHTML = '<div class="boot">正在同步记录…</div>';
      try {
        const exp = jwtExpMs(authUser.jwt);
        if (!exp || exp <= Date.now() + 120000) await refreshAuthSession(true);
      } catch (e) { console.warn('auth restore failed:', e); }
      if (authUser) {
        try { await syncCloudState(); } catch (e) { console.warn('cloud state load failed:', e); }
      }
      if (authUser && trimOldDailyRecords()) scheduleCloudSave();
    }
    showHome();
  }

  init();
})();
