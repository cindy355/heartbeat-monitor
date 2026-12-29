import { reportLabels } from './monitor-state.mjs';

export function alertParts(monitor, event, formatTime = (_, value) => new Date(value).toISOString()) {
  const name = monitor.name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
  const elapsed = event.seconds < 60 ? [event.seconds + ' 秒', event.seconds + ' sec']
    : [Math.floor(event.seconds / 60) + ' 分鐘', Math.floor(event.seconds / 60) + ' min'];
  const last = event.lastPing == null ? ['尚未打卡', 'Never checked in']
    : ['zh-Hant', 'en'].map(language => formatTime(language, event.lastPing));
  const report = reportLabels[event.report] ?? ['原因未知，沒有狀態回報。', 'Cause unknown. No status report.'];
  const evidence = event.reason === 'waiting_expired'
    ? ['已超過人工等待上限。', 'The human-wait limit expired.']
    : event.lastPing == null ? ['已超過首次打卡門檻。', 'The first check-in deadline passed.']
      : ['最後打卡後已超過失聯門檻。', 'The last check-in is older than the timeout.'];
  const offline = event.kind === 'offline';
  const waiting = event.kind === 'waiting';
  const title = offline ? ['失聯警報', 'Timeout alert'] : waiting ? ['人工等待提醒', 'Human action needed']
    : ['已恢復', 'Recovered'];
  const happened = offline ? [`打卡空窗 ${elapsed[0]}。`, `Time without a check-in: ${elapsed[1]}.`]
    : [`已收到打卡。打卡前空窗 ${elapsed[0]}。`, `Check-in received after a gap of ${elapsed[1]}.`];
  const decision = offline ? evidence : waiting ? ['心跳仍正常，bot 已回報在等人工。', 'The bot checked in and reported a human dependency.']
    : ['已收到可解除這次失聯的打卡。', 'A new check-in cleared the timeout.'];
  const action = event.reason === 'waiting_expired'
    ? ['查看待批准或待處理的工作。完成後確認 bot 回報正在運行。', 'Review the pending approval or task. After acting, confirm the bot reports running.']
    : offline ? ['查看 bot 的排程和最近一筆執行紀錄。確認它能再次打卡。', 'Check the bot’s schedule and latest run log. Confirm that it can check in again.']
      : waiting ? ['打開 bot 的工作清單，確認並處理待批准或待辦項目。', 'Open the bot’s work queue and review the pending approval or task.']
        : ['打開儀表板確認已恢復打卡。若仍在等人工，處理待辦項目。', 'Check the dashboard for the new check-in. If it is still waiting, review the pending task.'];
  return [
    { language: 'zh-Hant', title: title[0], name, text: [
      `Bot：${name}`, `發生了什麼：${happened[0]}`, `最後打卡：${last[0]}`, `最後回報：${report[0]}`,
      `判斷：${title[0]}。${decision[0]}`, `你該做什麼：${action[0]}`
    ].join('\n') },
    { language: 'en', title: title[1], name, text: [
      `Bot: ${name}`, `What happened: ${happened[1]}`, `Last check-in: ${last[1]}`, `Last report: ${report[1]}`,
      `Decision: ${title[1]}. ${decision[1]}`, `What to do: ${action[1]}`
    ].join('\n') }
  ];
}

export function alertMessage(monitor, event) {
  const [zh, en] = alertParts(monitor, event);
  return { subject: `${zh.title}｜${en.title}｜${zh.name}`, text: zh.text + '\n\n' + en.text };
}
