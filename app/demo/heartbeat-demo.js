'use client';

import { useEffect, useState } from 'react';
import { BilingualAlert } from '../monitor-inbox.js';
import { recoveryAdvice } from '../../backend/alarm/alert-message.mjs';
import { dateTime } from '../language.mjs';
import { PageHeader, useLanguage } from '../language-ui.js';
import styles from '../dashboard.module.css';

const description = {
  waiting: ['等待批准', 'Waiting for approval', '助理運作正常，需要你批准。', 'The agent is running normally but needs your approval.'],
  stopped: ['助理停止打卡', 'The agent stopped checking in', '還沒收到新的打卡。期限未到，畫面保留最後一次已知狀態。', "No new check-in yet. The deadline hasn't passed, so the last known status is still shown."],
  offline: ['失聯警報', 'Timeout alert', '超過期限仍沒有收到打卡，請查看助理最近一次執行。', 'The deadline has passed without a check-in. Review the agent’s last run.'],
  recovered: ['已恢復打卡', 'Check-ins resumed', ...recoveryAdvice('running')]
};

const time = seconds => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');

export function HeartbeatDemo({ steps, duration }) {
  const { language, t } = useLanguage();
  const agentName = t('訂單摘要助理', 'Order summary agent');
  const [started, setStarted] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const finished = elapsed >= duration;
  useEffect(() => {
    if (started === null || finished) return;
    const tick = () => setElapsed(Math.min(duration, Math.floor((performance.now() - started) / 1000)));
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [started, duration, finished]);

  const visible = started === null ? [] : steps.filter(step => step.at <= elapsed);
  const current = visible.at(-1);
  const date = timestamp => dateTime(language, timestamp, 'UTC') + ' UTC';

  return <main className={styles.page}>
    <PageHeader title={t('45 秒展示', '45-second demo')}
      links={[['/', t('監控首頁', 'Home')], ['/status', t('公開狀態範例', 'Sample status page')]]} />
    <section className={current ? styles.demoControls : styles.hero}>
      {!current && <>
        <h2>{t('助理靜默停擺時，你會看到什麼？', 'What happens when an agent stops checking in?')}</h2>
        <p>{t('這是時間壓縮的模擬，播放約 45 秒。你會看到訂單摘要助理等待批准、停止打卡，然後恢復。',
          'This time-compressed simulation takes about 45 seconds to play. Watch an order summary agent wait for approval, stop checking in, and recover.')}</p>
      </>}
      {current && <p className={styles.demoMode}>{t('時間壓縮的模擬', 'Time-compressed simulation')}</p>}
      <div className={styles.nav}>
        <button type="button" className={styles.primary} disabled={started !== null && elapsed < duration} onClick={() => {
          setElapsed(0);
          setStarted(performance.now());
        }}>{finished ? t('再跑一次', 'Run again') : current ? t('播放中', 'Playing')
          : t('模擬失聯與恢復', 'Simulate a missed check-in and recovery')}</button>
        {started !== null && elapsed < duration &&
          <button type="button" onClick={() => setElapsed(duration)}>{t('快轉至完成', 'Skip to the end')}</button>}
      </div>
    </section>
    {current && <section aria-labelledby="timeline">
      <div className={styles.demoStatus} data-state={current.state}>
        <h2 id="timeline">{t('事件時間軸', 'Event timeline')}</h2>
        <p role="status" className={styles.demoLatest}>
          {t('最新事件', 'Latest event')}{' · '}
          <a href={'#demo-' + current.stage}>{t(...description[current.stage].slice(0, 2))}</a>
        </p>
        <dl className={styles.demoClocks}>
          <div><dt>{t('播放時間', 'Playback time')}</dt>
            <dd data-playback-seconds={elapsed}>{time(elapsed)} / {time(duration)}</dd></div>
          <div><dt>{t('最新事件模擬時間', 'Latest simulated event time')}</dt>
            <dd><time dateTime={new Date(current.simulatedAt).toISOString()}>{date(current.simulatedAt)}</time></dd></div>
        </dl>
      </div>
      <ol className={styles.timeline} reversed>
        {visible.toReversed().map(step => {
          const [zh, en, zhDetail, enDetail] = description[step.stage];
          return <li className={styles.monitor} data-state={step.state} key={step.stage} id={'demo-' + step.stage}>
            <div className={styles.monitorHead}>
              <h3>{t(zh, en)}</h3>
              <span className={styles.badge}>{t('播放', 'Playback')} {time(step.at)}</span>
            </div>
            <p className={styles.description}>{t(zhDetail, enDetail)}</p>
            <p className={styles.description}>{t('模擬時間', 'Simulated time')}{' '}
              <time dateTime={new Date(step.simulatedAt).toISOString()}>{date(step.simulatedAt)}</time></p>
            {step.messages.map(message => <BilingualAlert key={message.kind} name={agentName}
              event={message.event} showPrimary timeZone="UTC" />)}
          </li>;
        })}
      </ol>
    </section>}

  </main>;
}
