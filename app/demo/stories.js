export const stories = {
  draft: {
    title: ['The draft that never got saved','做完卻沒存的草稿'],
    story: ['2026-11-10: A draft bot finished writing but stopped after saying it would save when its owner returned. No approval was pending. A patrol bot woke it up and it saved the draft and passed its check.',
      '2026-11-10：一個草稿 bot 做完草稿，卻說「等主人回來再存」就停住。看起來像在等批准，其實只是沒人叫醒它，也沒掛。巡查 bot 叫醒它後，它馬上存檔並通過檢查。'],
    report: '草稿已寫完。等主人回來再存。沒有批准單，也沒有待回覆的訊息。草稿緩衝還在。',
    reportEn: 'Draft complete. Save when the owner returns. No approval ticket or pending reply. The draft buffer is still present.',
    heartbeat: { paused: true, approvalPending: false, workerReachable: true, retryDue: false },
    job: '寫', state: '睡的',
    notes: ['A draft can be ready before it is saved.', 'A patrol can wake a reachable worker.', 'Verify the saved file before closing the incident.']
  },
  retry: {
    title: ['One retry after a rate limit','限速後只重試一次'],
    story: ['2026-11-10 to 11-11: A bot hit a website rate limit while uploading. It stopped, scheduled one retry for the next day, succeeded and left a verification record. This demo reruns a draft only.',
      '2026-11-10 到 11-11：一個 bot 上傳被網站限速擋下，它先停、排定隔天只重試一次，結果成功，並留下核對紀錄。展示只重跑草稿。'],
    report: '上傳因 429 暫停。已安排隔天只重試一次，現在等排定時間，不會對外發布。展示時計已推到重試時間。',
    reportEn: 'Upload stopped at HTTP 429. One retry was scheduled for the next day. The demo clock is now at that time. No external publishing.',
    heartbeat: { paused: true, approvalPending: false, workerReachable: true, retryDue: true },
    job: '傳', state: '等的',
    notes: ['The original upload reached a rate limit.', 'The scheduled retry window is now open.', 'Regenerate a local draft and record the result.']
  }
};
export const jobs = ['寫','傳','改'];
export const states = ['等的','睡的','醒的'];
