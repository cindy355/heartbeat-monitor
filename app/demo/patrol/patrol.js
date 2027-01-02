'use client';
import { useEffect, useRef, useState } from 'react';
import { stories } from '../stories.js';
import { PageHeader, useLanguage } from '../../language-ui.js';
import pageStyles from '../../dashboard.module.css';
import styles from '../demo.module.css';

const label = {
  '寫': 'Writing', '傳': 'Sending', '改': 'Editing',
  '等的': 'Waiting', '睡的': 'Sleeping', '醒的': 'Working'
};
const toolLabel = t => ({
  read_report: t('讀最後回報', 'Read last report'), read_heartbeat: t('查心跳', 'Check heartbeat'),
  classify: t('分開標記工作與狀態', 'Classify work and state'), wake: t('喚醒助理', 'Wake agent'),
  request_approval: t('請求批准', 'Request approval'), rerun_draft: t('重跑草稿', 'Rerun draft')
});

function resultText(event, t) {
  if (!event.ok) return t('操作已擋下或失敗。', 'The action was blocked or failed.');
  if (event.tool === 'read_report') return t(event.report, event.reportEn);
  if (event.tool === 'read_heartbeat') return event.workerReachable
    ? (event.retryDue
      ? t('助理仍可回應，已到排定的重試時間。', 'The agent is reachable and its retry window is open.')
      : t('示範已停止打卡，助理仍可回應。', 'Check-ins are paused for the demo. The agent is reachable.'))
    : t('助理無回應。', 'The agent did not respond.');
  if (event.tool === 'classify') return event.lost
    ? t('另有失聯跡象。', 'Loss of contact suspected.')
    : t('沒有掛掉的證據。', 'No evidence of a crash.');
  if (event.tool === 'wake') return t('助理已喚醒，可以讀到草稿。', 'The agent is awake and the draft is available.');
  if (event.tool === 'request_approval') return t('等觀眾批准。', 'Waiting for the viewer.');
  return t('草稿已存檔並核對。', 'Draft saved and SHA-256 verified.');
}

export default function Demo() {
  const { language, t } = useLanguage();
  const storyLanguage = language === 'en' ? 0 : 1;
  const [scene, setScene] = useState('draft');
  const [mode, setMode] = useState('');
  const [events, setEvents] = useState([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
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
    setFailed(false);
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
    } catch { setFailed(true); }
    finally { lock.current = false; setBusy(false); }
  }

  return <main className={pageStyles.page}>
    <PageHeader title={t('助理巡檢展示', 'Agent patrol demo')} links={[['/demo', t('45 秒展示', '45-second demo')]]} />
    <header className={styles.hero}>
      <h2>{t('找出未完成的工作', 'Wake the unfinished work.')}</h2>
      <p>{t('找出停住的助理，批准一次安全處置，再核對新的草稿。',
        'Find the stalled agent, approve one safe action, and verify a new draft.')}</p>
    </header>
    <div className={styles.grid}>
      <section className={styles.panel}>
        <h2>{t('情境', 'Incident')}</h2>
        <label>{t('選故事', 'Choose a story')} <select value={scene} disabled={busy} onChange={e => {
          setScene(e.target.value); setEvents([]); setFailed(false);
        }}>
          {Object.entries(stories).map(([key, item]) => <option key={key} value={key}>{item.title[storyLanguage]}</option>)}
        </select></label>
        <p>{stories[scene].story[storyLanguage]}</p>
        {scene === 'retry' && <p>{t('示範時間推進到排定的重試時間。', 'The demo clock advances to the scheduled retry.')}</p>}
        <button disabled={busy || mode !== 'offline'} onClick={() => send({ action: 'start', scene })}>
          {t('停止示範心跳', 'Stop demo heartbeat')}
        </button>
        {verdict && <div className={styles.tags}>
          <span>{t('工作', 'Work')}：{t(verdict.job, label[verdict.job])}</span>
          <span>{draft ? t('處置前狀態', 'Prior state') : t('狀態', 'State')}：{t(latest, label[latest])}</span>
        </div>}
        {draft && <p>{t('草稿工作已完成。', 'Draft completed.')}</p>}
        {approval && !approved && <button disabled={busy} onClick={() => send({
          action: 'approve', runId: approval.runId, ticket: approval.ticket
        })}>{t('批准一次本機重跑', 'Approve one local draft rerun')}</button>}
        <p aria-live="polite">{busy ? t('進行中…', 'Working…') : failed && t('無法執行展示，請稍後再試。', 'The demo could not run. Try again in a moment.')}</p>
      </section>
      <section className={styles.panel}>
        <h2>{t('即時稽核', 'Live audit')}</h2>
        {!events.length && <p>{t('工具選擇與結果會出現在這裡。', 'Tool choices and results will appear here.')}</p>}
        <ol className={styles.log} aria-live="polite">
          {events.map((event, i) => <li key={i}>
            <time>{event.time ? new Date(event.time).toLocaleTimeString(language) : '—'}</time>{' '}
            {event.type === 'tool' ? <><b>{toolLabel(t)[event.tool] ?? event.tool}</b><p>{t(event.whyZh, event.whyEn)}</p></>
              : event.type === 'result' ? <><b>{resultText(event, t)}</b>{event.job && <div className={styles.tags}>
                <span>{t('工作', 'Work')}：{t(event.job, label[event.job])}</span><span>{t('狀態', 'State')}：{t(event.state, label[event.state])}</span>
              </div>}</> : event.type === 'approved' ? t('本機展示觀眾已批准', 'Approved by local demo viewer')
                : event.type === 'approval_required' ? t('已請求批准', 'Approval requested')
                : event.type === 'started' ? t('示範心跳已停止', 'Heartbeat stopped in demo')
                : event.type === 'done' ? t('執行結束', 'Run finished') : t('展示發生錯誤或已達執行限制。', 'The demo encountered an error or reached its run limit.')}
          </li>)}
        </ol>
      </section>
    </div>
    {draft && <section className={styles.panel}><h2>{t('已核對草稿', 'Verified draft')}</h2>
      <p>{t('檔名', 'File')}：{draft.file}</p><p>SHA-256：<code>{draft.sha256}</code></p><pre lang="en">{draft.draft}</pre>
    </section>}
  </main>;
}
