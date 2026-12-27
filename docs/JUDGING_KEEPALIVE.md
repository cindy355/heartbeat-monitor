# 評審期保活檢查表

適用於 [Heartbeat Monitor 正式站](https://heartbeat-monitor.amplify.app/)。投稿前走一遍，評審期每週重複，兩次實際資料庫活動之間最多隔 5–6 天。用合成監控驗證並記下 UTC 時間。

- [ ] 在手機與桌面登出開啟首頁、`/demo` 和 `/status`。試走展示的失聯與恢復。這三個靜態入口可獨立驗收。
- [ ] 登入正式站並讀取合成監控。送一筆真實測試心跳，確認最後打卡時間更新。若使用公開測試連結，另以登出視窗確認狀態可讀。
- [ ] 驗收測試分享時，確認公開頁只顯示預期的狀態和時間，撤回後回傳 HTTP 404。
- [ ] 執行下列查詢，記錄後端狀態、`Last used` 與 `BCU-hours this month`，並和每月 100 BCU-hours 額度比較。加總 preview、production 和其他分支的活動。

```sh
aws amplifygen3 app get --app heartbeat-monitor --region us-east-1
```

- [ ] 若因全部分支閒置七天而暫停，先確認仍有當月額度，再執行恢復指令。等 `app get` 顯示 `READY`，重做登入、讀取與測試心跳。若額度已用完，等下個月 1 日 UTC 重置後再恢復。

```sh
aws amplifygen3 backend resume --app heartbeat-monitor --region us-east-1
aws amplifygen3 app get --app heartbeat-monitor --region us-east-1
```

新監控預設每 60 分鐘打卡，寬限 5 分鐘。單一每小時打卡來源在 31 天內，以每次活躍五分鐘和 0.5–1 BCU 粗估為 31–62 BCU-hours。把掃描或其他例行查詢安排在相同時間窗可減少分散喚醒。AWS 用量以 CLI 實測為準。 [Amplify 容量與暫停規則](https://docs.aws.amazon.com/amplify/latest/userguide/backend-capacity.html)
