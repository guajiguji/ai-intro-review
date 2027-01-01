/* =========================================================
   人工智能导论 · 课程复习站 app.js
   数据来源：window.QUIZ_DATA（data.js：chapters 章节目录 + questions 扁平题目数组）
   题库：人工智能导论（第 3 版）· 8 章 · 659 题
   用户状态：localStorage（只存题号、作答结果、掌握状态与设置，不存题目原文）
   ========================================================= */

(function () {
  'use strict';

  var TYPE_ORDER = ['单选题', '判断题', '填空题', '简答题'];
  var CHAPTER_COLORS = {
    1: '#5b8fae',
    2: '#778f5d',
    3: '#b1845a',
    4: '#c9564a',
    5: '#8a6fa8',
    6: '#3f8b82',
    9: '#b28a2e',
    10: '#4b7094'
  };
  var STORAGE = {
    progress: 'reviewSite:ai:v2:progress',
    wrong: 'reviewSite:ai:v2:wrong',
    daily: 'reviewSite:ai:v2:daily',
    settings: 'reviewSite:ai:v2:settings',
    session: 'reviewSite:ai:v2:session'
  };
  var WRONG_PAGE_SIZE = 24;

  var DATA = null;
  var allQuestions = [];
  var questionById = new Map();
  var chapterById = new Map();
  var questionsByChapter = new Map();
  var chapterOrder = [];
  var initialWrongCount = 0;
  var dom = {};
  var storageWarned = false;
  var toastTimer = null;

  var state = {
    view: 'home',
    progress: {},
    wrongState: {},
    daily: {},
    settings: { dailyGoal: 20 },
    session: null,
    practice: {
      filters: { chapter: 'all', type: 'all', onlyWrong: false },
      orderMode: 'default',
      deck: [],
      index: 0,
      ui: {},
      pendingFocusId: null
    },
    wrongView: {
      chapter: 'all',
      type: 'all',
      status: 'unmastered',
      search: '',
      limit: WRONG_PAGE_SIZE
    }
  };

  /* =======================================================
     基础工具
     ======================================================= */

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function todayKey(date) {
    var d = date || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function readStore(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (!raw) return fallback;
      var parsed = JSON.parse(raw);
      return parsed === null || parsed === undefined ? fallback : parsed;
    } catch (err) {
      return fallback;
    }
  }

  function writeStore(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      if (!storageWarned) {
        storageWarned = true;
        showToast('浏览器未允许本地存储，本次学习记录可能无法保存');
      }
      return false;
    }
  }

  function removeStore(key) {
    try {
      window.localStorage.removeItem(key);
    } catch (err) {
      /* 忽略：浏览器禁用了 localStorage */
    }
  }

  function showToast(message) {
    if (!dom.toast) return;
    dom.toast.textContent = message;
    dom.toast.classList.add('is-show');
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      dom.toast.classList.remove('is-show');
    }, 2100);
  }

  function shuffleArray(list) {
    var arr = list.slice();
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  /* =======================================================
     数据状态：错题、作答、统计
     ======================================================= */

  function isAnswered(id) {
    return !!(state.progress[id] && state.progress[id].answered);
  }

  function isWrongBankQuestion(q) {
    if (q.isWrong === true) return true;
    return !!(state.wrongState[q.id] && state.wrongState[q.id].addedFromPractice === true);
  }

  function isMastered(id) {
    return !!(state.wrongState[id] && state.wrongState[id].mastered === true);
  }

  function isActiveWrong(q) {
    return isWrongBankQuestion(q) && !isMastered(q.id);
  }

  function getUI(id) {
    if (!state.practice.ui[id]) {
      state.practice.ui[id] = {
        submitted: false,
        response: '',
        isCorrect: null,
        selfResult: undefined
      };
    }
    return state.practice.ui[id];
  }

  function getChapterStats(chapter) {
    var chapterQuestions = questionsByChapter.get(Number(chapter.id)) || [];
    var total = chapterQuestions.length;
    var answered = 0;
    var attempts = 0;
    var correct = 0;
    var activeWrong = 0;
    var mastered = 0;
    chapterQuestions.forEach(function (q) {
      var p = state.progress[q.id];
      if (p && p.answered) answered += 1;
      if (p) {
        attempts += Number(p.attempts) || 0;
        correct += Number(p.correct) || 0;
      }
      if (isActiveWrong(q)) activeWrong += 1;
      if (isWrongBankQuestion(q) && isMastered(q.id)) mastered += 1;
    });
    return {
      total: total,
      answered: answered,
      attempts: attempts,
      correct: correct,
      accuracy: attempts ? Math.round((correct / attempts) * 100) : 0,
      activeWrong: activeWrong,
      mastered: mastered,
      progressPct: total ? Math.round((answered / total) * 100) : 0
    };
  }

  function calcStreak() {
    var streak = 0;
    var cursor = new Date();
    var today = todayKey(cursor);
    var todayRec = state.daily[today];
    if (!todayRec || !(Number(todayRec.answered) > 0)) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (true) {
      var key = todayKey(cursor);
      var rec = state.daily[key];
      if (!rec || !(Number(rec.answered) > 0)) break;
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }

  function getStats() {
    var reviewed = 0;
    var totalAttempts = 0;
    var correctAttempts = 0;
    var activeWrong = 0;
    var masteredWrong = 0;

    allQuestions.forEach(function (q) {
      var p = state.progress[q.id];
      if (p && p.answered) reviewed += 1;
      if (p) {
        totalAttempts += Number(p.attempts) || 0;
        correctAttempts += Number(p.correct) || 0;
      }
      if (isActiveWrong(q)) activeWrong += 1;
      if (isWrongBankQuestion(q) && isMastered(q.id)) masteredWrong += 1;
    });

    var todayRec = state.daily[todayKey()] || {};
    return {
      total: allQuestions.length,
      initialWrong: initialWrongCount,
      reviewed: reviewed,
      totalAttempts: totalAttempts,
      correctAttempts: correctAttempts,
      accuracy: totalAttempts ? Math.round((correctAttempts / totalAttempts) * 100) : 0,
      activeWrong: activeWrong,
      masteredWrong: masteredWrong,
      progressPct: allQuestions.length ? Math.round((reviewed / allQuestions.length) * 100) : 0,
      todayAnswered: Number(todayRec.answered) || 0,
      streak: calcStreak()
    };
  }

  function recordResult(q, response, isCorrect) {
    var now = Date.now();
    var prev = state.progress[q.id] || { attempts: 0, correct: 0, wrong: 0 };
    prev.answered = true;
    prev.attempts = (Number(prev.attempts) || 0) + 1;
    prev.correct = (Number(prev.correct) || 0) + (isCorrect ? 1 : 0);
    prev.wrong = (Number(prev.wrong) || 0) + (isCorrect ? 0 : 1);
    prev.lastResult = !!isCorrect;
    prev.lastAnswer = String(response === null || response === undefined ? '' : response);
    if (!isCorrect) prev.lastWrongAnswer = prev.lastAnswer;
    prev.updatedAt = now;
    state.progress[q.id] = prev;
    writeStore(STORAGE.progress, state.progress);

    if (!isCorrect) {
      var oldWrong = state.wrongState[q.id] || {};
      state.wrongState[q.id] = Object.assign({}, oldWrong, {
        mastered: false,
        masteredAt: null,
        addedFromPractice: oldWrong.addedFromPractice === true || q.isWrong !== true,
        wrongCount: (Number(oldWrong.wrongCount) || 0) + 1,
        lastWrongAt: now,
        source: oldWrong.source || (q.isWrong === true ? 'initial' : 'practice')
      });
      writeStore(STORAGE.wrong, state.wrongState);
    }

    var day = todayKey();
    var rec = state.daily[day] || { answered: 0, correct: 0, wrong: 0 };
    rec.answered = (Number(rec.answered) || 0) + 1;
    rec.correct = (Number(rec.correct) || 0) + (isCorrect ? 1 : 0);
    rec.wrong = (Number(rec.wrong) || 0) + (isCorrect ? 0 : 1);
    rec.updatedAt = now;
    state.daily[day] = rec;
    writeStore(STORAGE.daily, state.daily);
    updateTopbar();
  }

  function toggleMastered(id) {
    var q = questionById.get(id);
    if (!q) return;
    var mastered = !isMastered(id);
    var old = state.wrongState[id] || {};
    var now = Date.now();
    state.wrongState[id] = Object.assign({}, old, {
      mastered: mastered,
      masteredAt: mastered ? now : null,
      addedFromPractice: old.addedFromPractice === true || q.isWrong !== true,
      source: old.source || (q.isWrong === true ? 'initial' : 'practice')
    });
    writeStore(STORAGE.wrong, state.wrongState);
    showToast(mastered ? '已标记为掌握，移出待复习错题' : '已恢复到待复习错题');

    if (state.view === 'wrong') {
      renderWrong();
    } else if (state.view === 'practice') {
      renderPracticeBody();
      saveSession();
    } else if (state.view === 'stats') {
      renderStats();
    } else if (state.view === 'home') {
      renderHome();
    }
    updateTopbar();
  }

  /* =======================================================
     题目判分与答案格式化
     ======================================================= */

  function normalizeForCompare(value) {
    return String(value === null || value === undefined ? '' : value)
      .normalize('NFKC')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '')
      .replace(/\*/g, '×');
  }

  function stripFillQuotes(value) {
    return String(value || '')
      .replace(/^[“”"'‘’]+/, '')
      .replace(/[“”"'‘’]+$/, '');
  }

  function addFillVariants(raw, accepted) {
    if (raw === null || raw === undefined) return;
    var text = stripFillQuotes(String(raw).trim());
    if (!text) return;

    function add(value) {
      var v = stripFillQuotes(normalizeForCompare(value));
      if (v) accepted.add(v);
    }

    add(text);
    // 去掉括号说明后的主体，如“超级人工智能（超人工智能）” → “超级人工智能”
    add(text.replace(/[（(][^）)]*[）)]/g, ''));

    // 括号内为可选写法，如“弱（专用，狭义）”“真实性（或“准确性”）”
    var groups = text.match(/[（(]([^）)]+)[）)]/g) || [];
    groups.forEach(function (group) {
      var inner = stripFillQuotes(group.slice(1, -1).trim()).replace(/^或\s*/, '');
      add(inner);
      inner.split(/[，,、\/／;；]|或/).forEach(function (part) {
        add(stripFillQuotes(part));
      });
    });

    // 括号外的斜杠 / “或” 并列写法
    text.split(/[\/／]/).forEach(function (part) { add(part); });
    text.replace(/[（(][^）)]*[）)]/g, '').split('或').forEach(function (part) { add(part); });
  }

  function getFillBlankParts(q) {
    var raw = String(q.correctAnswerText || q.correctAnswer || '').trim();
    if (!raw) return [];
    if (Number(q.blankCount) > 1 || /[；;]/.test(raw)) {
      return raw.split(/[；;]/).map(function (part) { return part.trim(); }).filter(Boolean);
    }
    return [raw];
  }

  function gradeAnswer(q, response) {
    if (q.type === '单选题' || q.type === '判断题') {
      return String(response || '').trim().toUpperCase() ===
        String(q.correctAnswer || '').trim().toUpperCase();
    }
    if (q.type === '填空题') {
      var normalized = normalizeForCompare(response);
      if (!normalized) return false;
      var parts = getFillBlankParts(q);
      if (!parts.length) return false;
      if (parts.length > 1) {
        // 多空填空题：按顺序分别判分，需全部答对
        var userParts = String(response).trim().split(/[；;，,、\s]+/).filter(Boolean);
        if (userParts.length !== parts.length) return false;
        return parts.every(function (part, index) {
          var accepted = new Set();
          addFillVariants(part, accepted);
          return accepted.has(normalizeForCompare(userParts[index]));
        });
      }
      var accepted = new Set();
      addFillVariants(parts[0], accepted);
      return accepted.has(normalized);
    }
    return false;
  }

  function formatOptionAnswer(q, key) {
    if (!key) return '（未作答）';
    var options = q.options || [];
    for (var i = 0; i < options.length; i++) {
      if (options[i].key === key) return key + '. ' + options[i].text;
    }
    return String(key);
  }

  function formatUserResponse(q, response) {
    if (response === null || response === undefined || String(response).trim() === '') {
      return q.type === '简答题' ? '（未记录思路）' : '（未作答）';
    }
    if (q.type === '单选题' || q.type === '判断题') {
      return formatOptionAnswer(q, String(response).trim());
    }
    if (q.type === '简答题') {
      return '思路记录：' + String(response).trim();
    }
    return String(response).trim();
  }

  function formatCorrectAnswer(q) {
    if (q.type === '单选题' || q.type === '判断题') {
      if (q.correctAnswer) {
        var options = q.options || [];
        for (var i = 0; i < options.length; i++) {
          if (options[i].key === q.correctAnswer) {
            return q.correctAnswer + '. ' + options[i].text;
          }
        }
        return String(q.correctAnswer);
      }
      return q.correctAnswerText || '待补充';
    }
    return q.correctAnswerText || q.correctAnswer || '待补充';
  }

  function formatMyAnswer(q) {
    // 优先显示最近一次答错时提交的答案；旧版初始错题则回退到 myAnswer
    var progress = state.progress[q.id];
    var latest = progress && (progress.lastWrongAnswer || progress.lastAnswer);
    if (typeof latest === 'string' && latest.trim() !== '') {
      return formatUserResponse(q, latest);
    }
    var raw = q.myAnswer;
    if (raw === null || raw === undefined || String(raw).trim() === '') return '（未作答）';
    var text = String(raw);
    if (q.type === '简答题' && /^【图片作答/.test(text)) {
      return '原卷为图片作答（原图未随网站打包）';
    }
    return text;
  }

  function getExplanation(q) {
    return q.shortAnalysis || q.explanation ||
      '原题文档未提供解析，可结合教材对应章节复习。';
  }

  /* =======================================================
     本地存储与做题会话
     ======================================================= */

  function normalizeSession(sess) {
    if (!isObject(sess) || !isObject(sess.filters)) return null;
    var rawChapter = sess.filters.chapter;
    var chapter = rawChapter === 'all' ? 'all' : Number(rawChapter);
    var type = TYPE_ORDER.indexOf(sess.filters.type) >= 0 ? sess.filters.type : 'all';
    var currentId = typeof sess.currentId === 'string' && questionById.has(sess.currentId)
      ? sess.currentId : null;
    if (!currentId) return null;
    return {
      filters: {
        chapter: chapter === 'all' || chapterById.has(chapter) ? chapter : 'all',
        type: type,
        onlyWrong: sess.filters.onlyWrong === true
      },
      orderMode: sess.orderMode === 'random' ? 'random' : 'default',
      currentId: currentId,
      updatedAt: Number(sess.updatedAt) || 0
    };
  }

  function initState() {
    var p = readStore(STORAGE.progress, {});
    var w = readStore(STORAGE.wrong, {});
    var d = readStore(STORAGE.daily, {});
    var s = readStore(STORAGE.settings, { dailyGoal: 20 });
    var sess = readStore(STORAGE.session, null);

    state.progress = isObject(p) ? p : {};
    state.wrongState = isObject(w) ? w : {};
    state.daily = isObject(d) ? d : {};

    var goal = isObject(s) ? Number(s.dailyGoal) : 20;
    if (!isFinite(goal)) goal = 20;
    state.settings = { dailyGoal: clamp(Math.round(goal), 1, 200) };

    state.session = null;
    state.practice.pendingFocusId = null;
    state.practice.filters = { chapter: 'all', type: 'all', onlyWrong: false };
    state.practice.orderMode = 'default';

    if (isObject(sess) && isObject(sess.filters)) {
      var rawChapter = sess.filters.chapter;
      var chapter = rawChapter === 'all' ? 'all' : Number(rawChapter);
      var type = TYPE_ORDER.indexOf(sess.filters.type) >= 0 ? sess.filters.type : 'all';
      state.practice.filters = {
        chapter: chapter === 'all' || chapterById.has(chapter) ? chapter : 'all',
        type: type,
        onlyWrong: sess.filters.onlyWrong === true
      };
      state.practice.orderMode = sess.orderMode === 'random' ? 'random' : 'default';
      state.session = {
        filters: Object.assign({}, state.practice.filters),
        orderMode: state.practice.orderMode,
        currentId: typeof sess.currentId === 'string' ? sess.currentId : null,
        updatedAt: sess.updatedAt || 0
      };
      state.practice.pendingFocusId = state.session.currentId;
    }
  }

  function hasLastSession() {
    return !!(state.session && state.session.currentId &&
      questionById.has(state.session.currentId));
  }

  function saveSession() {
    var q = getCurrentQuestion();
    var session = {
      filters: Object.assign({}, state.practice.filters),
      orderMode: state.practice.orderMode,
      currentId: q ? q.id : null,
      updatedAt: Date.now()
    };
    state.session = session;
    writeStore(STORAGE.session, session);
  }

  function buildDeck(options) {
    var opts = options || {};
    var p = state.practice;
    var f = p.filters;
    var list = allQuestions.filter(function (q) {
      if (f.chapter !== 'all' && Number(q.chapter) !== Number(f.chapter)) return false;
      if (f.type !== 'all' && q.type !== f.type) return false;
      if (f.onlyWrong && !isActiveWrong(q)) return false;
      return true;
    });

    if (p.orderMode === 'random') list = shuffleArray(list);
    p.deck = list;
    p.ui = {};

    if (opts.focusId) {
      var focusIndex = -1;
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === opts.focusId) {
          focusIndex = i;
          break;
        }
      }
      p.index = focusIndex >= 0 ? focusIndex : 0;
    } else if (opts.firstUnanswered) {
      var firstIndex = -1;
      for (var j = 0; j < list.length; j++) {
        if (!isAnswered(list[j].id)) {
          firstIndex = j;
          break;
        }
      }
      p.index = firstIndex >= 0 ? firstIndex : 0;
    } else {
      p.index = 0;
    }

    if (!list.length) p.index = 0;
  }

  function getCurrentQuestion() {
    var p = state.practice;
    return p.deck[p.index] || null;
  }

  /* =======================================================
     首页渲染
     ======================================================= */

  function renderHome() {
    var s = getStats();
    var canContinue = hasLastSession();
    var todayPct = state.settings.dailyGoal
      ? Math.min(100, Math.round((s.todayAnswered / state.settings.dailyGoal) * 100))
      : 0;
    var heroPct = clamp(s.progressPct, 0, 100);

    var chapterCards = DATA.chapters.map(function (ch) {
      var cs = getChapterStats(ch);
      var color = CHAPTER_COLORS[ch.id] || '#4b86a5';
      var priorityLabel = '顺序 ' + ch.priority;
      var priorityClass = '';
      return '' +
        '<article class="chapter-card" role="button" tabindex="0" data-action="open-chapter" ' +
        'data-chapter="' + esc(ch.id) + '" style="--chapter-accent:' + color + '" ' +
        'aria-label="进入' + esc(ch.title) + '练习">' +
          '<div class="chapter-top">' +
            '<span class="chapter-no">CH ' + pad2(ch.id) + '</span>' +
            '<span class="priority-badge' + priorityClass + '">' + esc(priorityLabel) + '</span>' +
          '</div>' +
          '<h3>' + esc(ch.title) + '</h3>' +
          '<p class="chapter-card-sub">' + esc(ch.fullTitle) + ' · ' + esc(ch.total) + ' 题</p>' +
          '<div class="progress-track" aria-hidden="true"><span style="width:' + cs.progressPct + '%"></span></div>' +
          '<div class="chapter-foot">' +
            '<span>已刷 ' + cs.answered + ' / ' + ch.total + '</span>' +
            '<span>待复习错题 ' + cs.activeWrong + '</span>' +
          '</div>' +
        '</article>';
    }).join('');

    var priorityItems = DATA.chapters.slice().sort(function (a, b) {
      return a.priority - b.priority;
    }).map(function (ch) {
      var cs = getChapterStats(ch);
      return { chapter: ch, stats: cs };
    }).filter(function (item) {
      return item.stats.activeWrong > 0;
    }).slice(0, 4).map(function (item, index) {
      return '' +
        '<div class="priority-item">' +
          '<span class="priority-rank">' + (index + 1) + '</span>' +
          '<div class="priority-item-main">' + esc(item.chapter.title) + ' · 错题优先复习' +
            '<small>已刷 ' + item.stats.answered + ' / ' + item.chapter.total +
            ' · 正确率 ' + (item.stats.attempts ? item.stats.accuracy + '%' : '—') + '</small>' +
          '</div>' +
          '<span class="priority-count">' + item.stats.activeWrong + ' 题待复习</span>' +
        '</div>';
    }).join('');

    var priorityHtml = priorityItems || '<div class="empty-state" style="padding:22px 10px">' +
      '<span class="empty-icon" aria-hidden="true">🌟</span>' +
      '<h3 style="font-size:16px">当前没有待复习错题</h3>' +
      '<p style="margin-bottom:0">去章节练习里巩固一遍，保持手感。</p></div>';

    dom.homeView.innerHTML = '' +
      '<section class="hero">' +
        '<div class="hero-copy">' +
          '<span class="eyebrow">人工智能导论 · 章节复习</span>' +
          '<h1>把 ' + s.total + ' 道题，<br>变成你的复习路线图。</h1>' +
          '<p class="hero-desc">已收录 ' + DATA.chapters.length + ' 章 ' + s.total +
            ' 道题，涵盖单选题、判断题和填空题。支持章节筛选、随机刷题与错题自动收录，每次作答自动保存在本机浏览器，无需登录。</p>' +
          '<div class="hero-actions">' +
            '<button class="btn btn-primary btn-lg" type="button" data-action="' +
              (canContinue ? 'continue-practice' : 'start-practice') + '">' +
              (canContinue ? '▶ 继续复习' : '▶ 开始复习') +
            '</button>' +
            (canContinue
              ? '<button class="btn btn-ghost btn-lg" type="button" data-action="start-practice">从头开始</button>'
              : '<button class="btn btn-ghost btn-lg" type="button" data-view="wrong">🎯 错题复习</button>') +
          '</div>' +
        '</div>' +
        '<div class="hero-art">' +
          '<div class="hero-ring" style="--p:' + heroPct + '" aria-label="总复习进度 ' + heroPct + '%">' +
            '<div class="hero-ring-inner"><strong>' + heroPct + '%</strong><span>总复习进度</span></div>' +
          '</div>' +
          '<span class="hero-ring-note">今日 ' + s.todayAnswered + ' / ' + state.settings.dailyGoal +
            ' 题 · 连续 ' + s.streak + ' 天</span>' +
        '</div>' +
      '</section>' +

      '<section class="stats-grid" aria-label="核心学习指标">' +
        '<div class="stat-card is-primary">' +
          '<span class="stat-icon" aria-hidden="true">📚</span>' +
          '<div class="stat-body"><span class="stat-label">总题数</span>' +
            '<span class="stat-value">' + s.total + '</span>' +
            '<span class="stat-hint">' + DATA.chapters.length + ' 章题库全覆盖</span></div>' +
        '</div>' +
        '<div class="stat-card is-success">' +
          '<span class="stat-icon" aria-hidden="true">✅</span>' +
          '<div class="stat-body"><span class="stat-label">已复习</span>' +
            '<span class="stat-value">' + s.reviewed + '<small>/ ' + s.total + '</small></span>' +
            '<span class="stat-hint">去重统计已作答题目</span></div>' +
        '</div>' +
        '<div class="stat-card is-danger">' +
          '<span class="stat-icon" aria-hidden="true">🎯</span>' +
          '<div class="stat-body"><span class="stat-label">错题待复习</span>' +
            '<span class="stat-value">' + s.activeWrong + '</span>' +
            '<span class="stat-hint">已掌握 ' + s.masteredWrong + ' · 答错自动收录</span></div>' +
        '</div>' +
        '<div class="stat-card is-gold">' +
          '<span class="stat-icon" aria-hidden="true">📈</span>' +
          '<div class="stat-body"><span class="stat-label">整体正确率</span>' +
            '<span class="stat-value">' + s.accuracy + '<small>%</small></span>' +
            '<span class="stat-hint">累计作答 ' + s.totalAttempts + ' 次</span></div>' +
        '</div>' +
      '</section>' +

      '<section class="daily-strip" aria-label="今日目标">' +
        '<span class="daily-strip-icon" aria-hidden="true">☀️</span>' +
        '<div class="daily-strip-main">' +
          '<div class="daily-strip-top">' +
            '<strong>今日目标：' + state.settings.dailyGoal + ' 题</strong>' +
            '<span>' + s.todayAnswered + ' / ' + state.settings.dailyGoal +
              ' 题 · 连续学习 ' + s.streak + ' 天</span>' +
          '</div>' +
          '<div class="progress-track" aria-hidden="true"><span style="width:' + todayPct + '%"></span></div>' +
        '</div>' +
        '<button class="btn btn-small btn-soft" type="button" data-action="start-practice">去刷题</button>' +
      '</section>' +

      '<div class="section-head">' +
        '<div><h2>' + DATA.chapters.length + ' 章复习进度</h2><p>点击任意章节卡片，直接进入对应章节练习。</p></div>' +
        '<button class="btn btn-quiet" type="button" data-action="practice-all">全部章节 →</button>' +
      '</div>' +
      '<div class="chapter-grid">' + chapterCards + '</div>' +

      '<div class="home-bottom-grid">' +
        '<section class="info-card card">' +
          '<h2>错题复习路线</h2>' +
          '<p>练习中答错的题会自动进入错题本，并按章节汇总在这里。</p>' +
          '<div class="priority-list">' + priorityHtml + '</div>' +
        '</section>' +
        '<section class="info-card tip-card">' +
          '<div><h2>复习小建议</h2>' +
            '<ul>' +
              '<li>按章节顺序先过一遍单选、判断和填空，建立整体框架。</li>' +
              '<li>答错的题会进入错题本，确认理解后再点“标记已掌握”。</li>' +
              '<li>填空题支持括号内的同义写法；多空题需按顺序用“；”隔开。</li>' +
              '<li>每天完成 ' + state.settings.dailyGoal + ' 题，保持稳定节奏。</li>' +
            '</ul>' +
          '</div>' +
          '<button class="btn btn-soft btn-small" type="button" data-view="stats" style="margin-top:16px;align-self:flex-start">查看统计与设置</button>' +
        '</section>' +
      '</div>';
  }

  /* =======================================================
     练习视图渲染与交互
     ======================================================= */

  function populateSelects() {
    var chapterOptions = '<option value="all">全部章节</option>';
    var wrongChapterOptions = '<option value="all">全部章节</option>';
    DATA.chapters.forEach(function (ch) {
      chapterOptions += '<option value="' + ch.id + '">' + esc(ch.title) + '（' + ch.total + '题）</option>';
      wrongChapterOptions += '<option value="' + ch.id + '">' + esc(ch.title) + '</option>';
    });
    dom.filterChapter.innerHTML = chapterOptions;
    dom.wrongChapter.innerHTML = wrongChapterOptions;

    var typeOptions = '<option value="all">全部题型</option>';
    var wrongTypeOptions = '<option value="all">全部题型</option>';
    TYPE_ORDER.forEach(function (type) {
      var hasType = allQuestions.some(function (q) { return q.type === type; });
      if (!hasType) return;
      typeOptions += '<option value="' + type + '">' + type + '</option>';
      wrongTypeOptions += '<option value="' + type + '">' + type + '</option>';
    });
    dom.filterType.innerHTML = typeOptions;
    dom.wrongType.innerHTML = wrongTypeOptions;
  }

  function syncFilterControls() {
    var p = state.practice;
    dom.filterChapter.value = p.filters.chapter === 'all' ? 'all' : String(p.filters.chapter);
    dom.filterType.value = p.filters.type;
    dom.filterWrong.checked = p.filters.onlyWrong === true;
    var isRandom = p.orderMode === 'random';
    dom.shuffleBtn.classList.toggle('is-active', isRandom);
    dom.shuffleBtn.setAttribute('aria-pressed', String(isRandom));
    dom.shuffleBtn.textContent = isRandom ? '🔀 随机顺序 · 开' : '🔀 随机顺序';
  }

  function syncWrongControls() {
    dom.wrongChapter.value = state.wrongView.chapter === 'all' ? 'all' : String(state.wrongView.chapter);
    dom.wrongType.value = state.wrongView.type;
    dom.wrongStatus.value = state.wrongView.status;
    if (document.activeElement !== dom.wrongSearch) {
      dom.wrongSearch.value = state.wrongView.search;
    }
  }

  function filterSummaryText() {
    var f = state.practice.filters;
    var chTitle = f.chapter === 'all'
      ? '全部章节'
      : (chapterById.get(Number(f.chapter)) ? chapterById.get(Number(f.chapter)).title : '全部章节');
    var typeText = f.type === 'all' ? '全部题型' : f.type;
    return chTitle + ' · ' + typeText + (f.onlyWrong ? ' · 只刷错题' : '');
  }

  function renderPractice() {
    syncFilterControls();
    renderPracticeBody();
  }

  function renderPracticeBody() {
    var p = state.practice;
    var deck = p.deck;
    var q = deck[p.index] || null;
    var answeredInDeck = 0;
    deck.forEach(function (item) {
      if (isAnswered(item.id)) answeredInDeck += 1;
    });

    dom.deckInfo.innerHTML = deck.length
      ? '本轮共 <strong>' + deck.length + '</strong> 题 · 已作答 <strong>' + answeredInDeck +
        '</strong> 题 · ' + esc(filterSummaryText()) + ' · ' +
        (p.orderMode === 'random' ? '随机顺序' : '章节顺序')
      : '当前筛选条件下暂无题目';

    if (!q) {
      dom.practiceProgressBar.style.width = '0%';
      dom.practiceProgressText.textContent = '0 / 0';
      var onlyWrong = p.filters.onlyWrong;
      dom.practiceBody.innerHTML = '' +
        '<div class="empty-state card">' +
          '<span class="empty-icon" aria-hidden="true">' + (onlyWrong ? '🎉' : '🔍') + '</span>' +
          '<h3>' + (onlyWrong ? '当前没有待复习的错题' : '没有找到符合条件的题目') + '</h3>' +
          '<p>' + (onlyWrong
            ? '可能这些错题已经全部标记为已掌握，或当前章节 / 题型下没有错题。可以切换筛选，或去错题本查看已掌握错题。'
            : '试试放宽章节或题型筛选，重新开始本轮练习。') + '</p>' +
          '<div class="empty-actions">' +
            '<button class="btn btn-primary" type="button" data-action="reset-practice-filters">重置筛选</button>' +
            '<button class="btn btn-outline" type="button" data-view="wrong">去错题本</button>' +
            '<button class="btn btn-quiet" type="button" data-view="home">返回首页</button>' +
          '</div>' +
        '</div>';
      return;
    }

    var pct = deck.length ? Math.round(((p.index + 1) / deck.length) * 100) : 0;
    dom.practiceProgressBar.style.width = pct + '%';
    dom.practiceProgressText.textContent = (p.index + 1) + ' / ' + deck.length;

    var ui = getUI(q.id);
    dom.practiceBody.innerHTML = renderQuestionCard(q, ui, deck.length) +
      renderPracticeFooter(p.index, deck.length);
  }

  function renderQuestionCard(q, ui, deckLen) {
    var chapterTitle = chapterById.get(Number(q.chapter))
      ? chapterById.get(Number(q.chapter)).title
      : ('第' + q.chapter + '章');
    var meta = '' +
      '<div class="question-meta">' +
        '<span class="badge badge-type">' + esc(q.type) + '</span>' +
        '<span class="badge badge-chapter">' + esc(chapterTitle) + ' · 第 ' + esc(q.number) + ' 题</span>' +
      '</div>';

    var bodyHtml = '';

    if (q.type === '单选题' || q.type === '判断题') {
      var options = q.options || [];
      var optionHtml = options.map(function (opt) {
        var selected = ui.response === opt.key;
        var isCorrectOpt = opt.key === q.correctAnswer;
        var classes = 'option';
        if (selected) classes += ' is-selected';
        if (ui.submitted) {
          classes += ' is-locked';
          if (isCorrectOpt) classes += ' is-correct';
          else if (selected) classes += ' is-wrong';
        }
        var mark = '';
        if (ui.submitted) {
          if (isCorrectOpt) mark = '✓';
          else if (selected) mark = '✗';
        }
        return '' +
          '<button class="' + classes + '" type="button" data-action="select-option" ' +
          'data-key="' + esc(opt.key) + '" ' + (ui.submitted ? 'disabled' : '') +
          ' aria-pressed="' + (selected ? 'true' : 'false') + '">' +
            '<span class="option-key">' + esc(opt.key) + '</span>' +
            '<span class="option-text">' + esc(opt.text) + '</span>' +
            '<span class="option-mark" aria-hidden="true">' + mark + '</span>' +
          '</button>';
      }).join('');

      bodyHtml = '' +
        '<div class="options' + (q.type === '判断题' ? ' options-judge' : '') + '" role="group" aria-label="选项">' +
          optionHtml +
        '</div>' +
        (!ui.submitted
          ? '<div class="submit-row">' +
              '<span class="submit-hint">' + (q.type === '判断题' ? '请选择“对”或“错”，再提交答案。' : '选择一个选项后提交。') + '</span>' +
              '<button class="btn btn-primary" id="submitAnswerBtn" type="button" data-action="submit-answer"' +
                (ui.response ? '' : ' disabled') + '>提交答案</button>' +
            '</div>'
          : '');
    } else if (q.type === '填空题') {
      var blankCount = Number(q.blankCount) || 1;
      var multiBlank = blankCount > 1;
      bodyHtml = '' +
        '<div class="answer-field">' +
          '<label for="fillInput">你的答案' + (multiBlank ? '（共 ' + blankCount + ' 空，按顺序作答）' : '') + '</label>' +
          '<input class="text-input" id="fillInput" data-role="fill-input" type="text" ' +
            'value="' + esc(ui.response) + '" placeholder="' +
            (multiBlank ? '请按顺序填写 ' + blankCount + ' 个空，用“；”隔开' : '输入答案后提交') +
            '" autocomplete="off" ' + (ui.submitted ? 'disabled' : '') + '>' +
        '</div>' +
        (!ui.submitted
          ? '<div class="submit-row">' +
              '<span class="submit-hint">' +
                (multiBlank
                  ? '本题有 ' + blankCount + ' 个空，请按横线顺序用“；”隔开，全部答对才算正确。'
                  : '按参考答案判定对错；括号内的同义写法会自动识别。') +
              '</span>' +
              '<button class="btn btn-primary" id="submitAnswerBtn" type="button" data-action="submit-answer"' +
                (String(ui.response || '').trim() ? '' : ' disabled') + '>提交答案</button>' +
            '</div>'
          : '');
    } else {
      bodyHtml = '' +
        (!ui.submitted
          ? '<div class="short-answer-box">' +
              '<label for="shortInput">思路记录（可选）</label>' +
              '<textarea class="short-textarea" id="shortInput" data-role="short-input" ' +
                'placeholder="可以先写下关键词或答题思路，再查看参考答案">' + esc(ui.response) + '</textarea>' +
            '</div>' +
            '<div class="submit-row">' +
              '<span class="submit-hint">简答题原卷为图片作答，提交后对照参考答案自评。</span>' +
              '<button class="btn btn-primary" type="button" data-action="submit-answer">查看参考答案</button>' +
            '</div>'
          : '');
    }

    var feedbackHtml = ui.submitted ? renderFeedback(q, ui) : '';
    var historyHtml = '';
    if (!ui.submitted) {
      var prevProg = state.progress[q.id];
      if (prevProg && prevProg.answered) {
        var prevRight = prevProg.lastResult === true;
        var prevAns = prevProg.lastWrongAnswer || prevProg.lastAnswer || '';
        historyHtml = '' +
          '<div class="history-note">' +
            '<strong>上次记录：</strong>' + (prevRight ? '✓ 答对' : '✗ 答错') +
            ' · 你的答案：' + esc(formatUserResponse(q, prevAns)) +
            (Number(prevProg.attempts) > 0 ? ' · 累计作答 ' + esc(prevProg.attempts) + ' 次' : '') +
          '</div>';
      }
    }
    var endBanner = '';
    if (ui.submitted && state.practice.index === deckLen - 1) {
      endBanner = '<div class="end-banner">🎉 已到本轮最后一题，可以返回首页查看统计，或重新筛选继续练习。</div>';
    }

    return '' +
      '<article class="question-card card" aria-live="polite">' +
        '<div class="question-head">' +
          meta +
          '<span class="question-number">第 ' + (state.practice.index + 1) + ' / ' + deckLen + ' 题</span>' +
        '</div>' +
        '<h2 class="question-stem">' + esc(q.stem) + '</h2>' +
        historyHtml +
        bodyHtml +
        feedbackHtml +
        endBanner +
      '</article>';
  }

  function renderFeedback(q, ui) {
    var isShort = q.type === '简答题';
    var fbClass = 'is-neutral';
    var fbIcon = '📖';
    var fbTitle = '参考答案';

    if (isShort) {
      if (ui.selfResult === true) {
        fbClass = 'is-correct';
        fbIcon = '✓';
        fbTitle = '已自评：答对';
      } else if (ui.selfResult === false) {
        fbClass = 'is-wrong';
        fbIcon = '✗';
        fbTitle = '已自评：答错';
      }
    } else if (ui.isCorrect === true) {
      fbClass = 'is-correct';
      fbIcon = '✓';
      fbTitle = '回答正确';
    } else {
      fbClass = 'is-wrong';
      fbIcon = '✗';
      fbTitle = '回答错误';
    }

    var userBoxClass = 'compare-box';
    if (!isShort) {
      if (ui.isCorrect === true) userBoxClass += ' is-right';
      else if (ui.isCorrect === false) userBoxClass += ' is-user-wrong';
    }
    var rightBoxClass = 'compare-box is-right';

    var explanation = getExplanation(q);
    var fullExplanation = q.explanation && q.explanation !== q.shortAnalysis
      ? '<details class="more-explanation"><summary>展开详细解析</summary><p>' +
        esc(q.explanation) + '</p></details>'
      : '';

    var knowledge = q.knowledgePoint || q.knowledgeCategory || '';
    var metaChips = '';
    if (knowledge && knowledge !== '待补充') {
      metaChips += '<span class="meta-chip">🏷️ 知识点：' + esc(knowledge) + '</span>';
    }
    if (q.wrongTag) {
      metaChips += '<span class="meta-chip">🧩 错因：' + esc(q.wrongTag) + '</span>';
    }
    if (q.textbookPage && q.textbookPage !== '待补充') {
      metaChips += '<span class="meta-chip">📖 教材页码：' + esc(q.textbookPage) + '</span>';
    }
    if (q.sourcePage) {
      metaChips += '<span class="meta-chip">📄 题库出处：' + esc(q.sourcePage) + '</span>';
    }
    var metaListHtml = metaChips ? '<div class="meta-list">' + metaChips + '</div>' : '';

    var originHtml = '';
    if (q.isWrong === true || isShort) {
      originHtml = '' +
        '<div class="origin-answer">' +
          '<strong>原卷作答</strong>' +
          '<span>' + esc(formatMyAnswer(q)) + '</span>' +
        '</div>';
    }

    var actionsHtml = '';
    if (isWrongBankQuestion(q)) {
      var mastered = isMastered(q.id);
      actionsHtml += '' +
        '<button class="btn btn-small ' + (mastered ? 'btn-quiet' : 'btn-soft') + '" type="button" ' +
          'data-action="toggle-mastered" data-id="' + esc(q.id) + '">' +
          (mastered ? '↩ 恢复未掌握' : '✓ 标记已掌握') +
        '</button>';
    }

    var selfEvalHtml = '';
    if (isShort) {
      if (ui.selfResult === null || ui.selfResult === undefined) {
        selfEvalHtml = '' +
          '<div class="self-eval">' +
            '<span>对照参考答案自评：</span>' +
            '<button class="btn btn-small btn-soft" type="button" data-action="self-evaluate" data-result="correct">我答对了</button>' +
            '<button class="btn btn-small btn-outline" type="button" data-action="self-evaluate" data-result="wrong">没答对</button>' +
          '</div>';
      } else {
        selfEvalHtml = '' +
          '<div class="self-eval">' +
            '<span class="self-eval-result">' + (ui.selfResult ? '✓ 已记录：答对' : '✗ 已记录：答错，已加入错题复习') + '</span>' +
          '</div>';
      }
    }

    var feedbackActions = '';
    if (actionsHtml) {
      feedbackActions += '<div class="feedback-actions">' + actionsHtml + '</div>';
    }
    feedbackActions += selfEvalHtml;

    return '' +
      '<section class="feedback ' + fbClass + '" aria-label="答题反馈">' +
        '<div class="feedback-head">' +
          '<span class="feedback-icon" aria-hidden="true">' + fbIcon + '</span>' +
          '<span>' + fbTitle + '</span>' +
        '</div>' +
        '<div class="feedback-answer-grid">' +
          '<div class="' + userBoxClass + '">' +
            '<span class="compare-label">你的答案</span>' +
            '<p class="compare-value">' + esc(formatUserResponse(q, ui.response)) + '</p>' +
          '</div>' +
          '<div class="' + rightBoxClass + '">' +
            '<span class="compare-label">正确答案</span>' +
            '<p class="compare-value">' + esc(formatCorrectAnswer(q)) + '</p>' +
          '</div>' +
        '</div>' +
        originHtml +
        '<div class="explain-box">' +
          '<div class="explain-title"><span aria-hidden="true">💡</span><span>解析</span></div>' +
          '<p class="explain-text">' + esc(explanation) + '</p>' +
          fullExplanation +
        '</div>' +
        metaListHtml +
        feedbackActions +
      '</section>';
  }

  function renderPracticeFooter(index, total) {
    return '' +
      '<div class="practice-footer">' +
        '<button class="btn btn-outline" type="button" data-action="prev-question"' +
          (index <= 0 ? ' disabled' : '') + '>← 上一题</button>' +
        '<span class="question-pos">第 ' + (index + 1) + ' / ' + total + ' 题</span>' +
        '<button class="btn btn-primary" type="button" data-action="next-question"' +
          (index >= total - 1 ? ' disabled' : '') + '>下一题 →</button>' +
      '</div>';
  }

  function enterPractice(options) {
    var opts = options || {};
    var p = state.practice;

    if (opts.chapter !== undefined) {
      var rawChapter = opts.chapter;
      var chapter = rawChapter === 'all' ? 'all' : Number(rawChapter);
      p.filters.chapter = chapter === 'all' || chapterById.has(chapter) ? chapter : 'all';
    }
    if (opts.type !== undefined) {
      p.filters.type = TYPE_ORDER.indexOf(opts.type) >= 0 ? opts.type : 'all';
    }
    if (opts.onlyWrong !== undefined) {
      p.filters.onlyWrong = opts.onlyWrong === true;
    }
    if (opts.orderMode !== undefined) {
      p.orderMode = opts.orderMode === 'random' ? 'random' : 'default';
    }

    buildDeck({
      focusId: opts.focusId || null,
      firstUnanswered: opts.firstUnanswered === true
    });
    saveSession();
    syncFilterControls();
    showView('practice');
  }

  function onPracticeFilterChange() {
    var p = state.practice;
    p.filters.chapter = dom.filterChapter.value === 'all' ? 'all' : Number(dom.filterChapter.value);
    p.filters.type = dom.filterType.value;
    p.filters.onlyWrong = dom.filterWrong.checked;
    buildDeck({ firstUnanswered: false });
    saveSession();
    renderPractice();
  }

  function toggleShuffle() {
    var p = state.practice;
    var current = getCurrentQuestion();
    p.orderMode = p.orderMode === 'random' ? 'default' : 'random';
    buildDeck({ focusId: current ? current.id : null });
    saveSession();
    syncFilterControls();
    renderPracticeBody();
    showToast(p.orderMode === 'random' ? '已开启随机顺序' : '已恢复章节顺序');
  }

  function resetPracticeFilters() {
    var p = state.practice;
    p.filters = { chapter: 'all', type: 'all', onlyWrong: false };
    p.orderMode = 'default';
    buildDeck({ firstUnanswered: false });
    saveSession();
    syncFilterControls();
    renderPracticeBody();
    showToast('已重置筛选');
  }

  function selectOption(key) {
    var q = getCurrentQuestion();
    if (!q) return;
    var ui = getUI(q.id);
    if (ui.submitted) return;
    ui.response = key;
    renderPracticeBody();
  }

  function submitAnswer() {
    var q = getCurrentQuestion();
    if (!q) return;
    var ui = getUI(q.id);
    if (ui.submitted) return;

    if (q.type === '单选题' || q.type === '判断题') {
      if (!ui.response) {
        showToast('请先选择一个选项');
        return;
      }
      var okChoice = gradeAnswer(q, ui.response);
      finishObjective(q, ui, okChoice);
      return;
    }

    if (q.type === '填空题') {
      var input = document.getElementById('fillInput');
      var value = input ? input.value.trim() : String(ui.response || '').trim();
      if (!value) {
        showToast('请先填写答案');
        return;
      }
      ui.response = value;
      var okFill = gradeAnswer(q, value);
      finishObjective(q, ui, okFill);
      return;
    }

    var textarea = document.getElementById('shortInput');
    if (textarea) ui.response = textarea.value.trim();
    ui.submitted = true;
    ui.isCorrect = null;
    ui.selfResult = null;
    renderPracticeBody();
    saveSession();
  }

  function finishObjective(q, ui, isCorrect) {
    ui.submitted = true;
    ui.isCorrect = isCorrect;
    ui.selfResult = isCorrect;
    recordResult(q, ui.response, isCorrect);
    renderPracticeBody();
    saveSession();
    if (!isCorrect) showToast('回答错误，已加入错题复习');
  }

  function selfEvaluate(resultCorrect) {
    var q = getCurrentQuestion();
    if (!q || q.type !== '简答题') return;
    var ui = getUI(q.id);
    if (!ui.submitted) return;
    if (typeof ui.selfResult === 'boolean') return;
    ui.selfResult = !!resultCorrect;
    ui.isCorrect = !!resultCorrect;
    recordResult(q, ui.response || '', !!resultCorrect);
    renderPracticeBody();
    saveSession();
    showToast(resultCorrect ? '已记录：答对' : '已记录：答错，已加入错题复习');
  }

  function moveQuestion(delta) {
    var p = state.practice;
    if (!p.deck.length) return;
    var next = p.index + delta;
    if (next < 0 || next >= p.deck.length) return;
    p.index = next;
    renderPracticeBody();
    saveSession();
  }

  function practiceOne(id) {
    var q = questionById.get(id);
    if (!q) return;
    enterPractice({
      chapter: q.chapter,
      type: q.type,
      onlyWrong: false,
      orderMode: 'default',
      focusId: q.id
    });
  }

  function startWrongPractice() {
    enterPractice({
      chapter: state.wrongView.chapter,
      type: state.wrongView.type,
      onlyWrong: true,
      orderMode: 'random',
      firstUnanswered: false
    });
  }

  /* =======================================================
     错题本渲染与筛选
     ======================================================= */

  function getFilteredWrongList() {
    var wv = state.wrongView;
    var keyword = wv.search.trim().toLowerCase();
    var list = allQuestions.filter(function (q) {
      if (!isWrongBankQuestion(q)) return false;
      if (wv.chapter !== 'all' && Number(q.chapter) !== Number(wv.chapter)) return false;
      if (wv.type !== 'all' && q.type !== wv.type) return false;
      if (wv.status === 'unmastered' && isMastered(q.id)) return false;
      if (wv.status === 'mastered' && !isMastered(q.id)) return false;
      if (keyword) {
        var haystack = [
          q.stem, q.knowledgePoint, q.knowledgeCategory, q.myAnswer,
          q.correctAnswerText, q.wrongTag, q.type, q.chapterTitle, q.shortAnalysis
        ].join(' ').toLowerCase();
        if (haystack.indexOf(keyword) === -1) return false;
      }
      return true;
    });

    list.sort(function (a, b) {
      var am = isMastered(a.id) ? 1 : 0;
      var bm = isMastered(b.id) ? 1 : 0;
      if (am !== bm) return am - bm;

      var aChapter = chapterById.get(Number(a.chapter));
      var bChapter = chapterById.get(Number(b.chapter));
      var ap = Number(a.reviewPriority) || (aChapter ? aChapter.priority : 99);
      var bp = Number(b.reviewPriority) || (bChapter ? bChapter.priority : 99);
      if (ap !== bp) return ap - bp;

      var ai = chapterOrder.indexOf(Number(a.chapter));
      var bi = chapterOrder.indexOf(Number(b.chapter));
      if (ai !== bi) return ai - bi;
      return Number(a.number) - Number(b.number);
    });
    return list;
  }

  function renderWrong() {
    syncWrongControls();
    renderWrongSummary();

    var list = getFilteredWrongList();
    var limit = state.wrongView.limit;
    var visible = list.slice(0, limit);

    if (!list.length) {
      var bank = allQuestions.filter(isWrongBankQuestion);
      var active = bank.filter(function (q) { return !isMastered(q.id); });
      var mastered = bank.length - active.length;
      var emptyTitle = '当前筛选下没有错题';
      var emptyDesc = '可以调整章节、题型或掌握状态筛选；也可以清空搜索关键词。';
      if (!bank.length) {
        emptyTitle = '错题本还是空的';
        emptyDesc = '在章节练习中答错的题会自动收录到这里，先去刷一组题吧。';
      } else if (state.wrongView.status === 'unmastered' && active.length === 0) {
        emptyTitle = '太棒了，待复习错题已经清零';
        emptyDesc = '所有错题都已标记为已掌握。可以切到“已掌握”回顾，或在“全部”里恢复需要重练的题目。';
      } else if (state.wrongView.status === 'mastered' && mastered === 0) {
        emptyTitle = '还没有已掌握的错题';
        emptyDesc = '在待复习错题里确认理解后，点击“标记已掌握”，它们会出现在这里。';
      }
      dom.wrongList.innerHTML = '' +
        '<div class="empty-state card">' +
          '<span class="empty-icon" aria-hidden="true">' + (active.length === 0 && bank.length ? '🎉' : '📭') + '</span>' +
          '<h3>' + emptyTitle + '</h3>' +
          '<p>' + emptyDesc + '</p>' +
          '<div class="empty-actions">' +
            '<button class="btn btn-primary" type="button" data-action="wrong-reset-filters">重置筛选</button>' +
            '<button class="btn btn-outline" type="button" data-action="show-all-wrong">查看全部错题</button>' +
            '<button class="btn btn-outline" type="button" data-action="start-wrong-practice">去刷待复习错题</button>' +
          '</div>' +
        '</div>';
      return;
    }

    var cardsHtml = visible.map(wrongCardHtml).join('');
    var moreHtml = '';
    if (list.length > visible.length) {
      moreHtml = '' +
        '<div class="load-more-row">' +
          '<button class="btn btn-soft" type="button" data-action="wrong-more">加载更多（还有 ' +
            (list.length - visible.length) + ' 题）</button>' +
        '</div>';
    }

    dom.wrongList.innerHTML = '' +
      '<div class="deck-info" style="margin:0 0 12px;padding-top:0;border-top:0">' +
        '筛选结果：共 <strong>' + list.length + '</strong> 题，当前显示 <strong>' +
        visible.length + '</strong> 题' +
      '</div>' +
      '<div class="wrong-list">' + cardsHtml + '</div>' +
      moreHtml;
  }

  function renderWrongSummary() {
    var bank = allQuestions.filter(isWrongBankQuestion);
    var activeCount = 0;
    var masteredCount = 0;
    bank.forEach(function (q) {
      if (isMastered(q.id)) masteredCount += 1;
      else activeCount += 1;
    });
    var pct = bank.length ? Math.round((masteredCount / bank.length) * 100) : 0;

    var priorityChapters = DATA.chapters.slice().sort(function (a, b) {
      return a.priority - b.priority;
    }).map(function (ch) {
      var cs = getChapterStats(ch);
      return { chapter: ch, activeWrong: cs.activeWrong };
    }).filter(function (item) {
      return item.activeWrong > 0;
    }).slice(0, 3);

    var priorityText = priorityChapters.length
      ? priorityChapters.map(function (item) {
          return item.chapter.title + '（' + item.activeWrong + ' 题）';
        }).join(' → ')
      : '当前没有待复习错题';

    dom.wrongSummary.innerHTML = '' +
      '<div class="wrong-summary-main">' +
        '<h2>错题本 · 已掌握 ' + masteredCount + ' / ' + bank.length + ' 道</h2>' +
        '<p>练习中答错的题会自动收录，把“待复习”逐题变成“已掌握”。</p>' +
        '<div class="progress-track" aria-hidden="true"><span style="width:' + pct + '%"></span></div>' +
        '<div class="wrong-priority-note">待复习最多：<strong>' + esc(priorityText) + '</strong></div>' +
      '</div>' +
      '<div class="wrong-summary-stats">' +
        '<div class="summary-pill is-danger"><strong>' + activeCount + '</strong><span>待复习</span></div>' +
        '<div class="summary-pill is-success"><strong>' + masteredCount + '</strong><span>已掌握</span></div>' +
        '<div class="summary-pill is-primary"><strong>' + bank.length + '</strong><span>错题总数</span></div>' +
      '</div>';
  }

  function wrongCardHtml(q) {
    var mastered = isMastered(q.id);
    var chapterTitle = chapterById.get(Number(q.chapter))
      ? chapterById.get(Number(q.chapter)).title
      : ('第' + q.chapter + '章');
    var note = q.shortAnalysis || q.explanation ||
      '原题文档未提供解析，可结合教材对应章节复习。';
    var knowledgeText = q.knowledgePoint || q.knowledgeCategory || '';
    var extraBadge = q.knowledgeCategory
      ? '<span class="badge badge-soft">' + esc(q.knowledgeCategory) + '</span>'
      : '';

    return '' +
      '<article class="wrong-card card' + (mastered ? ' is-mastered' : '') + '" data-id="' + esc(q.id) + '">' +
        '<div class="wrong-card-top">' +
          '<div class="wrong-meta">' +
            '<span class="badge badge-chapter">' + esc(chapterTitle) + ' · 第 ' + esc(q.number) + ' 题</span>' +
            '<span class="badge badge-type">' + esc(q.type) + '</span>' +
            (q.wrongTag ? '<span class="badge badge-tag">' + esc(q.wrongTag) + '</span>' : '') +
            extraBadge +
          '</div>' +
          '<span class="status-pill' + (mastered ? ' is-done' : '') + '">' +
            (mastered ? '✓ 已掌握' : '待复习') +
          '</span>' +
        '</div>' +
        '<h3 class="wrong-stem">' + esc(q.stem) + '</h3>' +
        '<div class="wrong-answer-grid">' +
          '<div class="wrong-answer-box">' +
            '<span class="compare-label">我的作答</span>' +
            '<p>' + esc(formatMyAnswer(q)) + '</p>' +
          '</div>' +
          '<div class="wrong-answer-box is-right">' +
            '<span class="compare-label">正确答案</span>' +
            '<p>' + esc(formatCorrectAnswer(q)) + '</p>' +
          '</div>' +
        '</div>' +
        '<div class="wrong-note"><strong>解析</strong>' + esc(note) + '</div>' +
        '<div class="wrong-foot">' +
          '<div class="wrong-foot-meta">' +
            (q.textbookPage && q.textbookPage !== '待补充'
              ? '<span>📖 教材页码：' + esc(q.textbookPage) + '</span>'
              : '') +
            (q.sourcePage ? '<span>📄 ' + esc(q.sourcePage) + '</span>' : '') +
            (knowledgeText ? '<span>🏷️ ' + esc(knowledgeText) + '</span>' : '') +
          '</div>' +
          '<div class="wrong-actions">' +
            '<button class="btn btn-small btn-ghost" type="button" data-action="practice-one" data-id="' + esc(q.id) + '">练这道</button>' +
            '<button class="btn btn-small ' + (mastered ? 'btn-quiet' : 'btn-soft') + '" type="button" ' +
              'data-action="toggle-mastered" data-id="' + esc(q.id) + '">' +
              (mastered ? '↩ 恢复未掌握' : '✓ 标记已掌握') +
            '</button>' +
          '</div>' +
        '</div>' +
      '</article>';
  }

  function resetWrongFilters() {
    state.wrongView = {
      chapter: 'all',
      type: 'all',
      status: 'unmastered',
      search: '',
      limit: WRONG_PAGE_SIZE
    };
    dom.wrongSearch.value = '';
    syncWrongControls();
    renderWrong();
    showToast('已重置错题筛选');
  }

  /* =======================================================
     统计与设置渲染
     ======================================================= */

  function renderStats() {
    var s = getStats();

    var chapterRows = DATA.chapters.map(function (ch) {
      var cs = getChapterStats(ch);
      var color = CHAPTER_COLORS[ch.id] || '#4b86a5';
      var priorityLabel = '顺序 ' + ch.priority;
      return '' +
        '<div class="chapter-stat">' +
          '<div class="chapter-stat-head">' +
            '<div class="chapter-stat-name">' + esc(ch.title) +
              '<span class="priority-badge' + (ch.priority <= 2 ? ' is-top' : '') + '">' + priorityLabel + '</span>' +
            '</div>' +
            '<span class="chapter-stat-num">已刷 ' + cs.answered + ' / ' + ch.total +
              ' · 正确率 ' + (cs.attempts ? cs.accuracy + '%' : '—') + '</span>' +
          '</div>' +
          '<div class="progress-track" aria-hidden="true"><span style="width:' + cs.progressPct +
            '%;background:' + color + '"></span></div>' +
          '<div class="chapter-stat-sub">' +
            '<span>待复习错题 ' + cs.activeWrong + ' 题</span>' +
            '<span>已掌握 ' + cs.mastered + ' 题</span>' +
          '</div>' +
        '</div>';
    }).join('');

    var typeCounts = {};
    TYPE_ORDER.forEach(function (type) { typeCounts[type] = 0; });
    allQuestions.forEach(function (q) {
      if (typeCounts[q.type] === undefined) typeCounts[q.type] = 0;
      typeCounts[q.type] += 1;
    });
    var typeKeys = Object.keys(typeCounts).filter(function (type) {
      return typeCounts[type] > 0;
    });
    var maxType = 1;
    typeKeys.forEach(function (type) { maxType = Math.max(maxType, typeCounts[type] || 0); });
    var typeRows = typeKeys.map(function (type) {
      var count = typeCounts[type] || 0;
      var width = Math.round((count / maxType) * 100);
      return '' +
        '<div class="tag-row">' +
          '<span class="tag-row-name">' + esc(type) + '</span>' +
          '<div class="tag-track" aria-hidden="true"><span style="width:' + width + '%"></span></div>' +
          '<span class="tag-row-count">' + count + '</span>' +
        '</div>';
    }).join('');
    var typeSummary = typeKeys.map(function (type) {
      return '<span>' + esc(type) + ' ' + typeCounts[type] + ' 题</span>';
    }).join('');

    dom.statsContent.innerHTML = '' +
      '<div class="stats-overview">' +
        '<div class="stat-card is-success"><span class="stat-icon" aria-hidden="true">✅</span>' +
          '<div class="stat-body"><span class="stat-label">已复习题目</span>' +
          '<span class="stat-value">' + s.reviewed + '<small>/ ' + s.total + '</small></span>' +
          '<span class="stat-hint">去重后的已作答题目</span></div></div>' +
        '<div class="stat-card is-primary"><span class="stat-icon" aria-hidden="true">🖊️</span>' +
          '<div class="stat-body"><span class="stat-label">累计作答</span>' +
          '<span class="stat-value">' + s.totalAttempts + '<small>次</small></span>' +
          '<span class="stat-hint">含重复练习与错题重刷</span></div></div>' +
        '<div class="stat-card is-gold"><span class="stat-icon" aria-hidden="true">📈</span>' +
          '<div class="stat-body"><span class="stat-label">整体正确率</span>' +
          '<span class="stat-value">' + s.accuracy + '<small>%</small></span>' +
          '<span class="stat-hint">按累计作答次数计算</span></div></div>' +
        '<div class="stat-card is-danger"><span class="stat-icon" aria-hidden="true">🎯</span>' +
          '<div class="stat-body"><span class="stat-label">错题掌握</span>' +
          '<span class="stat-value">' + s.masteredWrong + '<small>题</small></span>' +
          '<span class="stat-hint">当前仍有 ' + s.activeWrong + ' 题待复习</span></div></div>' +
      '</div>' +

      '<div class="stats-two-col">' +
        '<section class="stats-panel card">' +
          '<h2>章节掌握情况</h2>' +
          '<p class="stats-panel-sub">按章节顺序展示已刷进度与错题掌握情况。</p>' +
          '<div class="chapter-stat-list">' + chapterRows + '</div>' +
          '<div class="type-summary" aria-label="题型分布">' + typeSummary + '</div>' +
        '</section>' +
        '<section class="stats-panel card">' +
          '<h2>题型分布</h2>' +
          '<p class="stats-panel-sub">按题型统计当前题库题量。</p>' +
          '<div class="tag-list">' + typeRows + '</div>' +
        '</section>' +
      '</div>' +

      '<section class="settings-panel card">' +
        '<h2>学习设置与数据同步</h2>' +
        '<p class="stats-panel-sub">学习记录默认保存在本机浏览器；可用同步码或备份文件在电脑和手机之间合并同步。</p>' +
        '<div class="settings-row">' +
          '<label class="field" for="dailyGoalInput">' +
            '<span>每日目标（题）</span>' +
            '<input id="dailyGoalInput" type="number" min="1" max="200" step="1" value="' + state.settings.dailyGoal + '">' +
          '</label>' +
          '<button class="btn btn-primary" type="button" data-action="save-goal">保存目标</button>' +
        '</div>' +
        '<div class="settings-actions">' +
          '<button class="btn btn-primary" type="button" data-action="generate-sync-code">生成同步码</button>' +
          '<button class="btn btn-soft" type="button" data-action="open-import-code">粘贴同步码导入</button>' +
          '<button class="btn btn-soft" type="button" data-action="export-data">导出备份文件</button>' +
          '<button class="btn btn-soft" type="button" data-action="pick-import-file">导入备份文件</button>' +
          '<input id="importFileInput" type="file" accept=".json,application/json" hidden>' +
          '<button class="btn btn-danger-soft" type="button" data-action="reset-data">重置全部学习记录</button>' +
        '</div>' +
        '<div class="sync-panel" id="syncPanel" hidden>' +
          '<div class="sync-panel-head">' +
            '<strong id="syncPanelTitle">同步码</strong>' +
            '<button class="sync-close" type="button" data-action="close-sync-panel" aria-label="关闭同步面板">×</button>' +
          '</div>' +
          '<textarea id="syncCodeArea" class="sync-code-area" spellcheck="false" autocomplete="off" autocapitalize="off" autocorrect="off" placeholder=""></textarea>' +
          '<div class="sync-panel-actions">' +
            '<button class="btn btn-soft btn-small" type="button" data-action="paste-clipboard-code">读取剪贴板同步码</button>' +
            '<button class="btn btn-soft btn-small" type="button" data-action="copy-sync-code">复制同步码</button>' +
            '<button class="btn btn-primary btn-small" type="button" data-action="apply-sync-code">合并同步码数据</button>' +
          '</div>' +
          '<p class="sync-panel-tip" id="syncPanelTip"></p>' +
        '</div>' +
        '<div class="settings-note">' +
          '<strong>同步方法：</strong>在电脑端点击“生成同步码”，把同步码发到手机端（微信、备忘录或 AirDrop 均可）；手机打开网站进入“统计 → 粘贴同步码导入”，点击“合并同步码数据”即可。反过来也可以把手机端记录同步回电脑。' +
          '合并时不会清空本机已有记录：同一道题以更新时间较新的记录为准，每日统计取较大值避免重复计数。' +
          '“重置”只清空当前浏览器里的学习记录，不会修改题库文件。' +
        '</div>' +
      '</section>';
  }

  function saveDailyGoal() {
    var input = document.getElementById('dailyGoalInput');
    if (!input) return;
    var value = Math.round(Number(input.value));
    if (!isFinite(value) || value < 1 || value > 200) {
      showToast('请输入 1–200 之间的整数');
      input.focus();
      return;
    }
    state.settings.dailyGoal = value;
    writeStore(STORAGE.settings, state.settings);
    updateTopbar();
    renderStats();
    showToast('每日目标已保存：' + value + ' 题');
  }

  function buildBackupPayload() {
    return {
      exportedAt: new Date().toISOString(),
      app: '人工智能导论复习站',
      version: 2,
      settings: state.settings,
      progress: state.progress,
      wrong: state.wrongState,
      daily: state.daily,
      session: state.session
    };
  }

  function exportData() {
    try {
      var payload = buildBackupPayload();
      var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = '人工智能导论-学习记录备份.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      showToast('学习数据已导出');
    } catch (err) {
      showToast('当前浏览器不支持直接导出，请换用 Chrome / Edge / Safari 打开');
    }
  }

  function bytesToBase64(bytes) {
    var binary = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function base64ToBytes(text) {
    var binary = atob(text);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  async function encodeSyncCode(payload) {
    var json = JSON.stringify(payload);
    var bytes = new TextEncoder().encode(json);
    if (typeof CompressionStream !== 'undefined') {
      try {
        var stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
        var buffer = await new Response(stream).arrayBuffer();
        return 'AIREV1:' + bytesToBase64(new Uint8Array(buffer));
      } catch (err) { /* 压缩失败时退回未压缩格式 */ }
    }
    return 'AIREV1P:' + bytesToBase64(bytes);
  }

  async function decodeSyncCode(raw) {
    var text = String(raw || '').trim();
    if (!text) throw new Error('同步码为空');
    if (text.charAt(0) === '{') return JSON.parse(text);

    // 兼容聊天软件/输入法带来的换行、空格、零宽字符、引号及前后说明文字
    var compact = text
      .replace(/[\s\u200b-\u200d\ufeff]+/g, '')
      .replace(/[“”"'‘’]/g, '');
    var startAt = compact.toUpperCase().indexOf('AIREV1');
    if (startAt > 0) compact = compact.slice(startAt);
    var m = /^AIREV1(P?):([A-Za-z0-9+/=]+)/i.exec(compact);
    if (!m) throw new Error('不是有效的同步码（应以 AIREV1: 开头）');
    var compressed = m[1] === '';
    var b64 = m[2].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    var bytes;
    try {
      bytes = base64ToBytes(b64);
    } catch (err) {
      throw new Error('同步码字符不完整或含有非法字符');
    }
    if (compressed) {
      if (typeof DecompressionStream === 'undefined') {
        throw new Error('当前浏览器不支持解压同步码，请改用备份文件导入');
      }
      try {
        var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
        bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      } catch (err) {
        throw new Error('同步码内容不完整，请重新复制完整同步码');
      }
    }
    try {
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch (err) {
      throw new Error('同步码内容不完整，请重新复制完整同步码');
    }
  }

  function wrongRecordTime(rec) {
    if (!isObject(rec)) return 0;
    return Math.max(
      Number(rec.lastWrongAt) || 0,
      Number(rec.masteredAt) || 0,
      Number(rec.addedAt) || 0,
      Number(rec.updatedAt) || 0
    );
  }

  function mergeImportedData(payload) {
    if (!isObject(payload)) throw new Error('数据格式不正确');
    var incProgress = isObject(payload.progress) ? payload.progress : {};
    var incWrong = isObject(payload.wrong) ? payload.wrong : {};
    var incDaily = isObject(payload.daily) ? payload.daily : {};
    var incSettings = isObject(payload.settings) ? payload.settings : {};

    var addedQuestions = 0;
    var updatedQuestions = 0;
    var addedWrong = 0;
    var updatedWrong = 0;
    var updatedDays = 0;
    var goalUpdated = false;

    Object.keys(incProgress).forEach(function (id) {
      if (!questionById.has(id) || !isObject(incProgress[id])) return;
      var inc = incProgress[id];
      var cur = state.progress[id];
      if (!isObject(cur)) {
        state.progress[id] = inc;
        addedQuestions += 1;
        return;
      }
      var curTime = Number(cur.updatedAt) || 0;
      var incTime = Number(inc.updatedAt) || 0;
      if (incTime > curTime) {
        state.progress[id] = inc;
        updatedQuestions += 1;
      } else if (incTime === curTime && incTime !== 0) {
        var attempts = Math.max(Number(cur.attempts) || 0, Number(inc.attempts) || 0);
        var correct = Math.max(Number(cur.correct) || 0, Number(inc.correct) || 0);
        var wrong = Math.max(Number(cur.wrong) || 0, Number(inc.wrong) || 0);
        if (attempts !== cur.attempts || correct !== cur.correct || wrong !== cur.wrong) {
          state.progress[id] = Object.assign({}, cur, inc, {
            attempts: attempts, correct: correct, wrong: wrong
          });
          updatedQuestions += 1;
        }
      }
    });

    Object.keys(incWrong).forEach(function (id) {
      if (!questionById.has(id) || !isObject(incWrong[id])) return;
      var inc = incWrong[id];
      var cur = state.wrongState[id];
      if (!isObject(cur)) {
        state.wrongState[id] = inc;
        addedWrong += 1;
        return;
      }
      var curTime = wrongRecordTime(cur);
      var incTime = wrongRecordTime(inc);
      if (incTime > curTime) {
        state.wrongState[id] = inc;
        updatedWrong += 1;
      } else if (incTime === curTime) {
        var merged = Object.assign({}, cur, inc, {
          wrongCount: Math.max(Number(cur.wrongCount) || 0, Number(inc.wrongCount) || 0),
          mastered: cur.mastered === true || inc.mastered === true
        });
        if (merged.mastered) {
          merged.masteredAt = Math.max(Number(cur.masteredAt) || 0, Number(inc.masteredAt) || 0) || merged.masteredAt;
        }
        if (JSON.stringify(merged) !== JSON.stringify(cur)) {
          state.wrongState[id] = merged;
          updatedWrong += 1;
        }
      }
    });

    Object.keys(incDaily).forEach(function (day) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !isObject(incDaily[day])) return;
      var inc = incDaily[day];
      var cur = isObject(state.daily[day]) ? state.daily[day] : { answered: 0, correct: 0, wrong: 0, updatedAt: 0 };
      var mergedDay = {
        answered: Math.max(Number(cur.answered) || 0, Number(inc.answered) || 0),
        correct: Math.max(Number(cur.correct) || 0, Number(inc.correct) || 0),
        wrong: Math.max(Number(cur.wrong) || 0, Number(inc.wrong) || 0),
        updatedAt: Math.max(Number(cur.updatedAt) || 0, Number(inc.updatedAt) || 0)
      };
      if (!isObject(state.daily[day]) ||
          mergedDay.answered !== cur.answered ||
          mergedDay.correct !== cur.correct ||
          mergedDay.wrong !== cur.wrong) {
        state.daily[day] = mergedDay;
        updatedDays += 1;
      }
    });

    var incomingGoal = Math.round(Number(incSettings.dailyGoal));
    if (isFinite(incomingGoal) && incomingGoal >= 1 && incomingGoal <= 200) {
      if (state.settings.dailyGoal !== incomingGoal) {
        state.settings.dailyGoal = incomingGoal;
        goalUpdated = true;
      }
    }

    var hadLocalProgress = Object.keys(state.progress).some(function (id) {
      return state.progress[id] && state.progress[id].answered;
    }) && addedQuestions < Object.keys(state.progress).length;
    var incomingSession = normalizeSession(payload.session);
    var sessionUpdated = false;
    if (incomingSession) {
      var localSessionTime = state.session ? (Number(state.session.updatedAt) || 0) : 0;
      if (!hadLocalProgress || !state.session || incomingSession.updatedAt >= localSessionTime) {
        state.session = incomingSession;
        state.practice.filters = Object.assign({}, incomingSession.filters);
        state.practice.orderMode = incomingSession.orderMode;
        state.practice.pendingFocusId = null;
        writeStore(STORAGE.session, incomingSession);
        sessionUpdated = true;
      }
    }

    writeStore(STORAGE.progress, state.progress);
    writeStore(STORAGE.wrong, state.wrongState);
    writeStore(STORAGE.daily, state.daily);
    writeStore(STORAGE.settings, state.settings);

    state.practice.ui = {};
    buildDeck({
      focusId: sessionUpdated && state.session ? state.session.currentId : null,
      firstUnanswered: false
    });
    syncFilterControls();
    syncWrongControls();
    updateTopbar();
    if (state.view === 'stats') renderStats();
    else if (state.view === 'home') renderHome();
    else if (state.view === 'practice') renderPractice();
    else if (state.view === 'wrong') renderWrong();

    return {
      addedQuestions: addedQuestions,
      updatedQuestions: updatedQuestions,
      addedWrong: addedWrong,
      updatedWrong: updatedWrong,
      updatedDays: updatedDays,
      goalUpdated: goalUpdated,
      sessionUpdated: sessionUpdated
    };
  }

  function syncSummaryText(result) {
    var parts = [];
    if (result.addedQuestions) parts.push('新增 ' + result.addedQuestions + ' 道作答记录');
    if (result.updatedQuestions) parts.push('更新 ' + result.updatedQuestions + ' 道作答记录');
    if (result.addedWrong || result.updatedWrong) parts.push('错题 ' + (result.addedWrong + result.updatedWrong) + ' 条');
    if (result.updatedDays) parts.push('每日统计 ' + result.updatedDays + ' 天');
    if (result.goalUpdated) parts.push('每日目标已更新');
    if (!parts.length) return '两台设备的记录一致，无需更新';
    return '同步完成：' + parts.join('，');
  }

  function copyText(text, textarea) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () {
        return fallbackCopy(text, textarea);
      });
    }
    return Promise.resolve(fallbackCopy(text, textarea));
  }

  function fallbackCopy(text, textarea) {
    try {
      if (textarea) {
        textarea.focus();
        textarea.select();
        return document.execCommand('copy');
      }
      var tmp = document.createElement('textarea');
      tmp.value = text;
      tmp.style.position = 'fixed';
      tmp.style.opacity = '0';
      document.body.appendChild(tmp);
      tmp.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(tmp);
      return ok;
    } catch (err) {
      return false;
    }
  }

  async function generateSyncCode() {
    var panel = document.getElementById('syncPanel');
    var area = document.getElementById('syncCodeArea');
    var title = document.getElementById('syncPanelTitle');
    var tip = document.getElementById('syncPanelTip');
    if (!panel || !area) return;
    panel.hidden = false;
    title.textContent = '同步码（在另一台设备导入）';
    tip.textContent = '正在生成同步码…';
    area.value = '';
    area.readOnly = true;
    try {
      var code = await encodeSyncCode(buildBackupPayload());
      area.value = code;
      area.readOnly = false;
      var copied = await copyText(code, area);
      tip.textContent = '已生成 ' + code.length + ' 个字符的同步码。把整段同步码发送到另一台设备（注意不要截断）；在那台设备打开网站 → 统计 → 粘贴同步码导入 → 粘贴后点“合并同步码数据”。如聊天软件复制不完整，建议改用“导出备份文件”。同步码包含学习记录，请勿发到公开群聊。';
      showToast(copied ? '同步码已生成并复制到剪贴板' : '同步码已生成，请点击“复制同步码”');
      if (panel.scrollIntoView) panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (err) {
      area.value = '';
      area.readOnly = false;
      tip.textContent = '生成失败：' + (err && err.message ? err.message : '当前浏览器不支持同步码');
      showToast('同步码生成失败，请改用“导出备份文件”');
    }
  }

  function openImportSyncPanel() {
    var panel = document.getElementById('syncPanel');
    var area = document.getElementById('syncCodeArea');
    var title = document.getElementById('syncPanelTitle');
    var tip = document.getElementById('syncPanelTip');
    if (!panel || !area) return;
    panel.hidden = false;
    title.textContent = '导入同步码（合并到本机）';
    area.value = '';
    area.readOnly = false;
    area.placeholder = '把另一台设备生成的完整同步码粘贴到这里（以 AIREV1: 开头，以 = 结尾）';
    tip.textContent = '导入只会合并记录，不会清空当前设备已有进度。请确保整段同步码完整（不要只复制一部分）；也可以点击“读取剪贴板同步码”自动填入。';
    area.focus();
    if (panel.scrollIntoView) panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function applySyncCode() {
    var area = document.getElementById('syncCodeArea');
    var tip = document.getElementById('syncPanelTip');
    if (!area) return;
    var code = area.value.trim();
    if (!code) {
      showToast('请先粘贴同步码');
      area.focus();
      return;
    }
    try {
      var payload = await decodeSyncCode(code);
      var result = mergeImportedData(payload);
      showToast(syncSummaryText(result));
    } catch (err) {
      if (tip) tip.textContent = '导入失败：' + (err && err.message ? err.message : '同步码格式不正确');
      showToast('同步码无效或已损坏，请重新生成');
    }
  }

  async function pasteClipboardSyncCode() {
    var area = document.getElementById('syncCodeArea');
    var tip = document.getElementById('syncPanelTip');
    if (!area) return;
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      showToast('当前浏览器不支持读取剪贴板，请在文本框里长按粘贴');
      area.focus();
      return;
    }
    try {
      var text = await navigator.clipboard.readText();
      if (!text || !text.trim()) {
        showToast('剪贴板为空，请先复制同步码');
        return;
      }
      area.value = text.trim();
      if (tip) {
        tip.textContent = '已从剪贴板读取 ' + area.value.length + ' 个字符，请点击“合并同步码数据”。';
      }
      showToast('已读取剪贴板内容');
    } catch (err) {
      showToast('无法读取剪贴板，请在文本框里长按粘贴');
      area.focus();
    }
  }

  function copySyncCodeText() {
    var area = document.getElementById('syncCodeArea');
    if (!area || !area.value.trim()) {
      showToast('还没有可复制的同步码');
      return;
    }
    copyText(area.value.trim(), area).then(function (ok) {
      showToast(ok ? '同步码已复制' : '复制失败，请长按选中文本复制');
    });
  }

  function importBackupFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var payload = JSON.parse(String(reader.result || ''));
        var result = mergeImportedData(payload);
        showToast(syncSummaryText(result));
      } catch (err) {
        showToast('备份文件无效或格式不正确');
      }
    };
    reader.onerror = function () { showToast('读取备份文件失败'); };
    reader.readAsText(file, 'utf-8');
  }

  function resetAllData() {
    var ok = window.confirm('确定要清空全部作答记录、错题掌握状态、每日统计和上次练习吗？题库文件不会受影响，此操作不可撤销。');
    if (!ok) return;

    removeStore(STORAGE.progress);
    removeStore(STORAGE.wrong);
    removeStore(STORAGE.daily);
    removeStore(STORAGE.session);

    state.progress = {};
    state.wrongState = {};
    state.daily = {};
    state.session = null;
    state.practice.filters = { chapter: 'all', type: 'all', onlyWrong: false };
    state.practice.orderMode = 'default';
    state.practice.pendingFocusId = null;
    state.wrongView = {
      chapter: 'all',
      type: 'all',
      status: 'unmastered',
      search: '',
      limit: WRONG_PAGE_SIZE
    };

    dom.wrongSearch.value = '';
    buildDeck({ firstUnanswered: false });
    syncFilterControls();
    syncWrongControls();
    updateTopbar();
    renderStats();
    showToast('学习记录已清空');
  }

  /* =======================================================
     视图切换与事件绑定
     ======================================================= */

  function showView(view) {
    state.view = view;
    Array.prototype.forEach.call(document.querySelectorAll('.view'), function (el) {
      el.classList.toggle('is-active', el.id === 'view-' + view);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.nav-btn, .bottom-nav-btn'), function (btn) {
      var active = btn.getAttribute('data-view') === view;
      btn.classList.toggle('is-active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    if (view === 'home') renderHome();
    else if (view === 'practice') renderPractice();
    else if (view === 'wrong') renderWrong();
    else if (view === 'stats') renderStats();

    updateTopbar();
    window.scrollTo(0, 0);
  }

  function updateTopbar() {
    if (!dom.topbarToday || !DATA) return;
    var s = getStats();
    dom.topbarToday.textContent = '今日 ' + s.todayAnswered + '/' + state.settings.dailyGoal + ' 题';
    dom.topbarToday.classList.toggle('is-done', s.todayAnswered >= state.settings.dailyGoal);
  }

  function handleAction(action, el) {
    switch (action) {
      case 'start-practice':
        enterPractice({ chapter: 'all', type: 'all', onlyWrong: false, orderMode: 'default', firstUnanswered: true });
        break;
      case 'continue-practice':
        if (hasLastSession()) {
          var sess = state.session;
          enterPractice({
            chapter: sess.filters.chapter,
            type: sess.filters.type,
            onlyWrong: sess.filters.onlyWrong,
            orderMode: sess.orderMode,
            focusId: sess.currentId
          });
        } else {
          enterPractice({ chapter: 'all', type: 'all', onlyWrong: false, orderMode: 'default', firstUnanswered: true });
        }
        break;
      case 'open-chapter':
        enterPractice({
          chapter: Number(el.getAttribute('data-chapter')),
          type: 'all',
          onlyWrong: false,
          orderMode: 'default',
          firstUnanswered: true
        });
        break;
      case 'practice-all':
        enterPractice({ chapter: 'all', type: 'all', onlyWrong: false, orderMode: 'default', firstUnanswered: true });
        break;
      case 'toggle-shuffle':
        toggleShuffle();
        break;
      case 'reset-practice-filters':
        resetPracticeFilters();
        break;
      case 'select-option':
        selectOption(el.getAttribute('data-key'));
        break;
      case 'submit-answer':
        submitAnswer();
        break;
      case 'self-evaluate':
        selfEvaluate(el.getAttribute('data-result') === 'correct');
        break;
      case 'prev-question':
        moveQuestion(-1);
        break;
      case 'next-question':
        moveQuestion(1);
        break;
      case 'toggle-mastered':
        toggleMastered(el.getAttribute('data-id'));
        break;
      case 'practice-one':
        practiceOne(el.getAttribute('data-id'));
        break;
      case 'start-wrong-practice':
        startWrongPractice();
        break;
      case 'wrong-more':
        state.wrongView.limit += WRONG_PAGE_SIZE;
        renderWrong();
        break;
      case 'wrong-reset-filters':
        resetWrongFilters();
        break;
      case 'show-all-wrong':
        state.wrongView.status = 'all';
        state.wrongView.limit = WRONG_PAGE_SIZE;
        syncWrongControls();
        renderWrong();
        break;
      case 'save-goal':
        saveDailyGoal();
        break;
      case 'export-data':
        exportData();
        break;
      case 'generate-sync-code':
        generateSyncCode();
        break;
      case 'open-import-code':
        openImportSyncPanel();
        break;
      case 'close-sync-panel':
        var panel = document.getElementById('syncPanel');
        if (panel) panel.hidden = true;
        break;
      case 'paste-clipboard-code':
        pasteClipboardSyncCode();
        break;
      case 'copy-sync-code':
        copySyncCodeText();
        break;
      case 'apply-sync-code':
        applySyncCode();
        break;
      case 'pick-import-file':
        var fileInput = document.getElementById('importFileInput');
        if (fileInput) fileInput.click();
        break;
      case 'reset-data':
        resetAllData();
        break;
      default:
        break;
    }
  }

  function bindEvents() {
    document.addEventListener('click', function (event) {
      var target = event.target;
      if (!(target instanceof Element)) return;

      var viewEl = target.closest('[data-view]');
      if (viewEl) {
        var view = viewEl.getAttribute('data-view');
        if (view === 'practice') {
          if (!state.practice.deck.length && !hasLastSession()) {
            buildDeck({ firstUnanswered: false });
          }
          showView('practice');
        } else {
          showView(view);
        }
        return;
      }

      var actionEl = target.closest('[data-action]');
      if (!actionEl) return;
      handleAction(actionEl.getAttribute('data-action'), actionEl);
    });

    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      var target = event.target;
      if (!(target instanceof Element)) return;

      if (target.matches('.chapter-card[role="button"]')) {
        event.preventDefault();
        target.click();
        return;
      }

      if (event.key === 'Enter' && target.matches('[data-role="fill-input"]')) {
        event.preventDefault();
        submitAnswer();
      }
    });

    document.addEventListener('change', function (event) {
      var target = event.target;
      if (target instanceof Element && target.id === 'importFileInput') {
        var file = target.files && target.files[0];
        importBackupFile(file);
        target.value = '';
      }
    });

    document.addEventListener('input', function (event) {
      var target = event.target;
      if (!(target instanceof Element)) return;

      if (target === dom.wrongSearch) {
        state.wrongView.search = target.value;
        state.wrongView.limit = WRONG_PAGE_SIZE;
        renderWrong();
        return;
      }

      if (target.matches('[data-role="fill-input"]')) {
        var q = getCurrentQuestion();
        if (!q) return;
        var ui = getUI(q.id);
        if (ui.submitted) return;
        ui.response = target.value;
        var btn = document.getElementById('submitAnswerBtn');
        if (btn) btn.disabled = !target.value.trim();
        return;
      }

      if (target.matches('[data-role="short-input"]')) {
        var sq = getCurrentQuestion();
        if (!sq) return;
        var sui = getUI(sq.id);
        if (sui.submitted) return;
        sui.response = target.value;
      }
    });

    dom.filterChapter.addEventListener('change', onPracticeFilterChange);
    dom.filterType.addEventListener('change', onPracticeFilterChange);
    dom.filterWrong.addEventListener('change', onPracticeFilterChange);

    dom.wrongChapter.addEventListener('change', function () {
      state.wrongView.chapter = dom.wrongChapter.value === 'all' ? 'all' : Number(dom.wrongChapter.value);
      state.wrongView.limit = WRONG_PAGE_SIZE;
      renderWrong();
    });
    dom.wrongType.addEventListener('change', function () {
      state.wrongView.type = dom.wrongType.value;
      state.wrongView.limit = WRONG_PAGE_SIZE;
      renderWrong();
    });
    dom.wrongStatus.addEventListener('change', function () {
      state.wrongView.status = dom.wrongStatus.value;
      state.wrongView.limit = WRONG_PAGE_SIZE;
      renderWrong();
    });
  }

  function cacheDom() {
    dom = {
      homeView: document.getElementById('view-home'),
      practiceBody: document.getElementById('practiceBody'),
      practiceProgressBar: document.getElementById('practiceProgressBar'),
      practiceProgressText: document.getElementById('practiceProgressText'),
      deckInfo: document.getElementById('deckInfo'),
      shuffleBtn: document.getElementById('shuffleBtn'),
      filterChapter: document.getElementById('filterChapter'),
      filterType: document.getElementById('filterType'),
      filterWrong: document.getElementById('filterWrong'),
      wrongSummary: document.getElementById('wrongSummary'),
      wrongList: document.getElementById('wrongList'),
      wrongChapter: document.getElementById('wrongChapter'),
      wrongType: document.getElementById('wrongType'),
      wrongStatus: document.getElementById('wrongStatus'),
      wrongSearch: document.getElementById('wrongSearch'),
      statsContent: document.getElementById('statsContent'),
      topbarToday: document.getElementById('topbarToday'),
      toast: document.getElementById('toast'),
      dataError: document.getElementById('dataError')
    };
  }

  function showDataError() {
    if (dom.dataError) dom.dataError.hidden = false;
    Array.prototype.forEach.call(document.querySelectorAll('.view'), function (el) {
      el.classList.remove('is-active');
    });
  }

  function init() {
    cacheDom();

    if (!window.QUIZ_DATA || !Array.isArray(window.QUIZ_DATA.chapters)) {
      showDataError();
      return;
    }

    DATA = window.QUIZ_DATA;
    allQuestions = [];
    questionById = new Map();
    chapterById = new Map();
    questionsByChapter = new Map();
    chapterOrder = [];

    var rawChapters = DATA.chapters;
    var flatQuestions = Array.isArray(DATA.questions) ? DATA.questions.slice() : [];

    // 兼容旧版 chapters[].questions 嵌套结构
    if (!flatQuestions.length) {
      rawChapters.forEach(function (chapter) {
        if (Array.isArray(chapter.questions)) {
          flatQuestions = flatQuestions.concat(chapter.questions);
        }
      });
    }

    rawChapters.forEach(function (chapter) {
      var chapterId = Number(chapter.id);
      chapterById.set(chapterId, chapter);
      chapterOrder.push(chapterId);
      questionsByChapter.set(chapterId, []);
    });

    flatQuestions.forEach(function (q) {
      if (!q || q.id === undefined) return;
      allQuestions.push(q);
      questionById.set(q.id, q);
      var cid = Number(q.chapter);
      if (!questionsByChapter.has(cid)) questionsByChapter.set(cid, []);
      questionsByChapter.get(cid).push(q);
    });

    if (!rawChapters.length || !allQuestions.length) {
      showDataError();
      return;
    }

    initialWrongCount = allQuestions.filter(function (q) {
      return q.isWrong === true;
    }).length;

    initState();
    populateSelects();

    if (state.practice.pendingFocusId) {
      buildDeck({ focusId: state.practice.pendingFocusId });
      state.practice.pendingFocusId = null;
      var restoredQ = getCurrentQuestion();
      if (state.session) {
        state.session.currentId = restoredQ ? restoredQ.id : null;
        if (restoredQ) {
          writeStore(STORAGE.session, state.session);
        } else {
          state.session = null;
          removeStore(STORAGE.session);
        }
      }
    } else {
      buildDeck({ firstUnanswered: false });
    }

    syncFilterControls();
    syncWrongControls();
    bindEvents();
    updateTopbar();

    var brandSmall = document.querySelector('.brand-text small');
    if (brandSmall) {
      brandSmall.textContent = DATA.chapters.length + '章 · ' + allQuestions.length + '题';
    }

    showView('home');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();