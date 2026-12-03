// 端對端：用真的瀏覽器走完示範版全流程，並截圖
// 用法：node tests/e2e.mjs [輸出截圖資料夾]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';

const out = process.argv[2] || fileURLToPath(new URL('../dist/shots', import.meta.url));
mkdirSync(out, { recursive: true });
const url = 'file://' + fileURLToPath(new URL('../dist/demo.html', import.meta.url));
const errors = [];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)|ERR_|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
const shot = name => page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
const step = msg => console.log('✓', msg);

async function answer(mode) {
  await page.evaluate(mode => {
    const C = window.__COURSE__, idx = {};
    C.levels.forEach(l => l.questions.forEach(q => idx[q.id] = q)); C.finalOnly.forEach(q => idx[q.id] = q);
    document.querySelectorAll('#qf fieldset').forEach((fs, i) => {
      if (mode === 'skipFirst' && i === 0) return;
      const inputs = [...fs.querySelectorAll('input')], q = idx[inputs[0].name];
      const right = q.answer.map(a => q.options[a]);
      inputs.forEach(inp => { if (right.includes(inp.nextElementSibling.textContent)) inp.click(); });
    });
  }, mode);
}
async function submitQuiz() {
  await page.click('#submit');
  await page.click('#dOk');
  await page.waitForSelector('.score');
}
async function finishMedia(levelId) {
  const type = await page.evaluate(id => window.__COURSE__.levels.find(l => l.id === id).media.type, levelId);
  if (type === 'article') {
    await page.$eval('#art', el => el.scrollTop = el.scrollHeight);
    await page.waitForSelector('#doneBtn:not([disabled])', { timeout: 15000 });
    await page.click('#doneBtn');
  } else {
    await page.click('#simPlay');
    const cp = await page.evaluate(id => (window.__COURSE__.levels.find(l => l.id === id).media.checkpoints || [])[0] || null, levelId);
    if (cp) {
      await page.waitForSelector('.dlg [data-i]', { timeout: 15000 });
      await page.click(`.dlg [data-i="${(cp.answer + 1) % cp.options.length}"]`); // 先答錯
      await page.waitForSelector('.dlg .notice');
      await page.click(`.dlg [data-i="${cp.answer}"]`);
      step('影片中途小測驗：答錯會提示、答對繼續');
    }
  }
  await page.waitForSelector('#quizBtn:not([disabled])', { timeout: 20000 });
}

try {
  await page.goto(url);
  await page.waitForSelector('#pf');
  await shot('01-profile');
  await page.fill('#nm', '王小明');
  await page.fill('#em', 'ming@example.com');
  await page.selectOption('#rg', '台灣');
  await page.click('#pf button[type=submit]');
  await page.waitForSelector('.track');
  step('填寫基本資料後進入關卡地圖');
  await shot('02-home');

  // 未解鎖的關卡點了不會進去
  await page.click('.st:nth-child(3) button', { force: true });
  if (await page.$('#media')) throw new Error('未解鎖關卡不應可進入');
  step('未解鎖關卡無法進入');

  await page.click('#toAdmin'); await page.click('#fast'); await page.click('#back');
  step('開啟教材快轉（測試工具）');

  const levels = await page.evaluate(() => window.__COURSE__.levels.map(l => l.id));
  for (const [i, id] of levels.entries()) {
    await page.click('#nextBtn');
    await page.waitForSelector('#media');
    if (await page.$eval('#quizBtn', b => !b.disabled)) throw new Error('教材未完成前測驗不應開放');
    if (i === 0) await shot('03-level');
    await finishMedia(id);
    if (i === 1) await shot('04-article-done');
    await page.click('#quizBtn');
    await page.waitForSelector('#qf');
    if (i === 0) {
      await shot('05-quiz');
      await submitQuiz(); // 空白交卷 → 不及格
      const txt = await page.textContent('.card');
      if (!txt.includes('未及格')) throw new Error('空白交卷應不及格');
      await shot('06-result-fail');
      step('第 1 關空白交卷 → 未及格，下一關仍鎖住');
      await page.click('#retry');
      await page.waitForSelector('#qf');
    }
    await answer('all');
    await submitQuiz();
    const score = await page.textContent('.score');
    if (score.trim() !== '100') throw new Error(`${id} 應得 100，實得 ${score}`);
    step(`${id} 看完教材 → 測驗 100 分過關`);
    await page.click('#home');
  }

  await page.waitForSelector('#nextBtn');
  await page.click('#nextBtn'); await page.waitForSelector('#qf');
  await answer('all'); await submitQuiz();
  await shot('07-mock-result');
  step('模擬考 100 分，看得到詳解');
  await page.click('#goFinal');
  await page.waitForSelector('#dOk'); await shot('08-final-intro'); await page.click('#dOk');
  await page.waitForSelector('#timer');
  const t = await page.textContent('#timer');
  if (!/^1[45]:\d\d$/.test(t.trim())) throw new Error('期末考計時器異常：' + t);
  await shot('09-final');
  await answer('skipFirst'); await submitQuiz();
  const f1 = await page.textContent('.score');
  if (f1.trim() !== '92') throw new Error('期末考應 92 分，實得 ' + f1);
  if (await page.$('.q')) throw new Error('期末考不應顯示題目回顧');
  if (!(await page.textContent('.card')).includes('未及格')) throw new Error('92 分應未及格（標準 100）');
  await shot('10-final-fail');
  step('期末考 92 分 → 未達 100，只顯示分數，要求重練模擬考');
  await page.click('#retryMock'); await page.waitForSelector('#qf');
  await answer('all'); await submitQuiz();
  await page.click('#goFinal'); await page.click('#dOk'); await page.waitForSelector('#timer');
  await answer('all'); await submitQuiz();
  const f2 = await page.textContent('.score');
  if (f2.trim() !== '100') throw new Error('重考應 100 分，實得 ' + f2);
  await shot('10b-final-pass');
  step('重練模擬考 100 → 重考期末考 100 分合格');
  await page.click('#goCert'); await page.waitForSelector('.cert'); await shot('11-cert');
  step('合格證書');

  await page.click('#back'); await page.click('#toAdmin'); await page.waitForSelector('#payload');
  const payload = JSON.parse(await page.textContent('#payload'));
  if (payload.attempt.properties['考試類型'].select.name !== '期末考') throw new Error('Notion 內容錯誤');
  if (payload.attempt.properties['第幾次'].number !== 2) throw new Error('期末考應為第 2 次');
  if (payload.learner.properties['期末考次數'].number !== 2) throw new Error('Notion 期末考次數錯誤');
  if (payload.learner.properties['狀態'].select.name !== '合格') throw new Error('Notion 學員狀態錯誤');
  await shot('12-admin');
  step('管理者檢視：送往 Notion 的內容正確（期末考第 2 次、合格、期末考次數 2）');

  // 重新整理後資料仍在
  await page.reload(); await page.waitForSelector('.track');
  const pill = await page.textContent('.pill');
  if (pill.trim() !== '合格') throw new Error('重新整理後狀態遺失');
  step('重新整理後進度保留');

  const m = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  m.on('pageerror', e => errors.push('mobile pageerror: ' + e.message));
  await m.goto(url); await m.waitForSelector('#pf');
  await m.fill('#nm', 'Amy'); await m.click('#pf button[type=submit]'); await m.waitForSelector('.track');
  const overflow = await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  await m.screenshot({ path: `${out}/13-mobile-home.png`, fullPage: true });
  if (overflow) throw new Error('手機版出現水平捲動');
  step('手機版版面無水平溢出');
} catch (e) {
  await shot('zz-failure').catch(() => {});
  console.error('✗', e.message); errors.push(e.message);
}
await browser.close();
if (errors.length) { console.error('錯誤：\n' + errors.join('\n')); process.exit(1); }
console.log('全部通過，截圖在', out);
