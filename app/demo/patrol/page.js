'use client';
import { useEffect, useRef, useState } from 'react';
import { stories } from '../stories.js';
import styles from '../demo.module.css';

const label = {
  '寫': 'Writing', '傳': 'Sending', '改': 'Editing',
  '等的': 'Waiting', '睡的': 'Sleeping', '醒的': 'Working'
};
const toolLabel = {
  read_report: 'Read last report／讀最後回報', read_heartbeat: 'Check heartbeat／查心跳',
  classify: 'Classify work and state／分開標記工作與狀態', wake: 'Wake worker／叫醒 bot',
  request_approval: 'Request approval／請求批准', rerun_draft: 'Rerun draft／重跑草稿'
};

function resultText(event) {
  if (!event.ok) return 'Blocked or failed／已擋下或失敗：' + event.reason;
  if (event.tool === 'read_report') return [event.reportEn, event.report].filter(Boolean).join('／');
  if (event.tool === 'read_heartbeat') return event.workerReachable
    ? (event.retryDue
      ? 'Worker reachable and retry window open.／bot 仍可回應，已到排定的重試時間。'
      : 'Heartbeats paused for the demo. Worker reachable.／示範心跳已停止，但 bot 仍可回應。')
    : 'No worker response.／bot 無回應。';
  if (event.tool === 'classify') return event.lost
    ? 'Loss of contact suspected.／另有失聯跡象。'
    : 'No evidence of a crash.／沒有掛掉的證據。';
  if (event.tool === 'wake') return 'Worker awake, draft buffer reachable.／bot 已叫醒，可以讀到草稿。';
  if (event.tool === 'request_approval') return 'Waiting for the viewer.／等觀眾批准。';
  return 'Draft saved and SHA-256 verified.／草稿已存檔並核對。';
}

export default function Demo() {
  const [scene, setScene] = useState('draft');
  const [mode, setMode] = useState('');
  const [events, setEvents] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  useEffect(() => {
    fetch('/api/demo', { cache: 'no-store' }).then(r => r.json()).then(v => setMode(v.mode ?? 'disabled'))
      .catch(() => setMode('disabled'));
  }, []);
  const approval = events.findLast(e => e.type === 'approval_required');
  const approved = events.some(e => e.type === 'approved');
  const verdict = events.findLast(e => e.type === 'result' && e.tool === 'classify' && e.ok);
  const draft = events.findLast(e => e.type === 'result' && e.status === 'saved_and_verified');
  const woke = events.some(e => e.type === 'result' && e.tool === 'wake' && e.ok);
  const latest = !draft && woke ? '醒的' : verdict?.state;

  async function send(body) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    if (body.action === 'start') setEvents([]);
    try {
      const response = await fetch('/api/demo', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
      });
      if (!response.ok) throw new Error((await response.json()).error);
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += value;
        let split;
        while ((split = pending.indexOf('\n')) >= 0) {
          const event = JSON.parse(pending.slice(0, split));
          pending = pending.slice(split + 1);
          setEvents(list => [...list, event]);
        }
      }
    } catch (problem) { setError(problem.message); }
    finally { lock.current = false; setBusy(false); }
  }

  return <main className={styles.shell}>
    <a href="/demo">← 心跳展示</a>
    <header className={styles.hero}>
      <span>AGENT PATROL / 本機展示</span>
      <h1>Wake the unfinished work.</h1>
      <p>Find the stalled bot, approve one safe action, and verify a new draft.／找出停住的 bot，批准一次安全處置，再核對新的草稿。</p>
      <strong>Fixed rules and real local tools／固定規則與本機工具</strong>
    </header>
    <div className={styles.grid}>
      <section className={styles.panel}>
        <h2>Incident / 情境</h2>
        <label>Choose a story／選故事 <select value={scene} disabled={busy} onChange={e => {
          setScene(e.target.value); setEvents([]); setError('');
        }}>
          {Object.entries(stories).map(([key, item]) => <option key={key} value={key}>{item.title.join('／')}</option>)}
        </select></label>
        <p lang="en">{stories[scene].story[0]}</p><p>{stories[scene].story[1]}</p>
        {scene === 'retry' && <p>Demo clock advances to the scheduled retry.／示範時間推進到排定的重試時間。</p>}
        <button disabled={busy || mode !== 'offline'} onClick={() => send({ action: 'start', scene })}>
          Stop demo heartbeat／停止示範心跳
        </button>
        {verdict && <div className={styles.tags}>
          <span>Work／工作：{label[verdict.job]} · {verdict.job}</span>
          <span>{draft ? 'Prior state／處置前狀態' : 'State／狀態'}：{label[latest]} · {latest}</span>
        </div>}
        {draft && <p>Work completed／草稿工作已完成（完成是結果）。</p>}
        {approval && !approved && <button disabled={busy} onClick={() => send({
          action: 'approve', runId: approval.runId, ticket: approval.ticket
        })}>Approve one local draft rerun／批准一次本機重跑</button>}
        <p aria-live="polite">{busy ? 'Working…／進行中…' : error}</p>
      </section>
      <section className={styles.panel}>
        <h2>Live audit / 即時稽核</h2>
        {!events.length && <p>Tool choices and results will appear here.／工具選擇與結果會出現在這裡。</p>}
        <ol className={styles.log} aria-live="polite">
          {events.map((event, i) => <li key={i}>
            <time>{event.time ? new Date(event.time).toLocaleTimeString() : '—'}</time>{' '}
            {event.type === 'tool' ? <><b>{toolLabel[event.tool] ?? event.tool}</b><p>{event.whyEn}<br />{event.whyZh}</p></>
              : event.type === 'result' ? <><b>{resultText(event)}</b>{event.job && <div className={styles.tags}>
                <span>Work／工作：{label[event.job]} · {event.job}</span><span>State／狀態：{label[event.state]} · {event.state}</span>
              </div>}</> : event.type === 'approved' ? 'Approved by local demo viewer／本機展示觀眾已批准'
                : event.type === 'approval_required' ? 'Approval requested／已請求批准'
                : event.type === 'started' ? 'Heartbeat stopped in demo／示範心跳已停止'
                : event.type === 'done' ? 'Run finished／執行結束' : event.reason}
          </li>)}
        </ol>
      </section>
    </div>
    {draft && <section className={styles.panel}><h2>Verified draft／已核對草稿</h2>
      <p>File／檔名：{draft.file}</p><p>SHA-256：<code>{draft.sha256}</code></p><pre>{draft.draft}</pre>
    </section>}
  </main>;
}
