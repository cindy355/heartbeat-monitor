'use client';

import { useEffect, useState } from 'react';
import { BilingualAlert } from '../monitor-inbox.js';
import { PageHeader, useLanguage } from '../language-ui.js';
import styles from '../dashboard.module.css';

const description = {
  waiting: ['正在等你批准', 'Waiting for your approval', '助理回報在等人批准，心跳正常。', 'The agent is still checking in and says it is waiting for approval.'],
  stopped: ['助理停止打卡', 'The agent went quiet', '尚在打卡期限內，畫面保留最後一次「等待人工」回報。', 'The deadline has yet to pass, so the last report still shows the agent waiting for approval.'],
  offline: ['逾時，發出白話警報', 'Overdue · Plain-language alert', '超過期限仍沒有收到打卡，請查看最後一次執行。', 'The deadline has passed without a check-in. Review the agent’s last run.'],
  recovered: ['收到心跳，發出恢復通知', 'Recovered · Check-in received', '助理恢復打卡並回報正在運行。', 'The agent checks in again and reports that it is running.']
};

const time = seconds => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');

export function HeartbeatDemo({ steps }) {
  const { t } = useLanguage();
  const agentName = t('訂單摘要助理', 'Order summary agent');
  const [started, setStarted] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const duration = steps.at(-1).at;

  const finished = elapsed >= duration;
  useEffect(() => {
    if (started === null || finished) return;
    const tick = () => setElapsed(Math.min(duration, Math.floor((performance.now() - started) / 1000)));
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [started, duration, finished]);

  const visible = started === null ? [] : steps.filter(step => step.at <= elapsed);
  const current = visible.at(-1);

  return <main className={styles.page}>
    <PageHeader title={t('三分鐘心跳展示', '3-minute heartbeat demo')}
      links={[['/', t('監控首頁', 'Home')], ['/status', t('公開狀態範例', 'Sample status page')]]} />
    <section className={styles.hero}>
      <h2>{t('助理靜默停擺時，你會看到什麼？', 'What happens when an agent stops checking in?')}</h2>
      <p>{t('看訂單摘要助理從等待批准、停止打卡，到發出警報並恢復。雙語通知會顯示在下方。',
        'Watch an order summary agent wait for approval, go quiet, and recover. Bilingual alerts appear in the timeline below.')}</p>
      <div className={styles.nav}>
        <button type="button" className={styles.primary} disabled={started !== null && elapsed < duration} onClick={() => {
          setElapsed(0);
          setStarted(performance.now());
        }}>{elapsed === duration ? t('再跑一次', 'Run again') : t('一鍵模擬掛掉與恢復', 'Simulate a missed check-in and recovery')}</button>
        {started !== null && elapsed < duration &&
          <button type="button" onClick={() => setElapsed(duration)}>{t('快轉至完成', 'Skip to the end')}</button>}
      </div>
    </section>
    {current && <section aria-labelledby="timeline">
      <div className={styles.sectionHead}>
        <h2 id="timeline">{t('事件時間軸', 'Event timeline')}</h2>
        <span>{time(elapsed)} / {time(duration)}</span>
      </div>
      <ol className={styles.timeline} aria-live="polite">
        {visible.map(step => {
          const [zh, en, zhDetail, enDetail] = description[step.stage];
          return <li className={styles.monitor} data-state={step.state} key={step.stage}>
            <div className={styles.monitorHead}><h3>{t(zh, en)}</h3><span className={styles.badge}>{time(step.at)}</span></div>
            <p className={styles.description}>{t(zhDetail, enDetail)}</p>
            {step.messages.map(message => <BilingualAlert key={message.kind} name={agentName}
              event={message.event} open timeZone="UTC" />)}
          </li>;
        })}
      </ol>
    </section>}

  </main>;
}
