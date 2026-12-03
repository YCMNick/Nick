// 在 Node 裡用假的 Google 服務跑 Apps Script 後端，驗證伺服器邏輯與送給 Notion 的請求
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const dist = p => readFileSync(new URL('../dist/gas/' + p, import.meta.url), 'utf8');
const CODE = dist('Logic.gs') + '\n' + dist('Content.gs') + '\n' + dist('Code.gs');

function makeEnv({ email = 'ming@asiaycm.com', props = { NOTION_TOKEN: 'secret_x', NOTION_ATTEMPTS_DB: 'ATT', NOTION_LEARNERS_DB: 'LRN' } } = {}) {
  const sheets = {};
  const mkSheet = name => {
    const data = [];
    const sh = {
      name, data,
      getRange(r, c, nr = 1, nc = 1) {
        return {
          setValues(v) { for (let i = 0; i < nr; i++) { data[r - 1 + i] = data[r - 1 + i] || []; for (let j = 0; j < nc; j++) data[r - 1 + i][c - 1 + j] = v[i][j]; } return this; },
          setValue(v) { data[r - 1] = data[r - 1] || []; data[r - 1][c - 1] = v; return this; },
          setFontWeight() { return this; }
        };
      },
      getDataRange() { return { getValues: () => data.map(row => row.slice()) }; },
      appendRow(row) { data.push(row.slice()); },
      setFrozenRows() {}
    };
    return sh;
  };
  const ss = { getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = mkSheet(n)) };
  const env = { email, props, calls: [], failNotion: false, pageSeq: 0, queryResults: [] };
  const ctx = {
    console,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => ss, getUi: () => { throw new Error('no ui'); } },
    Session: { getActiveUser: () => ({ getEmail: () => env.email }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => env.props[k] || null }) },
    Utilities: { getUuid: () => randomUUID() },
    UrlFetchApp: {
      fetch(url, opt) {
        const call = { url, method: opt.method, headers: opt.headers, body: opt.payload ? JSON.parse(opt.payload) : null };
        env.calls.push(call);
        if (env.failNotion) return { getResponseCode: () => 502, getContentText: () => '{"message":"bad gateway"}' };
        let out = {};
        if (url.endsWith('/query')) out = { results: env.queryResults };
        else if (opt.method === 'post') out = { id: 'page-' + (++env.pageSeq) };
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify(out) };
      }
    },
    HtmlService: { createHtmlOutputFromFile: () => ({ setTitle() { return this; }, addMetaTag() { return this; } }) },
    ScriptApp: { getProjectTriggers: () => [], newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create() {} }) }) }) }
  };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  env.ctx = ctx; env.sheets = sheets;
  env.rows = name => { const d = sheets[name] ? sheets[name].data : []; const h = d[0] || []; return d.slice(1).map(r => Object.fromEntries(h.map((k, i) => [k, r[i]]))); };
  return env;
}

// 從 Sessions 試算表讀出抽到的題目，算出正確答案（模擬一位全對的學員）
function answersFor(env, attemptId, mode = 'all') {
  const sess = env.rows('Sessions').find(r => r.AttemptId === attemptId);
  const items = JSON.parse(sess['題目JSON']);
  const idx = env.ctx.TP.questionIndex(env.ctx.COURSE);
  const a = {};
  items.forEach((it, i) => { if (mode === 'all' || i > 0) a[it.id] = idx[it.id].answer.map(o => it.order.indexOf(o)); });
  return a;
}

const R = o => Object.assign({ clientId: 'test-client-0001' }, o);

test('完整流程：填資料 → 四關 → 模擬考 → 期末考 → 合格，並寫入 Notion', () => {
  const env = makeEnv(), api = env.ctx;
  api.setupSheets();
  let b = api.apiBoot(R());
  assert.equal(b.user, null); assert.equal(b.identity.verified, true); assert.equal(b.notion, 'on');
  assert.ok(!JSON.stringify(b).includes('"answer":[') , '開機資料不可含題庫答案');
  b = api.apiSaveProfile(R({ name: '王小明', region: '台灣' }));
  assert.equal(b.user.name, '王小明'); assert.equal(b.user.email, 'ming@asiaycm.com');

  assert.throws(() => api.apiStartQuiz(R({ kind: 'level', levelId: 'L1' })), /看完本關教材/);
  assert.throws(() => api.apiMediaDone(R({ levelId: 'L2' })), /前一關/);

  let learnerCalls = 0;
  for (const lv of api.COURSE.levels) {
    api.apiMediaDone(R({ levelId: lv.id, pct: 0.95 }));
    const s = api.apiStartQuiz(R({ kind: 'level', levelId: lv.id }));
    assert.equal(s.questions.length, api.COURSE.settings.levelQuizSize);
    assert.ok(!JSON.stringify(s).includes('answer'), '考卷不可含答案');
    const r = api.apiSubmitQuiz(R({ attemptId: s.attemptId, answers: answersFor(env, s.attemptId), tabSwitches: 0 }));
    assert.equal(r.result.score, 100); assert.equal(r.result.passed, true); assert.equal(r.notion, 'ok');
    assert.ok(r.result.review.every(x => !('answer' in x)));
    learnerCalls++;
  }
  // 第一次：查詢 Email → 建立學員頁；之後直接 PATCH 同一頁
  const learnerPosts = env.calls.filter(c => c.method === 'post' && c.body && c.body.parent && c.body.parent.database_id === 'LRN');
  const patches = env.calls.filter(c => c.method === 'patch');
  assert.equal(learnerPosts.length, 1); assert.equal(patches.length, learnerCalls - 1);
  assert.equal(env.rows('Learners')[0].NotionPageId, learnerPosts.length && 'page-2');
  assert.ok(env.calls.every(c => c.headers.Authorization === 'Bearer secret_x' && c.headers['Notion-Version']));

  assert.throws(() => api.apiStartQuiz(R({ kind: 'final' })), /模擬考/);
  const m1 = api.apiStartQuiz(R({ kind: 'mock' }));
  const rm1 = api.apiSubmitQuiz(R({ attemptId: m1.attemptId, answers: {} }));
  assert.equal(rm1.result.score, 0); assert.equal(rm1.status.overall, '可考模擬考');
  assert.ok(rm1.result.review.every(x => Array.isArray(x.answer)), '模擬考給詳解');
  const m2 = api.apiStartQuiz(R({ kind: 'mock' }));
  const rm2 = api.apiSubmitQuiz(R({ attemptId: m2.attemptId, answers: answersFor(env, m2.attemptId) }));
  assert.equal(rm2.status.overall, '可考期末考');

  const f1 = api.apiStartQuiz(R({ kind: 'final' }));
  assert.equal(f1.questions.length, 12); assert.equal(f1.timeLimitSec, 15 * 60);
  const f1again = api.apiStartQuiz(R({ kind: 'final' }));
  assert.equal(f1again.attemptId, f1.attemptId, '重新整理接續同一份期末考');
  assert.deepEqual(f1again.questions, f1.questions);
  const rf1 = api.apiSubmitQuiz(R({ attemptId: f1.attemptId, answers: answersFor(env, f1.attemptId, 'skipFirst'), tabSwitches: 1 }));
  assert.equal(rf1.result.score, 92); assert.equal(rf1.result.passed, false, '92 分未達 100'); assert.equal(rf1.result.review.length, 0);
  assert.equal(rf1.status.overall, '可考模擬考'); assert.equal(rf1.status.finalNeedsMock, true);
  assert.throws(() => api.apiSubmitQuiz(R({ attemptId: f1.attemptId, answers: {} })), /已經交過/);
  assert.throws(() => api.apiStartQuiz(R({ kind: 'final' })), /再考一次模擬考/);
  const m3 = api.apiStartQuiz(R({ kind: 'mock' }));
  api.apiSubmitQuiz(R({ attemptId: m3.attemptId, answers: answersFor(env, m3.attemptId) }));
  const f2 = api.apiStartQuiz(R({ kind: 'final' }));
  assert.notEqual(f2.attemptId, f1.attemptId);
  const rf = api.apiSubmitQuiz(R({ attemptId: f2.attemptId, answers: answersFor(env, f2.attemptId), tabSwitches: 3 }));
  assert.equal(rf.result.score, 100); assert.equal(rf.result.passed, true);
  assert.equal(rf.status.overall, '合格'); assert.equal(rf.status.finalScore, 100); assert.equal(rf.status.finalAttempts, 2);
  assert.throws(() => api.apiStartQuiz(R({ kind: 'final' })), /已通過/);

  const lastAttempt = env.calls.filter(c => c.body && c.body.parent && c.body.parent.database_id === 'ATT').pop().body.properties;
  assert.equal(lastAttempt['考試類型'].select.name, '期末考');
  assert.equal(lastAttempt['分數'].number, 100);
  assert.equal(lastAttempt['第幾次'].number, 2);
  assert.equal(lastAttempt['切換分頁次數'].number, 3);
  assert.equal(lastAttempt['Email'].email, 'ming@asiaycm.com');
  assert.equal(lastAttempt['身分已驗證'].checkbox, true);
  const lastLearner = patches.length ? env.calls.filter(c => c.method === 'patch').pop().body.properties : null;
  assert.equal(lastLearner['狀態'].select.name, '合格');
  assert.equal(lastLearner['完成率'].number, 1);
  assert.equal(lastLearner['期末考次數'].number, 2); assert.equal(lastLearner['模擬考次數'].number, 3);
  assert.ok(env.rows('Attempts').every(r => r['Notion同步'] === 'OK'));
});

test('Notion 暫時失敗：成績先存試算表，之後自動補送', () => {
  const env = makeEnv(), api = env.ctx;
  api.apiSaveProfile(R({ name: '陳美玲', region: '美國' }));
  api.apiMediaDone(R({ levelId: 'L1' }));
  env.failNotion = true;
  const s = api.apiStartQuiz(R({ kind: 'level', levelId: 'L1' }));
  const r = api.apiSubmitQuiz(R({ attemptId: s.attemptId, answers: {} }));
  assert.equal(r.notion, 'pending'); assert.equal(r.result.score, 0);
  assert.match(env.rows('Attempts')[0]['Notion同步'], /^ERR Notion 502/);
  env.failNotion = false; env.calls.length = 0;
  assert.equal(api.syncPending(), 1);
  assert.equal(env.rows('Attempts')[0]['Notion同步'], 'OK');
  assert.ok(env.calls.some(c => c.body && c.body.parent && c.body.parent.database_id === 'LRN'), '補送後也更新學員總覽');
  assert.equal(api.syncPending(), 0, '已送過的不重送');
});

test('未設定 Notion 時照常運作', () => {
  const env = makeEnv({ props: {} }), api = env.ctx;
  api.apiSaveProfile(R({ name: '林志明', region: '台灣' }));
  api.apiMediaDone(R({ levelId: 'L1' }));
  const s = api.apiStartQuiz(R({ kind: 'level', levelId: 'L1' }));
  assert.equal(api.apiSubmitQuiz(R({ attemptId: s.attemptId, answers: {} })).notion, 'off');
  assert.equal(env.calls.length, 0);
});

test('受訓名單：不在名單的人進不來；名單姓名自動帶入', () => {
  const env = makeEnv({ email: 'outsider@asiaycm.com' }), api = env.ctx;
  api.setupSheets();
  env.sheets.Roster.appendRow(['Ming@asiaycm.com', '王小明', '台灣', '']);
  assert.throws(() => api.apiBoot(R()), /不在受訓名單/);
  env.email = 'ming@asiaycm.com';
  const b = api.apiBoot(R());
  assert.equal(b.user.name, '王小明'); assert.equal(b.user.region, '台灣');
  env.email = '';
  assert.throws(() => api.apiBoot(R()), /公司 Google 帳號/);
});

test('名單空白且拿不到帳號時，用瀏覽器識別碼並標記未驗證', () => {
  const env = makeEnv({ email: '' }), api = env.ctx;
  assert.throws(() => api.apiBoot({ clientId: 'x' }), /無法辨識/);
  const b = api.apiSaveProfile(R({ name: 'Amy', email: 'amy@ycmgreenx.com', region: '美國' }));
  assert.equal(b.identity.verified, false); assert.equal(b.user.email, 'amy@ycmgreenx.com');
  assert.equal(env.rows('Learners')[0].Key, 'anon:test-client-0001');
});

function passAllLevelsAndMock(env, api) {
  for (const lv of api.COURSE.levels) {
    api.apiMediaDone(R({ levelId: lv.id }));
    const s = api.apiStartQuiz(R({ kind: 'level', levelId: lv.id }));
    api.apiSubmitQuiz(R({ attemptId: s.attemptId, answers: answersFor(env, s.attemptId) }));
  }
  const m = api.apiStartQuiz(R({ kind: 'mock' }));
  api.apiSubmitQuiz(R({ attemptId: m.attemptId, answers: answersFor(env, m.attemptId) }));
}

test('期末考逾時交卷：即使全對也不算通過，並標記逾時', () => {
  const env = makeEnv(), api = env.ctx;
  api.apiSaveProfile(R({ name: '王小明', region: '台灣' }));
  passAllLevelsAndMock(env, api);
  const f = api.apiStartQuiz(R({ kind: 'final' }));
  env.sheets.Sessions.data.find(r => r[0] === f.attemptId)[5] = new Date(Date.now() - 20 * 60 * 1000);
  const r = api.apiSubmitQuiz(R({ attemptId: f.attemptId, answers: answersFor(env, f.attemptId) }));
  assert.equal(r.result.score, 100); assert.equal(r.result.overtime, true); assert.equal(r.result.passed, false);
  assert.equal(r.status.overall, '可考模擬考');
  const att = env.calls.filter(c => c.body && c.body.parent && c.body.parent.database_id === 'ATT').pop().body.properties;
  assert.equal(att['逾時'].checkbox, true); assert.equal(att['及格'].checkbox, false);
});

test('美國部署：只允許 n-vyron.com，區域固定為美國', () => {
  const env = makeEnv({ email: 'amy@n-vyron.com', props: { NOTION_TOKEN: 'secret_us', NOTION_ATTEMPTS_DB: 'ATT', NOTION_LEARNERS_DB: 'LRN', REGION: '美國', ALLOWED_DOMAINS: 'n-vyron.com' } }), api = env.ctx;
  let b = api.apiBoot(R());
  assert.equal(b.lockedRegion, '美國');
  b = api.apiSaveProfile(R({ name: 'Amy Chen', region: '台灣' }));
  assert.equal(b.user.region, '美國', '區域由部署決定，不能自己改');
  api.apiMediaDone(R({ levelId: 'L1' }));
  const s = api.apiStartQuiz(R({ kind: 'level', levelId: 'L1' }));
  api.apiSubmitQuiz(R({ attemptId: s.attemptId, answers: {} }));
  const att = env.calls.find(c => c.body && c.body.parent && c.body.parent.database_id === 'ATT').body.properties;
  assert.equal(att['區域'].select.name, '美國'); assert.equal(att['Email'].email, 'amy@n-vyron.com');
  env.email = 'ming@asiaycm.com';
  assert.throws(() => api.apiBoot(R()), /僅限 n-vyron\.com/);
  env.email = '';
  assert.throws(() => api.apiBoot(R()), /公司 Google 帳號/);
});

test('台灣部署：只允許 asiaycm.com', () => {
  const env = makeEnv({ email: 'amy@n-vyron.com', props: { REGION: '台灣', ALLOWED_DOMAINS: '@asiaycm.com' } }), api = env.ctx;
  assert.throws(() => api.apiBoot(R()), /僅限 asiaycm\.com/);
  env.email = 'ming@asiaycm.com';
  assert.equal(api.apiBoot(R()).lockedRegion, '台灣');
});
