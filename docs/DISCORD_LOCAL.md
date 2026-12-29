# Discord 本機驗收

## 資料來源與開關

- 一般監控仍讀寫 PostgreSQL。只有擁有者逐筆選擇啟用時，監控才經過 `discord_pending` 切換到 DynamoDB。準備期間舊 URL 暫時不打卡。排程備妥、確認啟用後，儀表板會提供直接打到 Lambda 的新 URL，請更新 agent 使用的網址。
- 打卡、到期判定、站內警報事件與 Discord 待送狀態都更新同一筆 DynamoDB 資料。失聯與恢復在單筆條件寫入內處理。儀表板和公開狀態頁從來源標記查同一份狀態。Discord webhook 故障不會使打卡或站內警報失敗。
- 登入後在監控的「打卡與通知設定」展開 Discord。從 Discord 頻道設定的「整合」自行建立 Webhook，貼到畫面上的密碼欄位，按「儲存並準備啟用」，再按「確認排程並啟用」。若仍處於準備狀態，可稍候重試確認。看到遮蔽網址與「已啟用」後，更新 agent 的打卡網址並按「傳送測試」。限制每監控一個目的地、每分鐘一個測試、滾動 24 小時最多五個。不要在聊天、命令參數或截圖填寫真實 Webhook。
- 「停用並刪除 webhook」清除加密網址及待送工作，DynamoDB 繼續負責打卡和站內警報。在「退回站內模式並更新打卡網址」可逐筆停用 DynamoDB、將最後打卡和狀態帶回 PostgreSQL，並更新打卡 token。請將舊 agent 設定改為畫面新顯示的網址。若中途失敗，可在轉換中狀態重試。歷史事件留在原本的資料來源；切換後的收件匣顯示新來源。
- 全站維護時先逐筆退回仍活躍的 DynamoDB 監控，再移除伺服器端 `HEARTBEAT_DISCORD_URL` 和 `HEARTBEAT_DISCORD_CONTROL_SECRET`，並停止 Discord Lambda 資源。只是移除這兩個應用程式變數會隱藏介面，但無法停止已存在的排程與傳送。

## 中斷與失敗

| 中斷 | 本機測試驗證的修復方式 |
| --- | --- |
| DynamoDB 寫入後、建立新排程前 | 重送 stream 記錄後以最新 generation 補排程。舊排程觸發也會做同樣的修復。 |
| 新排程建立後、取消舊排程前 | 已建立的穩定排程 ID 可重用；處理器會再取消舊排程。 |
| 舊排程取消後、寫回新排程 ID 前 | 重播後核對既有新排程，取消不存在的舊排程可安全重跑。 |
| 失聯或恢復寫入後、發送前 | 待送與狀態已原子寫入，重播可繼續處理。 |
| Discord 收到後、結果寫回前 | 不重送。依 90 秒工作期限喚醒後顯示「結果待查」。程序若在持久化 claim 後、真正送出前死亡，也保守歸入此類。 |

正常到期依 Scheduler 約一分鐘的時間精度，再加 Lambda 執行與網路時間。明確 429 依回覆時間重試，最多三次發送嘗試；超過五分鐘的服務端重試要求另列為達上限，避免提早重試。連線逾時、5xx 和回覆不明都保留待查。已收到的 HTTP 請求在停用當下可能仍在傳送中；停用後的下一次發送會重新驗證目的地。

Streams 每次一筆，最多重試三次及 15 分鐘記錄年齡。超過限制送到 SQS。告警排程交付 Lambda 和 Lambda 非同步執行各有獨立重試上限。耗盡重試時由維護者檢查 SQS，必要時從原始 stream 定位受影響的監控、用權限受限的 Lambda Invoke 對單筆 key 執行 reconcile。SQS 的 stream 失敗通知可能只有批次中繼資料，原始 stream 保留 24 小時。長時間服務中斷或 DLQ 待人工處理時沒有固定恢復時間。

## 31 天用量估算

| 工作 | Amplify | 其他數量 |
| --- | --- | --- |
| 10 個每小時打卡、均勻錯開的 DynamoDB 監控 | **0 BCU-hours**；工作路徑未呼叫 Amplify | 7,440 次打卡、約 15,000 次狀態寫入和 22,000 次狀態讀取、約 15,000 筆 stream 記錄、14,880 次排程建立與取消。正常打卡時不會有到期 Scheduler invocation。 |
| 一個儀表板每日 24 小時，持續 31 天 | 約 **31–62 BCU-hours**。每小時更新一次簽名檢視憑證，需要 Auth token、擁有權查詢與儀表板 RPC。 | 約 44,640 次每分鐘檢視，最多 446,400 次 DynamoDB 讀取。隱藏分頁暫停，回到可見時先更新 DynamoDB 快速路徑。 |
| 一般登入與瀏覽，另外 60 個彼此獨立的五分鐘視窗 | 約 **2.5–5 BCU-hours** | 包含登入、手動重整、公開狀態頁及其他零星操作。 |
| 每月 20 次失聯與 20 次恢復，另預留 120 次補償工作 | **0 BCU-hours** | 工作從 DynamoDB Streams 和單次排程啟動，不對 PostgreSQL 做定期補查。 |

合計約 **33.5–67 BCU-hours**，前提是指定負載和獨立的登入／瀏覽假設成立。舊版監控仍會使用 PostgreSQL，preview、舊版監控和額外使用者流量共用額度。若登入或手動整頁重整增加，要用 AWS BCU 實測重新校驗。純 DynamoDB 檢視不呼叫 `auth.getSession()`、`auth.token()` 或 Data API。能讀狀態的伺服器簽名檢視憑證最多有效一小時，在登出或帳號撤權後可能持續到期。憑證只允許讀簽發當時的監控，不能修改設定。

DynamoDB template 固定 20 RCU／20 WCU，需確認仍在帳戶共享的 25 RCU／25 WCU 免費量內。DynamoDB Streams 由標準 Lambda 消費時 GetRecords 不計費。估計 Lambda 少於 50 萬次調用，以 128 MiB、平均 1 秒估約 62,500 GB-s，低於每月 100 萬次及 40 萬 GB-s 免費量。Scheduler 免費量為每月 1,400 萬次 invocation；SQS 失敗佇列和 CloudWatch 只保留少量工作資訊與短期日誌。在共享免費額度與帳戶資格足夠時估自付 US$0。未部署任何資源，也沒有 AWS 費用實測。

[Amplify 容量與計價](https://aws.amazon.com/amplify/pricing/) · [DynamoDB 與 Streams](https://aws.amazon.com/dynamodb/pricing/) · [Lambda](https://aws.amazon.com/lambda/pricing/) · [EventBridge](https://aws.amazon.com/eventbridge/pricing/)

## 驗證界線

`npm run qa` 使用 Amplify 本機 PostgreSQL、DynamoDB Local、模擬 stream、排程和 Discord 接收端。線上 Lambda／Scheduler／Streams 設定、SQS 投遞及真實 Discord 尚待驗證。Function URL 在網路上可達，應用層要求私有打卡 token 或伺服器控制密鑰。加密金鑰須從伺服器祕密設定提供。
