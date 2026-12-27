'use client';

import { useEffect, useState } from 'react';
import styles from '../dashboard.module.css';

const description = {
  waiting: ['正在等你批准', 'Waiting for your approval', '助理回報在等人批准，心跳正常。'],
  stopped: ['助理停止打卡', 'The agent went quiet', '尚在打卡期限內，畫面保留最後一次「等待人工」回報。'],
  offline: ['逾時，發出白話警報', 'Overdue · Plain-language alert', '超過期限仍沒有收到打卡，請查看最後一次執行。'],
  recovered: ['收到心跳，發出恢復通知', 'Recovered · Check-in received', '助理恢復打卡並回報正在運行。']
};

const time = seconds => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');

export function HeartbeatDemo({ steps }) {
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
    <header className={styles.header}>
      <h1>三分鐘心跳展示</h1>
      <nav className={styles.nav}><a href="/">監控首頁</a><a href="/status">公開狀態範例</a></nav>
    </header>
    <section className={styles.hero}>
      <h2>助理靜默停擺時，你會看到什麼？</h2>
      <p>看訂單摘要助理從等待批准、停止打卡，到發出警報並恢復。雙語通知會送進下方的示範收件匣。</p>
      <div className={styles.nav}>
        <button type="button" className={styles.primary} disabled={started !== null && elapsed < duration} onClick={() => {
          setElapsed(0);
          setStarted(performance.now());
        }}>{elapsed === duration ? '再跑一次' : '一鍵模擬掛掉與恢復'}</button>
        {started !== null && elapsed < duration &&
          <button type="button" onClick={() => setElapsed(duration)}>快轉至完成</button>}
      </div>
    </section>
    {current && <section aria-labelledby="timeline">
      <div className={styles.sectionHead}>
        <h2 id="timeline">事件時間軸</h2>
        <span>{time(elapsed)} / {time(duration)}</span>
      </div>
      <ol className={styles.timeline} aria-live="polite">
        {visible.map(step => {
          const [zh, en, detail] = description[step.stage];
          return <li className={styles.monitor} data-state={step.state} key={step.stage}>
            <div className={styles.monitorHead}><h3>{zh}</h3><span className={styles.badge}>{time(step.at)}</span></div>
            <p className={styles.english} lang="en">{en}</p>
            <p className={styles.description}>{detail}</p>
            {step.messages.map(message => <details className={styles.notice} open key={message.kind}>
              <summary>{message.subject}</summary>
              <pre>{message.text}</pre>
            </details>)}
          </li>;
        })}
      </ol>
    </section>}

  </main>;
}
