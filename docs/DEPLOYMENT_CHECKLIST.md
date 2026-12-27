# 部署前檢查清單

本清單記錄 Amplify Basic 的部署、用量監測與評審期間可用性驗證步驟。

## Amplify Gen 3 Basic

- [ ] 在 Amplify 主控台確認 Basic 與當月剩餘額度。用 `aws amplifygen3 app list` 核對帳戶與區域，再用 `aws amplifygen3 app get --app heartbeat-monitor` 查後端狀態、`Last used` 和 `BCU-hours this month`。
- [ ] 每個後端每月 100 BCU-hours，各分支共用。前端與資料庫有不同額度。後端無流量約五分鐘才休眠。新監控預設每 30 分鐘打卡、寬限五分鐘。以每次喚醒五分鐘、最低 0.5 BCU、31 天粗估，單一每 30 分鐘打卡的來源約 62 BCU-hours。分散的心跳、掃描、登入和公開狀態頁查詢可能增加用量。用量以實際帳戶為準。
- [ ] 站內展示和公開狀態範例為靜態頁，展示不會喚醒資料庫。共享真實狀態頁需查詢後端，瀏覽器不自動輪詢。一般環境先採人工檢查；如果另獲同意啟用掃描器，從每小時一次開始，將掃描與心跳集中在同一時間窗，減少分散喚醒。每小時掃描可增加接近一小時的通知延遲。避免同時啟用兩套警報路徑。
- [ ] 比對本機新版遷移，確認既有時序值維持原設定，新建預設為 30／5，驗證擁有者 RLS 與公開連結撤回。依 skill 的版本規範先在獲准的檢查環境驗證遷移。部署網址以 CLI 回報為準。檢查 SSR 使用 scoped 角色，`AMPLIFY_BACKEND_URL` 與 publishable key 可用，AWS 簽名存取留在伺服器端。
- [ ] 即時公開 email/掃描依賴需另外選定、授權並實地測試。本輪本機 Mailpit 與定時事件測試可重現；評審可在示範收件匣查看通知。若未驗證正式寄送，公開文案只承諾展示通知與即時狀態頁。附帶的 Lambda、DynamoDB、Scheduler 模板保留供本機測試與日後評估，禁止當成 Amplify Basic 額度的一部分部署。

[Amplify 費用及額度](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html) · [後端容量](https://docs.aws.amazon.com/amplify/latest/userguide/backend-capacity.html)

## CloudWatch Logs

- [ ] 在 production 套用下列封存策略。含憑證的打卡 URL 應避開 access/firewall 日誌，因此兩類交付採 0%；資料庫日誌採 1%。先核對現有用途。S3 交付設為 0%。部署後用 `logs-config get` 驗證。
- [ ] 用 AWS 主控台確認本 app 各 CloudWatch log group 和 retention。取官方或現場回報的精確 log group 名稱；可管理的日誌群組設三天，AWS 管理的群組驗證實際保留期。先調取樣再設保留，並在調整交付後重查。Amplify Gen 3 CLI 的 `logs-config` 設定取樣率，CloudWatch retention 需在 CloudWatch 設定。
- [ ] runtime/build 不能抽樣。應用程式只記必要錯誤，檢查日誌沒有打卡 token、Authorization、email 或原始 agent report。以當月 CloudWatch 用量追蹤 5 GB 共用額度（攝取、封存與 Logs Insights 查詢），必要時調低或關閉交付。三天保留主要降低封存用量，攝取仍取決於流量。

```sh
aws amplifygen3 logs-config edit --app heartbeat-monitor --env production --access-log-cwl-sampling-rate 0 --firewall-log-cwl-sampling-rate 0 --database-log-cwl-sampling-rate 1 --access-log-s3-sampling-rate 0 --firewall-log-s3-sampling-rate 0 --database-log-s3-sampling-rate 0
aws amplifygen3 logs-config get --app heartbeat-monitor --env production
aws logs put-retention-policy --log-group-name '<verified-log-group>' --retention-in-days 3
```

[Amplify 日誌](https://docs.aws.amazon.com/amplify/latest/userguide/using-access-logs.html) · [CloudWatch 設定指令](https://docs.aws.amazon.com/cli/latest/reference/logs/put-retention-policy.html)

## 評審期保活與驗收

- [ ] 開放前一天，用登出瀏覽器驗證首頁、`/demo` 全流程和 `/status`。每 5–6 天做一次實際登入並讀取測試監控，確認 `Last used` 更新、剩餘額度及公開連結可用。單純訪問靜態頁不能替後端保活。用真實合成監控做驗收時，將它與評審資料分開。
- [ ] Basic 後端全部分支閒置七天會暫停。若屬閒置且額度尚有餘裕，執行 `aws amplifygen3 backend resume --app heartbeat-monitor`，以 `aws amplifygen3 app get --app heartbeat-monitor` 等到狀態 `READY`，再測登入與公開真實狀態頁。若月額度已用完，等下月 UTC 重置。靜態示範可獨立驗證。
- [ ] 在手機與桌面各走一次新訪客路徑。確認未分享監控不會被匿名查到，公開頁無 email 和 token，撤回後即時 404。

[後端暫停與恢復](https://docs.aws.amazon.com/amplify/latest/userguide/backend-capacity.html)
