# 業務訓練學院（網頁訓練＋考試 → 成績進 Notion）

## 結論
- **示範版**：`dist/demo.html`。資料只存在瀏覽器裡，用來試流程。
- **正式版**：用 Google Apps Script 架站。免費，員工用公司 Google 帳號登入，成績寫進 Notion。台灣（asiaycm.com）和美國（n-vyron.com）各部署一份，寫進同一個 Notion。
- **畫面**：套用《YCM Brand Guidelines Vol.1.0（2024/10）》：YCM Green、Celadon、Lemon 配色，Outfit 字體，官方商標。
- **Notion 成績中心**已建好：「業務訓練學院｜成績中心」（Nick 的私人草稿頁），裡面有「業務合格總覽」和「成績紀錄」兩張表。

## 學員流程
填資料 → 第 1～4 關（看教材 → 關卡測驗 100 分過關）→ 模擬考（100 分開放期末）→ 期末考（限時 15 分、100 分合格，沒過要先重練模擬考 100 分才能重考，考到 100 分為止）→ 合格證書

## 架構
```
員工瀏覽器 ──(公司 Google 登入)──> Apps Script 網頁
                                   ├─ 伺服器抽題、批改（答案不送到瀏覽器）
                                   ├─ Google 試算表：完整紀錄＋備份（Notion 掛了也不掉資料）
                                   └─ Notion API：成績紀錄（每次交卷）＋業務合格總覽（每人一列）
```

## 教材可以用哪些格式
| 類型 | 設定 | 能不能追蹤 |
|---|---|---|
| YouTube（建議用「不公開」影片） | `"type":"youtube","videoId":"..."` | ✅ 看到 90% 才解鎖、第一次不能快轉、影片中途可插小問題 |
| Google 雲端硬碟影片 | `"type":"drive","fileId":"..."` | ⚠️ 無法偵測播放進度，改用「停留秒數」計算 |
| 知識庫文章（直接寫在平台裡） | `"type":"article","html":"..."` | ✅ 要讀到最後＋達到最少閱讀秒數 |

## 防作弊與管理訊號
- 每次抽題、題目和選項都打亂順序；期末考有一部分是只在期末考出現的情境題
- 期末考：計時、時間到自動交卷、重新整理會接續同一份考卷、只公布分數
- 記錄離開考試頁面的次數、作答秒數、是否逾時，一起送到 Notion
- 關卡測驗只顯示對錯和錯題解說，不公布正確選項

## 修改題目
改 `content/course.json` 後執行 `node build.mjs`，再把 `dist/gas/Content.gs` 貼回 Apps Script。

## 測試
```bash
node build.mjs
node --test tests/*.test.mjs   # 題庫完整性、批改、解鎖規則、Notion 欄位、Apps Script 後端（模擬 Google 服務）
node tests/e2e.mjs             # 用瀏覽器走完整流程並截圖
```

部署步驟見 [SETUP.md](SETUP.md)。
