// 產出：dist/demo.html（示範版，可直接開）與 dist/gas/（貼到 Google Apps Script 的檔案）
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const read = p => readFileSync(join(root, p), 'utf8');
const course = JSON.parse(read('content/course.json'));
const logic = read('src/logic.js');
const brand = JSON.parse(read('src/brand.json')); // YCM 官方商標（取自品牌指南素材，裁切後內嵌）
const tpl = read('src/app.html')
  .replaceAll('__YCM_LOGO_W__', String(Math.round(brand.logoW / 3)))
  .replaceAll('__YCM_LOGO_H__', String(Math.round(brand.logoH / 3)))
  .replaceAll('__YCM_LOGO__', brand.logo)
  .replaceAll('__YCM_ICON__', brand.icon);
const safeJson = o => JSON.stringify(o).replace(/</g, '\\u003c');

function page(boot) {
  return tpl.replace('/*__LOGIC__*/', () => logic).replace('/*__BOOT__*/', () => boot);
}

mkdirSync(join(root, 'dist/gas'), { recursive: true });
writeFileSync(join(root, 'dist/demo.html'), page(`window.__MODE__='demo';window.__COURSE__=${safeJson(course)};`));
writeFileSync(join(root, 'dist/gas/Index.html'), page(`window.__MODE__='gas';`));
writeFileSync(join(root, 'dist/gas/Logic.gs'), logic);
writeFileSync(join(root, 'dist/gas/Content.gs'), `/* 課程與題庫（由 content/course.json 產生；改題目請改 json 後重新 build，或直接改這裡） */\nvar COURSE = ${JSON.stringify(course, null, 2)};\n`);
copyFileSync(join(root, 'gas/Code.gs'), join(root, 'dist/gas/Code.gs'));
copyFileSync(join(root, 'gas/appsscript.json'), join(root, 'dist/gas/appsscript.json'));
console.log('built: dist/demo.html, dist/gas/{Index.html,Logic.gs,Content.gs,Code.gs,appsscript.json}');
