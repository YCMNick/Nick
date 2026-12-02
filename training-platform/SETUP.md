# 正式版部署步驟（約 20 分鐘）

> 涉及建立 Notion 整合（API 金鑰）與網站存取權限，**請 Nick 本人操作**。

## A. Notion：建立整合，並授權給成績中心
1. 打開 https://www.notion.so/my-integrations → **New integration**
   - 名稱：`業務訓練學院`；類型：Internal；只勾 Read / Update / Insert content
2. 複製 **Internal Integration Secret**（`ntn_` 開頭）。**不要貼到聊天或信件裡**
3. 打開 Notion 頁面「業務訓練學院｜成績中心」→ 右上角 `•••` → **Connections** → 加入 `業務訓練學院`
4. 記下兩個資料庫 ID（已建好）：
   - 成績紀錄：`42a91b134c4381a0b063cc74af1b94be`
   - 業務合格總覽：`42a91b134c4381de816cd154c5b43c70`

## B. Google：建立試算表與 Apps Script
1. 用公司 Google 帳號開一個新的 Google 試算表，命名「業務訓練學院-紀錄」
2. 選單 **擴充功能 → Apps Script**
3. 把 `dist/gas/` 裡的檔案逐一建立並貼上內容：
   | 檔案 | Apps Script 中新增方式 |
   |---|---|
   | `Code.gs` | 取代預設的 程式碼.gs |
   | `Logic.gs`、`Content.gs` | ＋ → 指令碼 |
   | `Index.html` | ＋ → HTML（名稱打 `Index`） |
   | `appsscript.json` | 專案設定 → 勾「在編輯器中顯示 appsscript.json」→ 貼上 |
4. **專案設定 → 指令碼屬性**新增三筆：
   - `NOTION_TOKEN` = A-2 的 Secret
   - `NOTION_ATTEMPTS_DB` = `42a91b134c4381a0b063cc74af1b94be`
   - `NOTION_LEARNERS_DB` = `42a91b134c4381de816cd154c5b43c70`
5. 回到試算表，重新整理 → 選單出現「訓練平台」：
   - **1. 初始化工作表**（第一次會要求授權，按允許）
   - **2. 測試 Notion 連線**（兩個資料庫都要顯示「連線成功」）
   - **3. 安裝自動重試**（Notion 暫時失敗時，每 10 分鐘自動補送）
6. （建議）在「Roster」工作表填入受訓名單：`Email | 姓名 | 區域 | 期末加考次數`
   - 有填名單：只有名單內的人能進入，姓名會自動帶入
   - 留空：同網域的所有人都能進入，第一次進入時自己填姓名

## C. 發布網站
1. Apps Script 右上 **部署 → 新增部署作業 → 網頁應用程式**
   - 執行身分：**我**
   - 誰可以存取：**（你的網域）中的所有使用者**
2. 複製網址，自己先完整走一次，再發給業務

## D. 上線前檢查（自己走一次）
- [ ] 第 1 關 YouTube 影片能播放；看到 90% 後測驗按鈕才亮
- [ ] 交卷後 Notion「成績紀錄」多一列；「業務合格總覽」出現你的名字
- [ ] 試算表 Attempts 的「Notion同步」欄位是 `OK`
- [ ] 用手機開一次

## 常見狀況
| 狀況 | 處理 |
|---|---|
| 影片顯示「無法嵌入」 | 平台會自動改成「在 YouTube 開啟＋停留計時」。請確認影片的「允許嵌入」有打開 |
| Notion同步 顯示 `ERR` | 多半是整合沒加進頁面（A-3）或欄位被改名。修好後按「立即同步未送出的成績」 |
| 員工期末考沒過，要再給一次 | Roster 該員「期末加考次數」填 1 |
| 美國同事（不同 Google 網域）| 方案一：在美國網域另外部署一份，寫進同一個 Notion（用「區域」區分）。方案二：開放「任何人」，但身分會標記為「未驗證」 |
| 改題目 | 改 `content/course.json` → `node build.mjs` → 重新貼上 `Content.gs` → **部署 → 管理部署作業 → 編輯 → 新版本** |
