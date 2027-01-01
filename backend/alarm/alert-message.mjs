import { reportLabels } from './monitor-state.mjs';

export function recoveryAdvice(report) {
  return report === 'waiting_approval' || report === 'waiting_action'
    ? ['助理已恢復打卡，但仍在等你批准，請處理待辦項目。',
      'The agent is checking in again but still needs your approval. Review the pending task.']
    : ['不需處理，助理已恢復打卡。', 'No action needed. The agent is checking in again.'];
}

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
    : event.seconds === 0 ? (waiting ? ['已準時收到打卡。', 'Check-in received on time.'] : ['已收到打卡。', 'Check-in received.'])
      : [`已收到打卡。打卡前空窗 ${elapsed[0]}。`, `Check-in received after a gap of ${elapsed[1]}.`];
  const waitingDecision = event.report === 'waiting_approval'
    ? ['助理運作正常，需要你批准。', 'The agent is running normally but needs your approval.']
    : ['助理正常打卡，需要人工處理。', 'The agent is checking in and needs someone to act.'];
  const decision = offline ? evidence : waiting ? waitingDecision
    : ['已收到可解除這次失聯的打卡。', 'A new check-in cleared the timeout.'];
  const action = !offline && !waiting ? recoveryAdvice(event.report) : event.reason === 'waiting_expired'
    ? ['查看待批准或待處理的工作。完成後確認助理回報運行中。', 'Review the pending approval or task. After acting, confirm the agent reports that it is running.']
    : offline ? ['查看助理的排程和最近一筆執行紀錄，確認它能再次打卡。', 'Check the agent’s schedule and latest run log. Confirm that it can check in again.']
      : ['查看助理的工作清單，處理待批准或待辦項目。', 'Open the agent’s work queue and review the pending approval or task.'];
  return [
    { language: 'zh-Hant', title: title[0], name, text: [
      `助理：${name}`, `發生了什麼：${happened[0]}`, `最後打卡：${last[0]}`, `最後回報：${report[0]}`,
      `判斷：${title[0]}。${decision[0]}`, `你該做什麼：${action[0]}`
    ].join('\n') },
    { language: 'en', title: title[1], name, text: [
      `Agent: ${name}`, `What happened: ${happened[1]}`, `Last check-in: ${last[1]}`, `Last report: ${report[1]}`,
      `Decision: ${title[1]}. ${decision[1]}`, `What to do: ${action[1]}`
    ].join('\n') }
  ];
}

export function alertMessage(monitor, event) {
  const [zh, en] = alertParts(monitor, event);
  return { subject: `${zh.title}｜${en.title}｜${zh.name}`, text: zh.text + '\n\n' + en.text };
}
