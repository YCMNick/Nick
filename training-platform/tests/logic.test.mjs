import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const TP = require('../src/logic.js');
const C = JSON.parse(readFileSync(new URL('../content/course.json', import.meta.url), 'utf8'));
const S = C.settings;

// Notion 資料庫實際欄位（與 Notion 上建立的 schema 一致）
const ATTEMPT_SCHEMA = { '紀錄': 'title', '姓名': 'rich_text', 'Email': 'email', '區域': 'select', '考試類型': 'select', '關卡': 'rich_text', '分數': 'number', '及格': 'checkbox', '第幾次': 'number', '作答秒數': 'number', '切換分頁次數': 'number', '逾時': 'checkbox', '錯題': 'rich_text', '身分已驗證': 'checkbox', '提交時間': 'date' };
const LEARNER_SCHEMA = { '姓名': 'title', 'Email': 'email', '區域': 'select', '狀態': 'select', '已過關卡': 'number', '總關卡': 'number', '完成率': 'number', '關卡測驗總次數': 'number', '模擬考最高分': 'number', '期末考分數': 'number', '身分已驗證': 'checkbox', '最後活動': 'date', '模擬考次數': 'number', '期末考次數': 'number' };
const SELECT_OPTIONS = { '區域': ['台灣', '美國', '其他'], '考試類型': ['關卡測驗', '模擬考', '期末考'], '狀態': ['學習中', '可考模擬考', '可考期末考', '合格', '不合格'] };

const correctAnswers = items => {
  const idx = TP.questionIndex(C), a = {};
  items.forEach(it => { a[it.id] = idx[it.id].answer.map(o => it.order.indexOf(o)); });
  return a;
};

test('題庫完整性', () => {
  const idx = TP.questionIndex(C), ids = Object.keys(idx);
  const all = C.levels.flatMap(l => l.questions).concat(C.finalOnly);
  assert.equal(ids.length, all.length, '題目 id 不可重複');
  for (const q of all) {
    assert.ok(q.options.length >= 2, q.id);
    assert.ok(q.answer.length >= 1, q.id + ' 沒有答案');
    q.answer.forEach(a => assert.ok(a >= 0 && a < q.options.length, q.id + ' 答案超出選項'));
    if (q.multi) assert.ok(q.answer.length >= 2, q.id + ' 複選題至少 2 個答案');
    else assert.equal(q.answer.length, 1, q.id + ' 單選題只能 1 個答案');
    assert.equal(new Set(q.options).size, q.options.length, q.id + ' 選項重複');
  }
  for (const l of C.levels) assert.ok(l.questions.length >= S.levelQuizSize, l.id + ' 題數不足');
  assert.ok(C.finalOnly.length >= S.final.finalOnlyCount);
  const pool = C.levels.flatMap(l => l.questions).length;
  assert.ok(pool >= S.mock.size && pool >= S.final.size - S.final.finalOnlyCount);
  for (const l of C.levels) for (const cp of (l.media.checkpoints || [])) assert.ok(cp.answer >= 0 && cp.answer < cp.options.length);
});

test('抽題：題數正確、不重複、選項是完整排列', () => {
  for (let seed = 1; seed < 200; seed++) {
    const rng = TP.makeRng(seed);
    const lv = TP.pickQuestions(C, 'level', 'L2', rng);
    assert.equal(lv.length, S.levelQuizSize);
    assert.ok(lv.every(x => x.id.startsWith('L2-')));
    const mock = TP.pickQuestions(C, 'mock', '', rng);
    assert.equal(mock.length, S.mock.size);
    assert.ok(mock.every(x => !x.id.startsWith('F-')), '模擬考不出期末專屬題');
    const fin = TP.pickQuestions(C, 'final', '', rng);
    assert.equal(fin.length, S.final.size);
    assert.equal(fin.filter(x => x.id.startsWith('F-')).length, S.final.finalOnlyCount);
    for (const set of [lv, mock, fin]) {
      assert.equal(new Set(set.map(x => x.id)).size, set.length);
      for (const it of set) assert.deepEqual([...it.order].sort(), [...it.order.keys()]);
    }
  }
});

test('前端拿到的題目不含答案與解說', () => {
  const items = TP.pickQuestions(C, 'final', '', TP.makeRng(7));
  const pub = TP.publicQuestions(C, items);
  const s = JSON.stringify(pub);
  assert.ok(!s.includes('"answer"') && !s.includes('"explain"'));
  const stripped = TP.stripCourse(C);
  assert.ok(!('finalOnly' in stripped));
  assert.ok(stripped.levels.every(l => !('questions' in l) && l.questionCount >= S.levelQuizSize));
  assert.ok(!JSON.stringify(stripped).includes('"explain":"先了解需求'), '題庫解說不應外流');
});

test('批改：選項打亂後仍正確對應', () => {
  for (let seed = 1; seed < 100; seed++) {
    const items = TP.pickQuestions(C, 'mock', '', TP.makeRng(seed));
    const ok = TP.grade(C, items, correctAnswers(items));
    assert.equal(ok.score, 100); assert.equal(ok.wrongIds.length, 0);
    const none = TP.grade(C, items, {});
    assert.equal(none.score, 0); assert.equal(none.wrongIds.length, items.length);
  }
});

test('批改：複選題少選、多選都算錯；重複或超範圍索引不影響', () => {
  const lv = C.levels[0];
  const items = [{ id: 'L1-5', order: [0, 1, 2, 3] }, { id: 'L1-1', order: [3, 2, 1, 0] }];
  assert.equal(TP.grade(C, items, { 'L1-5': [0, 1] }).correctCount, 0);
  assert.equal(TP.grade(C, items, { 'L1-5': [0, 1, 2, 3] }).correctCount, 0);
  assert.equal(TP.grade(C, items, { 'L1-5': [2, 1, 0, 0, 9] }).correctCount, 1);
  // L1-1 正解原始索引 1 → 在 order [3,2,1,0] 中顯示位置 2
  assert.equal(TP.grade(C, items, { 'L1-1': [2] }).correctCount, 1);
  assert.equal(TP.grade(C, items, { 'L1-1': [1] }).correctCount, 0);
  assert.ok(lv);
});

test('分數四捨五入與及格線', () => {
  const items = TP.pickQuestions(C, 'level', 'L1', TP.makeRng(3));
  const ans = correctAnswers(items); delete ans[items[0].id];
  const g = TP.grade(C, items, ans);
  assert.equal(g.score, 80); // 4/5
  assert.equal(TP.passMark(C, 'level'), 100);
  assert.ok(g.score < TP.passMark(C, 'level'), '80 分不及格（標準 100 分）');
  assert.equal(TP.grade(C, items, correctAnswers(items)).score, 100);
  assert.equal(TP.passMark(C, 'mock'), 100); assert.equal(TP.passMark(C, 'final'), 100);
});

test('解鎖流程：教材 → 關卡 → 模擬考 → 期末考 → 合格', () => {
  const st = { media: {}, attempts: [] };
  let s = TP.computeStatus(C, st);
  assert.equal(s.overall, '學習中');
  assert.equal(TP.canStart(C, s, 'level', 'L1').ok, false, '未看教材不能考');
  assert.equal(TP.canStart(C, s, 'level', 'L2').reason, '請先通過前一關');
  st.media.L1 = true; s = TP.computeStatus(C, st);
  assert.ok(TP.canStart(C, s, 'level', 'L1').ok);
  st.attempts.push({ kind: 'level', levelId: 'L1', score: 60, passed: false });
  s = TP.computeStatus(C, st);
  assert.equal(s.levels[1].unlocked, false, '不及格不解鎖下一關');
  st.attempts.push({ kind: 'level', levelId: 'L1', score: 100, passed: true });
  s = TP.computeStatus(C, st);
  assert.ok(s.levels[1].unlocked); assert.equal(s.levels[0].best, 100); assert.equal(s.levels[0].attempts, 2);
  for (const id of ['L2', 'L3', 'L4']) { st.media[id] = true; st.attempts.push({ kind: 'level', levelId: id, score: 100, passed: true }); }
  s = TP.computeStatus(C, st);
  assert.equal(s.overall, '可考模擬考'); assert.equal(s.completion, 1); assert.equal(s.levelAttempts, 5);
  assert.equal(TP.canStart(C, s, 'final').ok, false);
  st.attempts.push({ kind: 'mock', levelId: '', score: 90, passed: false });
  s = TP.computeStatus(C, st); assert.equal(s.finalUnlocked, false, '模擬考 90 分不能考期末');
  st.attempts.push({ kind: 'mock', levelId: '', score: 100, passed: true });
  s = TP.computeStatus(C, st); assert.equal(s.overall, '可考期末考'); assert.ok(TP.canStart(C, s, 'final').ok);
  st.attempts.push({ kind: 'final', levelId: '', score: 100, passed: true });
  s = TP.computeStatus(C, st); assert.equal(s.overall, '合格'); assert.equal(s.finalScore, 100);
  assert.equal(TP.canStart(C, s, 'final').ok, false, '合格後不能再考');
});

function readyForFinal() {
  const st = { media: {}, attempts: [] };
  C.levels.forEach(l => { st.media[l.id] = true; st.attempts.push({ kind: 'level', levelId: l.id, score: 100, passed: true }); });
  st.attempts.push({ kind: 'mock', levelId: '', score: 100, passed: true });
  return st;
}

test('期末考考到 100 分為止：沒過要先重練模擬考達 100 分才能重考', () => {
  const st = readyForFinal();
  st.attempts.push({ kind: 'final', levelId: '', score: 92, passed: false });
  let s = TP.computeStatus(C, st);
  assert.equal(s.finalUnlimited, true); assert.equal(s.finalRemaining, null);
  assert.equal(s.overall, '可考模擬考'); assert.equal(s.finalNeedsMock, true);
  assert.match(TP.canStart(C, s, 'final').reason, /再考一次模擬考/);
  st.attempts.push({ kind: 'mock', levelId: '', score: 90, passed: false });
  s = TP.computeStatus(C, st); assert.equal(s.finalNeedsMock, true, '重練模擬考沒到 100 仍不能重考');
  st.attempts.push({ kind: 'mock', levelId: '', score: 100, passed: true });
  s = TP.computeStatus(C, st); assert.equal(s.overall, '可考期末考'); assert.ok(TP.canStart(C, s, 'final').ok);
  for (let i = 0; i < 5; i++) { st.attempts.push({ kind: 'final', levelId: '', score: 50, passed: false }, { kind: 'mock', levelId: '', score: 100, passed: true }); }
  s = TP.computeStatus(C, st); assert.ok(TP.canStart(C, s, 'final').ok, '不限次數'); assert.notEqual(s.overall, '不合格');
  st.attempts.push({ kind: 'final', levelId: '', score: 100, passed: true });
  s = TP.computeStatus(C, st); assert.equal(s.overall, '合格'); assert.equal(s.finalAttempts, 7);
});

test('設定限考次數時：用完 → 不合格；主管加考後可再考', () => {
  const C2 = JSON.parse(JSON.stringify(C)); C2.settings.final.maxAttempts = 1; C2.settings.final.retakeRequiresMock = false;
  const st = readyForFinal();
  st.attempts.push({ kind: 'final', levelId: '', score: 50, passed: false });
  let s = TP.computeStatus(C2, st);
  assert.equal(s.overall, '不合格'); assert.equal(TP.canStart(C2, s, 'final').ok, false);
  st.extraFinal = 1; s = TP.computeStatus(C2, st);
  assert.equal(s.overall, '可考期末考'); assert.ok(TP.canStart(C2, s, 'final').ok);
});

test('交卷回顧：期末考不給內容、關卡測驗不給正解', () => {
  const items = TP.pickQuestions(C, 'level', 'L3', TP.makeRng(9));
  const g = TP.grade(C, items, {});
  assert.deepEqual(TP.reviewFor('final', g.review), []);
  const lv = TP.reviewFor('level', g.review);
  assert.ok(lv.every(r => !('answer' in r)) && lv.every(r => r.explain));
  assert.ok(TP.reviewFor('mock', g.review).every(r => Array.isArray(r.answer)));
});

function checkProps(props, schema) {
  for (const [k, v] of Object.entries(props)) {
    assert.ok(schema[k], `Notion 沒有欄位「${k}」`);
    assert.ok(schema[k] in v, `欄位「${k}」型別應為 ${schema[k]}`);
    if (SELECT_OPTIONS[k]) assert.ok(SELECT_OPTIONS[k].includes(v.select.name), `「${k}」選項 ${v.select.name} 不存在`);
  }
  const titles = Object.entries(schema).filter(([, t]) => t === 'title').map(([k]) => k);
  titles.forEach(t => assert.ok(props[t], '缺少標題欄 ' + t));
}

test('Notion 欄位名稱與型別對得上資料庫', () => {
  const rec = { name: '王小明', email: 'ming@example.com', region: '台灣', verified: true, kind: 'level', levelId: 'L2', score: 80, passed: true, attemptNo: 2, seconds: 95, tabSwitches: 1, overtime: false, wrongIds: ['L2-3'], submittedAt: '2026-12-02T03:00:00.000Z' };
  const page = TP.notionAttemptPage(C, 'DB', rec);
  assert.equal(page.parent.database_id, 'DB');
  checkProps(page.properties, ATTEMPT_SCHEMA);
  assert.match(page.properties['紀錄'].title[0].text.content, /王小明｜L2 需求探詢/);
  for (const kind of ['mock', 'final']) checkProps(TP.notionAttemptPage(C, 'DB', Object.assign({}, rec, { kind, levelId: '' })).properties, ATTEMPT_SCHEMA);
  const anon = TP.notionAttemptPage(C, 'DB', Object.assign({}, rec, { email: '', region: '' })).properties;
  assert.ok(!('Email' in anon) && !('區域' in anon), '空 Email 不送（Notion 會拒絕空字串 email）');
  const status = TP.computeStatus(C, { media: {}, attempts: [] });
  checkProps(TP.notionLearnerProps({ name: '王小明', email: 'ming@example.com', region: '美國', verified: false }, status, rec.submittedAt), LEARNER_SCHEMA);
  for (const o of SELECT_OPTIONS['狀態']) assert.ok(o);
});
