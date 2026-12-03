/* 共用邏輯：瀏覽器（示範模式）與 Google Apps Script（正式模式）都用這一份。
 * 請勿使用 ES module、optional chaining (?.)、nullish (??)，以相容 Apps Script。 */
var TP = (function () {
  var KIND_LABEL = { level: '關卡測驗', mock: '模擬考', final: '期末考' };

  function makeRng(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(arr, rng) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function range(n) { var r = []; for (var i = 0; i < n; i++) r.push(i); return r; }

  function questionIndex(course) {
    var map = {};
    course.levels.forEach(function (lv) {
      (lv.questions || []).forEach(function (q) { map[q.id] = Object.assign({ levelId: lv.id }, q); });
    });
    (course.finalOnly || []).forEach(function (q) { map[q.id] = Object.assign({ levelId: 'FINAL' }, q); });
    return map;
  }

  function levelById(course, id) {
    for (var i = 0; i < course.levels.length; i++) if (course.levels[i].id === id) return course.levels[i];
    return null;
  }

  function levelPool(course) {
    var ids = [];
    course.levels.forEach(function (lv) { (lv.questions || []).forEach(function (q) { ids.push(q.id); }); });
    return ids;
  }

  /* 抽題：回傳 [{id, order}]，order 是選項的顯示順序（原始索引） */
  function pickQuestions(course, kind, levelId, rng) {
    var s = course.settings, ids;
    if (kind === 'level') {
      var lv = levelById(course, levelId);
      if (!lv) throw new Error('找不到關卡 ' + levelId);
      ids = shuffle(lv.questions.map(function (q) { return q.id; }), rng).slice(0, s.levelQuizSize);
    } else if (kind === 'mock') {
      ids = shuffle(levelPool(course), rng).slice(0, s.mock.size);
    } else if (kind === 'final') {
      var fo = shuffle((course.finalOnly || []).map(function (q) { return q.id; }), rng).slice(0, s.final.finalOnlyCount);
      var rest = shuffle(levelPool(course), rng).slice(0, Math.max(0, s.final.size - fo.length));
      ids = shuffle(fo.concat(rest), rng);
    } else {
      throw new Error('未知的考試類型 ' + kind);
    }
    var idx = questionIndex(course);
    return ids.map(function (id) { return { id: id, order: shuffle(range(idx[id].options.length), rng) }; });
  }

  /* 給學員看的題目（不含答案） */
  function publicQuestions(course, items) {
    var idx = questionIndex(course);
    return items.map(function (it) {
      var q = idx[it.id];
      return { id: q.id, q: q.q, multi: !!q.multi, options: it.order.map(function (i) { return q.options[i]; }) };
    });
  }

  function sameSet(a, b) {
    if (a.length !== b.length) return false;
    var s = {}; a.forEach(function (x) { s[x] = true; });
    for (var i = 0; i < b.length; i++) if (!s[b[i]]) return false;
    return true;
  }

  /* 批改：answers = { 題目id: [顯示索引...] } */
  function grade(course, items, answers) {
    var idx = questionIndex(course), correctCount = 0;
    var review = items.map(function (it) {
      var q = idx[it.id];
      var picked = (answers && answers[it.id]) || [];
      var uniq = [];
      picked.forEach(function (d) { d = Number(d); if (d >= 0 && d < it.order.length && uniq.indexOf(d) < 0) uniq.push(d); });
      var chosenOrig = uniq.map(function (d) { return it.order[d]; });
      var ok = sameSet(chosenOrig, q.answer);
      if (ok) correctCount++;
      return {
        id: q.id, correct: ok, chosen: uniq,
        answer: q.answer.map(function (a) { return it.order.indexOf(a); }),
        explain: q.explain || ''
      };
    });
    var total = items.length;
    return {
      total: total, correctCount: correctCount,
      score: total ? Math.round(correctCount / total * 100) : 0,
      wrongIds: review.filter(function (r) { return !r.correct; }).map(function (r) { return r.id; }),
      review: review
    };
  }

  /* 交卷後能看到多少：期末考只給分數；關卡測驗看對錯與錯題解說（不給正解，重考才有意義）；模擬考全公開 */
  function reviewFor(kind, review) {
    if (kind === 'final') return [];
    if (kind === 'level') return review.map(function (r) { return { id: r.id, correct: r.correct, chosen: r.chosen, explain: r.correct ? '' : r.explain }; });
    return review;
  }

  function passMark(course, kind) {
    var s = course.settings;
    if (kind === 'level') return s.levelPass;
    if (kind === 'mock') return s.mock.unlockFinalScore;
    return s.final.pass;
  }

  /* 學習狀態：state = { media: {L1:true}, attempts: [{kind, levelId, score, passed}] } */
  function computeStatus(course, state) {
    var s = course.settings, atts = (state && state.attempts) || [], media = (state && state.media) || {};
    var prevPassed = true, passedLevels = 0, levelAttempts = 0;
    var levels = course.levels.map(function (lv) {
      var mine = atts.filter(function (a) { return a.kind === 'level' && a.levelId === lv.id; });
      var best = mine.reduce(function (m, a) { return Math.max(m, a.score); }, -1);
      var passed = mine.some(function (a) { return a.passed; });
      var unlocked = prevPassed;
      var mediaDone = !!media[lv.id];
      levelAttempts += mine.length;
      if (passed) passedLevels++;
      var row = { id: lv.id, title: lv.title, unlocked: unlocked, mediaDone: mediaDone, quizUnlocked: unlocked && mediaDone, passed: passed, best: best < 0 ? null : best, attempts: mine.length };
      prevPassed = prevPassed && passed;
      return row;
    });
    var allPassed = passedLevels === course.levels.length;
    var mocks = atts.filter(function (a) { return a.kind === 'mock'; });
    var mockBest = mocks.reduce(function (m, a) { return Math.max(m, a.score); }, -1);
    var finals = atts.filter(function (a) { return a.kind === 'final'; });
    var finalPassed = finals.some(function (a) { return a.passed; });
    var finalScore = finals.length ? finals.reduce(function (m, a) { return Math.max(m, a.score); }, 0) : null;
    var mockUnlocked = allPassed;
    var mockGate = s.mock.unlockFinalScore;
    var finalUnlocked = mockUnlocked && mockBest >= mockGate;
    // maxAttempts <= 0：不限次數（考到及格為止）
    var unlimited = !(s.final.maxAttempts > 0);
    var finalRemaining = unlimited ? null : Math.max(0, s.final.maxAttempts + ((state && state.extraFinal) || 0) - finals.length);
    // 期末考沒過：要先再考一次模擬考並達標，才能重考期末考（避免反覆猜答案）
    var finalNeedsMock = false;
    if (s.final.retakeRequiresMock && !finalPassed) {
      var lastFail = -1;
      atts.forEach(function (a, i) { if (a.kind === 'final' && !a.passed) lastFail = i; });
      if (lastFail >= 0) finalNeedsMock = !atts.slice(lastFail + 1).some(function (a) { return a.kind === 'mock' && a.score >= mockGate; });
    }
    var exhausted = !unlimited && finalRemaining === 0;
    var canFinal = finalUnlocked && !finalNeedsMock && !exhausted && !finalPassed;
    var overall;
    if (finalPassed) overall = '合格';
    else if (finals.length && exhausted) overall = '不合格';
    else if (canFinal) overall = '可考期末考';
    else if (mockUnlocked) overall = '可考模擬考';
    else overall = '學習中';
    return {
      levels: levels, passedLevels: passedLevels, totalLevels: course.levels.length,
      completion: course.levels.length ? passedLevels / course.levels.length : 0,
      levelAttempts: levelAttempts,
      mockUnlocked: mockUnlocked, mockAttempts: mocks.length, mockBest: mockBest < 0 ? null : mockBest,
      finalUnlocked: canFinal, finalNeedsMock: finalNeedsMock, finalUnlimited: unlimited,
      finalAttempts: finals.length, finalRemaining: finalRemaining, finalScore: finalScore, finalPassed: finalPassed,
      overall: overall
    };
  }

  function canStart(course, status, kind, levelId) {
    if (kind === 'level') {
      var row = status.levels.filter(function (l) { return l.id === levelId; })[0];
      if (!row) return { ok: false, reason: '找不到關卡' };
      if (!row.unlocked) return { ok: false, reason: '請先通過前一關' };
      if (!row.mediaDone) return { ok: false, reason: '請先看完本關教材' };
      return { ok: true };
    }
    if (kind === 'mock') return status.mockUnlocked ? { ok: true } : { ok: false, reason: '所有關卡及格後才能考模擬考' };
    if (kind === 'final') {
      if (status.finalPassed) return { ok: false, reason: '你已通過期末考' };
      if (!status.finalUnlimited && status.finalRemaining <= 0) return { ok: false, reason: '期末考次數已用完，請聯絡主管' };
      if (!status.mockUnlocked) return { ok: false, reason: '所有關卡及格後才能考試' };
      if (status.finalNeedsMock) return { ok: false, reason: '期末考未達 ' + course.settings.final.pass + ' 分：請再考一次模擬考並達 ' + course.settings.mock.unlockFinalScore + ' 分，即可重考' };
      if (!status.finalUnlocked) return { ok: false, reason: '模擬考達 ' + course.settings.mock.unlockFinalScore + ' 分才能考期末考' };
      return { ok: true };
    }
    return { ok: false, reason: '未知的考試類型' };
  }

  /* 給前端的課程（移除題庫與答案，只留題數；影片中途小問題保留，屬學習用途） */
  function stripCourse(course) {
    return {
      title: course.title, subtitle: course.subtitle, settings: course.settings,
      levels: course.levels.map(function (lv) {
        var o = {}; Object.keys(lv).forEach(function (k) { if (k !== 'questions') o[k] = lv[k]; });
        o.questionCount = (lv.questions || []).length;
        return o;
      })
    };
  }

  /* ---------- Notion 寫入格式 ---------- */
  function txt(s) { return [{ type: 'text', text: { content: String(s == null ? '' : s).slice(0, 1900) } }]; }
  function num(n) { return { number: (n === null || n === undefined || isNaN(n)) ? null : Number(n) }; }

  function attemptLabel(course, rec) {
    if (rec.kind === 'level') {
      var lv = levelById(course, rec.levelId);
      return rec.levelId + ' ' + (lv ? lv.title : '');
    }
    return KIND_LABEL[rec.kind];
  }

  function notionAttemptPage(course, dbId, rec) {
    var label = attemptLabel(course, rec);
    var props = {
      '紀錄': { title: txt(rec.name + '｜' + label + '｜' + rec.score + '分') },
      '姓名': { rich_text: txt(rec.name) },
      '考試類型': { select: { name: KIND_LABEL[rec.kind] } },
      '關卡': { rich_text: txt(label) },
      '分數': num(rec.score),
      '及格': { checkbox: !!rec.passed },
      '第幾次': num(rec.attemptNo),
      '作答秒數': num(rec.seconds),
      '切換分頁次數': num(rec.tabSwitches),
      '逾時': { checkbox: !!rec.overtime },
      '錯題': { rich_text: txt((rec.wrongIds || []).join(', ')) },
      '身分已驗證': { checkbox: !!rec.verified },
      '提交時間': { date: { start: rec.submittedAt } }
    };
    if (rec.email) props['Email'] = { email: rec.email };
    if (rec.region) props['區域'] = { select: { name: rec.region } };
    return { parent: { database_id: dbId }, properties: props };
  }

  function notionLearnerProps(learner, status, at) {
    var props = {
      '姓名': { title: txt(learner.name) },
      '狀態': { select: { name: status.overall } },
      '已過關卡': num(status.passedLevels),
      '總關卡': num(status.totalLevels),
      '完成率': num(Math.round(status.completion * 1000) / 1000),
      '關卡測驗總次數': num(status.levelAttempts),
      '模擬考次數': num(status.mockAttempts),
      '期末考次數': num(status.finalAttempts),
      '模擬考最高分': num(status.mockBest),
      '期末考分數': num(status.finalScore),
      '身分已驗證': { checkbox: !!learner.verified },
      '最後活動': { date: { start: at } }
    };
    if (learner.email) props['Email'] = { email: learner.email };
    if (learner.region) props['區域'] = { select: { name: learner.region } };
    return props;
  }

  return {
    KIND_LABEL: KIND_LABEL, makeRng: makeRng, shuffle: shuffle, questionIndex: questionIndex, levelById: levelById,
    pickQuestions: pickQuestions, publicQuestions: publicQuestions, grade: grade, reviewFor: reviewFor, passMark: passMark,
    computeStatus: computeStatus, canStart: canStart, stripCourse: stripCourse,
    attemptLabel: attemptLabel, notionAttemptPage: notionAttemptPage, notionLearnerProps: notionLearnerProps
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = TP;
