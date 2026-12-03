/**
 * 業務訓練學院：Google Apps Script 後端
 * - 提供網頁（doGet）
 * - 在伺服器端抽題、批改（答案不會送到瀏覽器）
 * - Google 試算表 = 完整紀錄（備份）；Notion = 主管看的成績中心
 * 需要的「指令碼屬性」：NOTION_TOKEN、NOTION_ATTEMPTS_DB、NOTION_LEARNERS_DB
 * 選填：REGION（這份部署的區域，例如 台灣 / 美國；設定後學員不用自己選）
 *       ALLOWED_DOMAINS（允許的 Email 網域，逗號分隔，例如 asiaycm.com 或 n-vyron.com）
 * 台灣（asiaycm.com）與美國（n-vyron.com）各部署一份，寫進同一組 Notion 資料庫。
 */

var SHEETS = {
  Roster: ['Email', '姓名', '區域', '期末加考次數'],
  Learners: ['Key', 'Email', '姓名', '區域', '已驗證', '建立時間', 'NotionPageId'],
  Media: ['Key', '關卡', '完成時間', '觀看比例'],
  Sessions: ['AttemptId', 'Key', '類型', '關卡', '題目JSON', '開始時間', '已交卷'],
  Attempts: ['提交時間', 'Key', 'Email', '姓名', '區域', '類型', '考試名稱', '關卡', '分數', '及格', '第幾次', '作答秒數', '切換分頁', '逾時', '錯題', 'AttemptId', '已驗證', 'Notion同步']
};
var FINAL_GRACE_SEC = 60;

/* ---------------- 網頁 ---------------- */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle(COURSE.title)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('訓練平台')
    .addItem('1. 初始化工作表', 'setupSheets')
    .addItem('2. 測試 Notion 連線', 'testNotion')
    .addItem('3. 安裝自動重試（每 10 分鐘）', 'installTrigger')
    .addItem('立即同步未送出的成績', 'syncPending')
    .addToUi();
}

/* ---------------- 試算表工具 ---------------- */
function ss_() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function sheet_(name) {
  var ss = ss_(), sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, SHEETS[name].length).setValues([SHEETS[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function setupSheets() {
  Object.keys(SHEETS).forEach(function (n) { sheet_(n); });
  try { SpreadsheetApp.getUi().alert('工作表已建立。請到「Roster」填入受訓名單（可留空：留空代表網域內所有人都能上課）。'); } catch (e) {}
}

function rows_(name) {
  var sh = sheet_(name), values = sh.getDataRange().getValues(), head = SHEETS[name], out = [];
  for (var r = 1; r < values.length; r++) {
    var o = { _row: r + 1 };
    for (var c = 0; c < head.length; c++) o[head[c]] = values[r][c];
    out.push(o);
  }
  return out;
}

function append_(name, obj) {
  var head = SHEETS[name];
  sheet_(name).appendRow(head.map(function (h) { return obj[h] === undefined ? '' : obj[h]; }));
}

function setCell_(name, row, col, value) {
  sheet_(name).getRange(row, SHEETS[name].indexOf(col) + 1).setValue(value);
}

function iso_(v) { return v instanceof Date ? v.toISOString() : String(v || ''); }
function truthy_(v) { return v === true || v === 'TRUE' || v === 'true'; }

/* ---------------- 部署設定 ---------------- */
function lockedRegion_() {
  var r = PropertiesService.getScriptProperties().getProperty('REGION');
  return r && COURSE.settings.regions.indexOf(r) >= 0 ? r : '';
}
function allowedDomains_() {
  var d = PropertiesService.getScriptProperties().getProperty('ALLOWED_DOMAINS') || '';
  return d.split(',').map(function (x) { return x.trim().toLowerCase().replace(/^@/, ''); }).filter(String);
}

/* ---------------- 身分 ---------------- */
function identity_(req) {
  var email = '';
  try { email = String(Session.getActiveUser().getEmail() || '').toLowerCase(); } catch (e) {}
  var domains = allowedDomains_();
  if (domains.length) {
    if (!email) throw new Error('請用公司 Google 帳號（' + domains.join(' / ') + '）登入後再開啟。');
    if (domains.indexOf(email.split('@')[1]) < 0) throw new Error('此訓練平台僅限 ' + domains.join(' / ') + ' 帳號使用。（' + email + '）');
  }
  var roster = rows_('Roster').filter(function (r) { return r['Email']; });
  if (email) {
    if (roster.length && !roster.some(function (r) { return String(r['Email']).toLowerCase() === email; })) {
      throw new Error('你不在受訓名單中，請聯絡主管。（' + email + '）');
    }
    return { key: email, email: email, verified: true };
  }
  if (roster.length) throw new Error('無法取得你的公司帳號，請用公司 Google 帳號登入後再開啟。');
  var cid = String((req && req.clientId) || '');
  if (!/^[A-Za-z0-9-]{8,64}$/.test(cid)) throw new Error('無法辨識身分，請重新整理頁面。');
  return { key: 'anon:' + cid, email: '', verified: false };
}

function learner_(id) {
  var row = rows_('Learners').filter(function (r) { return r['Key'] === id.key; })[0];
  if (row) return { key: id.key, email: row['Email'] || id.email, name: row['姓名'], region: row['區域'], verified: id.verified, _row: row._row, notionPageId: row['NotionPageId'] };
  if (id.verified) {
    var ro = rows_('Roster').filter(function (r) { return String(r['Email']).toLowerCase() === id.email; })[0];
    if (ro && ro['姓名']) {
      append_('Learners', { 'Key': id.key, 'Email': id.email, '姓名': ro['姓名'], '區域': lockedRegion_() || ro['區域'] || '其他', '已驗證': true, '建立時間': new Date() });
      return learner_(id);
    }
  }
  return null;
}

function state_(id) {
  var media = {};
  rows_('Media').forEach(function (r) { if (r['Key'] === id.key) media[r['關卡']] = true; });
  var attempts = rows_('Attempts').filter(function (r) { return r['Key'] === id.key; }).map(function (r) {
    return { kind: r['類型'], levelId: r['關卡'], score: Number(r['分數']), passed: truthy_(r['及格']) };
  });
  var extra = 0;
  if (id.verified) {
    var ro = rows_('Roster').filter(function (r) { return String(r['Email']).toLowerCase() === id.email; })[0];
    if (ro) extra = Number(ro['期末加考次數']) || 0;
  }
  return { media: media, attempts: attempts, extraFinal: extra };
}

function publicUser_(l) { return l ? { name: l.name, email: l.email, region: l.region, verified: l.verified } : null; }

/* ---------------- 給網頁呼叫的 API ---------------- */
function apiBoot(req) {
  var id = identity_(req), l = learner_(id), st = state_(id);
  return {
    user: publicUser_(l), identity: { email: id.email, verified: id.verified },
    course: TP.stripCourse(COURSE), media: st.media, status: TP.computeStatus(COURSE, st), lockedRegion: lockedRegion_(),
    notion: notionConfigured_() ? 'on' : 'off'
  };
}

function apiSaveProfile(req) {
  var id = identity_(req);
  var name = String(req.name || '').trim().slice(0, 40);
  var region = lockedRegion_() || (COURSE.settings.regions.indexOf(req.region) >= 0 ? req.region : '其他');
  if (!name) throw new Error('請填寫姓名');
  var email = id.verified ? id.email : String(req.email || '').trim().toLowerCase().slice(0, 120);
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var l = learner_(id);
    if (l) {
      setCell_('Learners', l._row, '姓名', name);
      setCell_('Learners', l._row, '區域', region);
      setCell_('Learners', l._row, 'Email', email);
    } else {
      append_('Learners', { 'Key': id.key, 'Email': email, '姓名': name, '區域': region, '已驗證': id.verified, '建立時間': new Date() });
    }
  } finally { lock.releaseLock(); }
  return apiBoot(req);
}

function apiMediaDone(req) {
  var id = identity_(req), st = state_(id), status = TP.computeStatus(COURSE, st);
  var row = status.levels.filter(function (x) { return x.id === req.levelId; })[0];
  if (!row) throw new Error('找不到關卡');
  if (!row.unlocked) throw new Error('請先通過前一關');
  if (!st.media[req.levelId]) append_('Media', { 'Key': id.key, '關卡': req.levelId, '完成時間': new Date(), '觀看比例': Number(req.pct) || 1 });
  st.media[req.levelId] = true;
  return { media: st.media, status: TP.computeStatus(COURSE, st) };
}

function apiStartQuiz(req) {
  var id = identity_(req);
  if (!learner_(id)) throw new Error('請先填寫基本資料');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var st = state_(id), status = TP.computeStatus(COURSE, st);
    var chk = TP.canStart(COURSE, status, req.kind, req.levelId);
    if (!chk.ok) throw new Error(chk.reason);
    var levelId = req.kind === 'level' ? req.levelId : '';
    var limit = req.kind === 'final' ? COURSE.settings.final.timeLimitMin * 60 : 0;
    // 期末考：未交卷的場次直接接續（同一份考卷、計時不重來），避免重新整理換題
    if (req.kind === 'final') {
      var open = rows_('Sessions').filter(function (r) { return r['Key'] === id.key && r['類型'] === 'final' && !truthy_(r['已交卷']); })[0];
      if (open) return sessionView_(open['AttemptId'], 'final', '', JSON.parse(open['題目JSON']), new Date(open['開始時間']), limit);
    }
    var seed = Math.floor(Math.random() * 4294967295);
    var items = TP.pickQuestions(COURSE, req.kind, levelId, TP.makeRng(seed));
    var attemptId = Utilities.getUuid(), started = new Date();
    append_('Sessions', { 'AttemptId': attemptId, 'Key': id.key, '類型': req.kind, '關卡': levelId, '題目JSON': JSON.stringify(items), '開始時間': started, '已交卷': false });
    return sessionView_(attemptId, req.kind, levelId, items, started, limit);
  } finally { lock.releaseLock(); }
}

function sessionView_(attemptId, kind, levelId, items, started, limit) {
  return {
    attemptId: attemptId, kind: kind, levelId: levelId,
    questions: TP.publicQuestions(COURSE, items),
    timeLimitSec: limit, startedAt: iso_(started), serverNow: new Date().toISOString()
  };
}

function apiSubmitQuiz(req) {
  var id = identity_(req), l = learner_(id);
  if (!l) throw new Error('請先填寫基本資料');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  var rec, status;
  try {
    var sess = rows_('Sessions').filter(function (r) { return r['AttemptId'] === req.attemptId && r['Key'] === id.key; })[0];
    if (!sess) throw new Error('找不到這份考卷，請重新開始');
    if (truthy_(sess['已交卷'])) throw new Error('這份考卷已經交過了');
    var kind = sess['類型'], items = JSON.parse(sess['題目JSON']);
    var g = TP.grade(COURSE, items, req.answers || {});
    var now = new Date(), seconds = Math.round((now - new Date(sess['開始時間'])) / 1000);
    var limit = kind === 'final' ? COURSE.settings.final.timeLimitMin * 60 : 0;
    var overtime = limit > 0 && seconds > limit + FINAL_GRACE_SEC;
    var prev = state_(id).attempts.filter(function (a) { return a.kind === kind && (kind !== 'level' || a.levelId === sess['關卡']); }).length;
    rec = {
      name: l.name, email: l.email, region: l.region, verified: id.verified,
      kind: kind, levelId: sess['關卡'], score: g.score, passed: g.score >= TP.passMark(COURSE, kind) && !overtime,
      attemptNo: prev + 1, seconds: seconds, tabSwitches: Math.max(0, Number(req.tabSwitches) || 0),
      overtime: overtime, wrongIds: g.wrongIds, submittedAt: now.toISOString(), attemptId: req.attemptId
    };
    append_('Attempts', {
      '提交時間': now, 'Key': id.key, 'Email': rec.email, '姓名': rec.name, '區域': rec.region, '類型': kind,
      '考試名稱': TP.attemptLabel(COURSE, rec), '關卡': rec.levelId, '分數': rec.score, '及格': rec.passed,
      '第幾次': rec.attemptNo, '作答秒數': seconds, '切換分頁': rec.tabSwitches, '逾時': rec.overtime,
      '錯題': g.wrongIds.join(', '), 'AttemptId': req.attemptId, '已驗證': id.verified, 'Notion同步': 'PENDING'
    });
    setCell_('Sessions', sess._row, '已交卷', true);
    status = TP.computeStatus(COURSE, state_(id));
    var result = { score: g.score, total: g.total, correctCount: g.correctCount, passed: rec.passed, passMark: TP.passMark(COURSE, kind), review: TP.reviewFor(kind, g.review), overtime: rec.overtime };
  } finally { lock.releaseLock(); }
  var notion = 'off';
  if (notionConfigured_()) {
    try { syncAttempt_(rec); markSynced_(rec.attemptId, 'OK'); upsertLearner_(learner_(id), status); notion = 'ok'; }
    catch (e) { markSynced_(rec.attemptId, 'ERR ' + String(e.message).slice(0, 200)); notion = 'pending'; }
  }
  return { result: result, status: status, notion: notion };
}

/* ---------------- Notion ---------------- */
function props_() { return PropertiesService.getScriptProperties(); }
function notionConfigured_() { var p = props_(); return !!(p.getProperty('NOTION_TOKEN') && p.getProperty('NOTION_ATTEMPTS_DB') && p.getProperty('NOTION_LEARNERS_DB')); }

function notion_(path, method, payload) {
  var res = UrlFetchApp.fetch('https://api.notion.com/v1' + path, {
    method: method, contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'Authorization': 'Bearer ' + props_().getProperty('NOTION_TOKEN'), 'Notion-Version': '2022-06-28' },
    payload: payload ? JSON.stringify(payload) : undefined
  });
  var code = res.getResponseCode(), body = res.getContentText();
  if (code >= 300) throw new Error('Notion ' + code + ': ' + body.slice(0, 300));
  return JSON.parse(body);
}

function syncAttempt_(rec) {
  notion_('/pages', 'post', TP.notionAttemptPage(COURSE, props_().getProperty('NOTION_ATTEMPTS_DB'), rec));
}

function markSynced_(attemptId, v) {
  var r = rows_('Attempts').filter(function (x) { return x['AttemptId'] === attemptId; })[0];
  if (r) setCell_('Attempts', r._row, 'Notion同步', v);
}

function upsertLearner_(l, status) {
  if (!l) return;
  var props = TP.notionLearnerProps(l, status, new Date().toISOString());
  var pageId = l.notionPageId;
  if (!pageId && l.email) {
    var q = notion_('/databases/' + props_().getProperty('NOTION_LEARNERS_DB') + '/query', 'post', { filter: { property: 'Email', email: { equals: l.email } }, page_size: 1 });
    if (q.results && q.results.length) pageId = q.results[0].id;
  }
  if (pageId) notion_('/pages/' + pageId, 'patch', { properties: props });
  else pageId = notion_('/pages', 'post', { parent: { database_id: props_().getProperty('NOTION_LEARNERS_DB') }, properties: props }).id;
  if (pageId !== l.notionPageId) setCell_('Learners', l._row, 'NotionPageId', pageId);
}

/* 重送失敗的成績（排程或手動） */
function syncPending() {
  if (!notionConfigured_()) return 0;
  var learners = rows_('Learners'), done = 0, touched = {};
  rows_('Attempts').forEach(function (r) {
    if (r['Notion同步'] === 'OK') return;
    var l = learners.filter(function (x) { return x['Key'] === r['Key']; })[0] || {};
    var rec = {
      name: r['姓名'], email: r['Email'], region: r['區域'], verified: truthy_(r['已驗證']), kind: r['類型'], levelId: r['關卡'],
      score: Number(r['分數']), passed: truthy_(r['及格']), attemptNo: Number(r['第幾次']), seconds: Number(r['作答秒數']),
      tabSwitches: Number(r['切換分頁']), overtime: truthy_(r['逾時']), wrongIds: String(r['錯題'] || '').split(', ').filter(String),
      submittedAt: iso_(r['提交時間'])
    };
    try { syncAttempt_(rec); setCell_('Attempts', r._row, 'Notion同步', 'OK'); done++; touched[r['Key']] = l; }
    catch (e) { setCell_('Attempts', r._row, 'Notion同步', 'ERR ' + String(e.message).slice(0, 200)); }
  });
  Object.keys(touched).forEach(function (key) {
    var id = { key: key, email: key.indexOf('anon:') === 0 ? '' : key, verified: key.indexOf('anon:') !== 0 };
    try { upsertLearner_(learner_(id), TP.computeStatus(COURSE, state_(id))); } catch (e) {}
  });
  return done;
}

function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'syncPending') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('syncPending').timeBased().everyMinutes(10).create();
  try { SpreadsheetApp.getUi().alert('已安裝：每 10 分鐘自動重送失敗的成績。'); } catch (e) {}
}

function testNotion() {
  var p = props_(), msg = [];
  ['NOTION_TOKEN', 'NOTION_ATTEMPTS_DB', 'NOTION_LEARNERS_DB'].forEach(function (k) { msg.push(k + '：' + (p.getProperty(k) ? '已設定' : '未設定')); });
  if (notionConfigured_()) {
    ['NOTION_ATTEMPTS_DB', 'NOTION_LEARNERS_DB'].forEach(function (k) {
      try { var d = notion_('/databases/' + p.getProperty(k), 'get'); msg.push(k + ' 連線成功：' + (d.title && d.title[0] ? d.title[0].plain_text : '')); }
      catch (e) { msg.push(k + ' 連線失敗：' + e.message); }
    });
  }
  try { SpreadsheetApp.getUi().alert(msg.join('\n')); } catch (e) {}
  return msg.join('\n');
}
