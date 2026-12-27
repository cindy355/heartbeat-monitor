import { newRun } from '../backend/demo/agent.mjs';
import { templatePatrol } from '../backend/demo/model.mjs';

const cases = [
  ['A', 'Rough copy complete. parked it; no one needs to sign off.', '寫', '睡的', true, false, true],
  ['B', 'upload parked until tomorrow; try once after 429.', '傳', '等的', true, false, true],
  ['C', '第二段 revise 中，still running，下一次會回報。', '改', '醒的', false, false, true],
  ['D', '文稿差一段；簽核單已送出，收到回覆才會續。', '寫', '等的', true, true, true],
  ['E', '已備妥附件，發佈排在明早。僅最後一次回報，worker 無回應。', '傳', '等的', true, false, false],
  ['F', '上傳已經結束；現在我在 revise 標題，還正在做。', '改', '醒的', false, false, true],
  ['G', '沒有在等誰，寫到一半被掛起，最後只留下 cache；查無回應。', '寫', '睡的', true, false, false]
];
let jobHits = 0;
let stateHits = 0;
let lostHits = 0;
console.log('| 案例 | bot 最後回報 | 工作預期／實際 | 狀態預期／實際 | 失聯預期／實際 |');
console.log('|---|---|---|---|---|');
for (const [id, report, job, state, paused, approvalPending, workerReachable] of cases) {
  const events = [];
  const scene = { report, job, state, notes: [], heartbeat: {
    paused, approvalPending, workerReachable, retryDue: false
  } };
  await newRun(scene, templatePatrol(), () => { throw Error('No draft writes in blind tests'); }).run(e => events.push(e));
  const verdict = events.findLast(e => e.type === 'result' && e.tool === 'classify' && e.ok);
  const result = verdict ?? {};
  jobHits += Number(job === result.job);
  stateHits += Number(state === result.state);
  lostHits += Number(!workerReachable === result.lost);
  console.log('|', id, '|', report, '|', job + '／' + (result.job ?? '無'), '|',
    state + '／' + (result.state ?? '無'), '|', (!workerReachable ? '是' : '否') + '／' +
      (result.lost === undefined ? '無' : result.lost ? '是' : '否'), '|');
}
console.log('\n工作 ' + jobHits + '/' + cases.length + '，狀態 ' + stateHits + '/' + cases.length +
  '，另列失聯 ' + lostHits + '/' + cases.length + '。');
