# 正式版部署步驟

> **結論**：台灣（asiaycm.com）、美國（n-vyron.com）**各部署一份**，兩份都寫進**同一個 Notion 成績中心**，用「區域」欄位區分。
> 原因：Apps Script 只有在同一個 Google 網域內，才能可靠地抓到登入者的 Email。
> 建立 Notion 金鑰、設定網站存取權限，**請 Nick 本人操作**（或由 Nick 指定的 n-vyron.com 管理者操作）。

| | 台灣部署 | 美國部署 |
|---|---|---|
| 用誰的 Google 帳號建立 | asiaycm.com 帳號 | n-vyron.com 帳號 |
| 指令碼屬性 `REGION` | `台灣` | `美國` |
| 指令碼屬性 `ALLOWED_DOMAINS` | `asiaycm.com` | `n-vyron.com` |
| Notion 整合（金鑰） | 「業務訓練學院-TW」 | 「業務訓練學院-US」（另建一個，可各自停用，不共用金鑰） |
| Notion 資料庫 | 同一組（如下） | 同一組（如下） |

## A. Notion：建立整合，並授權給成績中心（每個部署各做一次）
1. 打開 https://www.notion.so/my-integrations → **New integration**
   - 名稱：`業務訓練學院-TW`（美國那份用 `業務訓練學院-US`）；類型 Internal；只勾 Read / Update / Insert content
2. 複製 **Internal Integration Secret**。**不要貼到聊天、信件或 LINE 裡**
3. 打開 Notion 頁面「業務訓練學院｜成績中心」→ 右上 `•••` → **Connections** → 加入剛建的整合
4. 兩個資料庫 ID（已建好，台灣和美國共用）：
   - 成績紀錄：`42a91b134c4381a0b063cc74af1b94be`
   - 業務合格總覽：`42a91b134c4381de816cd154c5b43c70`

> 美國同事有沒有 Notion 帳號，都不影響寫入（寫入是靠整合金鑰）。只有要讓他們**看**成績中心時，才需要分享頁面，這一步請 Nick 決定後自己操作。

## B. Google：建立試算表與 Apps Script（每個網域各做一次）
1. 用該網域的公司 Google 帳號開一個新的 Google 試算表，命名「業務訓練學院-紀錄-TW」（美國：`-US`）
2. 選單 **擴充功能 → Apps Script**
3. 把 `dist/gas/` 裡的檔案逐一建立並貼上：
   | 檔案 | Apps Script 中新增方式 |
   |---|---|
   | `Code.gs` | 取代預設的 程式碼.gs |
   | `Logic.gs`、`Content.gs` | ＋ → 指令碼 |
   | `Index.html` | ＋ → HTML（名稱打 `Index`） |
   | `appsscript.json` | 專案設定 → 勾「在編輯器中顯示 appsscript.json」→ 貼上 |
4. **專案設定 → 指令碼屬性**新增（依上表填台灣或美國的值）：
   - `NOTION_TOKEN` = A-2 的 Secret
   - `NOTION_ATTEMPTS_DB` = `42a91b134c4381a0b063cc74af1b94be`
   - `NOTION_LEARNERS_DB` = `42a91b134c4381de816cd154c5b43c70`
   - `REGION` = `台灣` 或 `美國`
   - `ALLOWED_DOMAINS` = `asiaycm.com` 或 `n-vyron.com`
5. 回到試算表，重新整理 → 選單「訓練平台」：
   - **1. 初始化工作表**（第一次會要求授權，按允許）
   - **2. 測試 Notion 連線**（兩個資料庫都要顯示「連線成功」）
   - **3. 安裝自動重試**（Notion 暫時失敗時，每 10 分鐘自動補送）
6. 受訓名單：**目前不限制**，Roster 工作表留空即可（網域內所有人都能進入，第一次自己填姓名）。之後決定名單時，在 Roster 填 `Email | 姓名 | 區域 | 期末加考次數`，就只有名單內的人能進入。

## C. 發布網站
1. Apps Script 右上 **部署 → 新增部署作業 → 網頁應用程式**
   - 執行身分：**我**
   - 誰可以存取：**（該網域）中的所有使用者**
2. 複製網址，自己先完整走一次，再發給業務

## D. 上線前檢查（台灣、美國各走一次）
- [ ] 第 1 關 YouTube 影片能播放；看到 90% 後測驗按鈕才亮
- [ ] 用另一個網域的帳號開啟，會被擋下（例如用 asiaycm.com 開美國網址）
- [ ] 交卷後 Notion「成績紀錄」多一列，「區域」正確；「業務合格總覽」出現你的名字
- [ ] 試算表 Attempts 的「Notion同步」欄位是 `OK`
- [ ] 用手機開一次

## 考試規則（目前設定）
- 關卡測驗、模擬考、期末考：**都要 100 分**，沒有次數上限
- 期末考沒過：要**先再考一次模擬考並拿到 100 分**才能重考（防止反覆猜答案）。不要這條規則的話，把 `content/course.json` 的 `retakeRequiresMock` 改成 `false`
- 期末考限時 15 分鐘，**逾時交卷就算全對也不算通過**
- Notion「業務合格總覽」會記錄模擬考次數、期末考次數，可以看出每個人考了幾次才拿到 100 分

## 常見狀況
| 狀況 | 處理 |
|---|---|
| 影片顯示「無法嵌入」 | 平台會自動改成「在 YouTube 開啟＋停留計時」。請確認影片有打開「允許嵌入」 |
| Notion同步 顯示 `ERR` | 多半是整合沒加進頁面（A-3）或欄位被改名。修好後按「立即同步未送出的成績」 |
| 開啟時顯示「僅限 xxx 帳號使用」 | 用錯網址，或用私人 Gmail 登入。請改用公司帳號 |
| 改題目 | 改 `content/course.json` → `node build.mjs` → 兩份部署都重新貼上 `Content.gs` → **部署 → 管理部署作業 → 編輯 → 新版本** |
