import { reportLabels } from '../backend/alarm/monitor-state.mjs';
import { dashboardStatus, heartbeatIntervalMinutes } from '../backend/alarm/status-view.mjs';
import styles from './dashboard.module.css';

const states = {
  offline: ['逾時／失聯', 'Overdue', '已達門檻，請查看最後一次回報。', 'A deadline passed. Check the last report.'],
  waiting: ['等待人工', 'Waiting for a person', '心跳正常，bot 已回報在等人工。', 'It is checking in and waiting for a person.'],
  sync: ['鬧鐘待同步', 'Alarm needs sync', '請同步鬧鐘以套用這筆設定。', 'Sync the alarm to apply these settings.'],
  unavailable: ['讀不到鬧鐘', 'Alarm unavailable', '請更新狀態以重新連線。', 'Refresh to try the alarm connection again.'],
  late: ['打卡遲到', 'Late', '已過預期打卡時間，仍在寬限內。', 'The expected check-in passed. Grace time remains.'],
  first: ['等待首次打卡', 'First check-in pending', '還沒有收到這個 bot 的第一次打卡。', 'This bot has yet to check in.'],
  running: ['運行中', 'Running', '最近的打卡仍在預期時間內。', 'The latest check-in is on time.']
};

const offlineDescriptions = {
  waiting_expired: ['人工等待已滿 24 小時，請查看待辦。', 'The 24-hour wait ended. Review the pending task.'],
  heartbeat_missing: ['最後一次打卡已超過門檻。', 'The last check-in is older than the timeout.'],
  first_ping_missing: ['超過門檻，仍未收到首次打卡。', 'The first check-in deadline passed.']
};

const order = Object.keys(states);
const optional = ['sync', 'unavailable', 'late'];
const dateTime = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23' });
const time = value => value == null ? '尚無' : dateTime.format(value);

function elapsed(ms) {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return seconds + ' 秒';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + ' 分鐘';
  return Math.floor(minutes / 60) + ' 小時 ' + minutes % 60 + ' 分鐘';
}

export function TimingFields({ interval = heartbeatIntervalMinutes, grace = 5 }) {
  return <div className={styles.fields}>
    <label>預期間隔（分鐘）<input name="interval" type="number" min="1" max="525600" defaultValue={interval} required /></label>
    <label>寬限（分鐘）<input name="grace" type="number" min="0" max="525600" defaultValue={grace} required /></label>
  </div>;
}

export function MonitorDashboard({ rows, now, alarmMode, busy, children, onRefresh, onSync, onSaveTiming, onEnableAlerts, onCopy, onShare }) {
  const monitors = rows.map(row => ({ row, ...dashboardStatus(row, alarmMode?.enabled, now) }));
  monitors.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  const counts = Object.fromEntries(order.map(status => [status, 0]));
  for (const { status } of monitors) counts[status]++;

  return <>
    <section aria-labelledby="monitor-summary">
      <div className={styles.sectionHead}>
        <div><h2 id="monitor-summary">狀態總覽</h2><p>{rows.length} 個 bot</p></div>
        <button type="button" disabled={busy} onClick={onRefresh}>更新狀態</button>
      </div>
      <ul className={styles.summary}>
        {order.filter(status => counts[status] || !optional.includes(status)).map(status =>
          <li data-state={status} key={status}>
            <strong>{counts[status]}</strong><span>{states[status][0]}</span>
            <span className={styles.english} lang="en">{states[status][1]}</span>
          </li>)}
      </ul>
    </section>
    {children}
    <section aria-labelledby="my-monitors">
      <div className={styles.sectionHead}><h2 id="my-monitors">我的監控</h2></div>
      {!rows.length && <p>目前沒有監控。</p>}
      <div className={styles.monitors}>
        {monitors.map(({ row, status, reason, dueAt, lastPing, expectedAt, report, waitUntil }) => {
          const [label, english, zhDetail, enDetail] = states[status];
          const [detail, detailEn] = offlineDescriptions[reason] ?? [zhDetail, enDetail];
          const [reportZh, reportEn] = reportLabels[report] ?? ['原因未知', 'Cause unknown'];
          const ping = new URL(alarmMode?.pingOrigin ? '/ping/' + row.ping_token : '/api/ping/' + row.ping_token,
            alarmMode?.pingOrigin ?? window.location.origin).href;
          return <article className={styles.monitor} data-state={status} key={row.id}>
            <div className={styles.monitorHead}>
              <h3>{row.name}</h3>
              <span className={styles.badge}>{label}<span lang="en">{english}</span></span>
            </div>
            <p className={styles.description}>{detail}<span className={styles.english} lang="en">{detailEn}</span></p>
            <dl className={styles.metrics}>
              <div><dt>最後打卡</dt><dd>{time(lastPing)}</dd></div>
              <div><dt>距逾時門檻</dt><dd>{dueAt == null ? '尚無資料' : now < dueAt ? '還有 ' + elapsed(dueAt - now)
                : now === dueAt ? '已達門檻' : '已超過 ' + elapsed(now - dueAt)}</dd></div>
              <div className={styles.report}><dt>最後回報</dt><dd>{reportZh}<span className={styles.english} lang="en">{reportEn}</span></dd></div>
            </dl>
            {status === 'sync' && <button type="button" disabled={busy} onClick={() => onSync(row.id)}>同步鬧鐘</button>}
            <div className={styles.share}>
              {row.public_id && <a href={'/status/' + row.public_id}>開啟公開狀態頁</a>}
              <button type="button" disabled={busy} onClick={() => onShare(row)}>{row.public_id ? '撤回公開連結' : '建立公開連結'}</button>
              <small>持有連結的人可查看名稱、狀態與最後打卡時間。</small>
            </div>
            <details className={styles.details}>
              <summary>打卡與通知設定</summary>
              <dl className={styles.metrics}>
                <div><dt>下次預期打卡</dt><dd>{time(expectedAt)}</dd></div>
                {waitUntil != null && <div><dt>人工等待上限</dt><dd>{time(waitUntil)}</dd></div>}
                {row.alert_email && <div><dt>警報收件人</dt><dd>{row.alert_email}</dd></div>}
                {row.alarm?.pending > 0 && <div><dt>待送通知</dt><dd>{row.alarm.pending}</dd></div>}
              </dl>
              {alarmMode?.enabled && status !== 'sync' &&
                <button type="button" disabled={busy} onClick={() => onSync(row.id)}>同步鬧鐘</button>}
              {alarmMode?.enabled && !row.alert_email && <button type="button" disabled={busy} onClick={() => onEnableAlerts(row.id)}>用登入信箱接收警報</button>}
              <form onSubmit={event => { event.preventDefault(); onSaveTiming(row.id, new FormData(event.currentTarget)); }}>
                <TimingFields key={row.settings_version} interval={row.interval_minutes} grace={row.grace_minutes} />
                <button disabled={busy}>儲存逾時門檻</button>
              </form>
              <p className={styles.command}><code>curl &quot;{ping}&quot;</code></p>
              <button type="button" onClick={() => onCopy(ping)}>複製打卡網址</button>
            </details>
          </article>;
        })}
      </div>
    </section>
  </>;
}
