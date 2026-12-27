// Deterministic tool flow with fixed bilingual copy.
export function templatePatrol() {
  let n = 0;
  return async messages => {
    const result = name => messages.flatMap(m => m.content)
      .map(c => c.toolResult?.content?.[0]?.json).findLast(x => x?.tool === name && x.ok);
    const call = (name, whyEn, whyZh, args = {}) => ({
      role: 'assistant', content: [{ toolUse: { toolUseId: 'offline_' + ++n, name, input: { whyEn, whyZh, ...args } } }]
    });
    const report = result('read_report');
    if (!report) return call('read_report','Read where the worker stopped.','先看 bot 停在哪一步。');
    const hb = result('read_heartbeat');
    if (!hb) return call('read_heartbeat','Check whether the worker can still respond.','確認 bot 還能不能回應。');
    const text = report.report;
    const classification = result('classify');
    if (!classification) {
      const job = /上傳|upload|publish|send/i.test(text) ? '傳' : /改|edit|revise/i.test(text) ? '改' : '寫';
      const state = hb.approvalPending || /隔天|tomorrow|await|等回覆/i.test(text) ? '等的'
        : !hb.paused ? '醒的' : '睡的';
      return call('classify',
        hb.approvalPending ? 'There is an explicit approval request.' : 'Use the last report and heartbeat evidence.',
        hb.approvalPending ? '有明確的批准請求。' : '依最後回報和心跳證據分開標記。',
        { job, state, lost: !hb.workerReachable });
    }
    if (classification.job === '寫' && classification.state === '睡的' && hb.workerReachable && !result('wake')) {
      return call('wake','The draft buffer can be reached and no approver is pending.','草稿緩衝還在，也沒有等待批准。');
    }
    const approved = messages.some(m => m.content.some(c => c.text === 'SERVER: A human approved rerun_draft.'));
    const allowed = result('wake') || (classification.job === '傳' && hb.retryDue);
    if (approved && allowed && !result('rerun_draft')) {
      return call('rerun_draft','The viewer approved one local draft run.','觀眾已批准一次本機草稿重跑。');
    }
    if (allowed && !result('request_approval')) {
      return call('request_approval','Ask before generating a replacement draft.','先確認是否要重跑草稿。',{ action: 'rerun_draft' });
    }
    return { role: 'assistant', content: [{ text: 'Audit complete.' }] };
  };
}
