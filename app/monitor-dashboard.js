import { useState } from 'react';
import { dateTime } from './language.mjs';
import { useFormValidation, useLanguage } from './language-ui.js';
import { reportLabels } from '../backend/alarm/monitor-state.mjs';
import { checkInCurlCommand } from '../backend/alarm/check-in-curl.mjs';
import { dashboardStatus, heartbeatIntervalMinutes } from '../backend/alarm/status-view.mjs';
import styles from './dashboard.module.css';

const states = {
  offline: ['逾時／失聯', 'Overdue', '已達門檻，請查看最後一次回報。', 'A deadline passed. Check the last report.'],
  waiting: ['等待人工', 'Waiting for a person', '助理正常打卡，正在等待人工處理。', 'The agent is checking in and waiting for a person.'],
  sync: ['鬧鐘待同步', 'Alarm needs sync', '請同步鬧鐘以套用這筆設定。', 'Sync the alarm to apply these settings.'],
  unavailable: ['讀不到鬧鐘', 'Alarm unavailable', '請更新狀態以重新連線。', 'Refresh to try the alarm connection again.'],
  late: ['打卡遲到', 'Late', '已過預期打卡時間，仍在寬限內。', 'The expected check-in passed. Grace time remains.'],
  first: ['等待首次打卡', 'First check-in pending', '還沒有收到這位助理的第一次打卡。', 'This agent has yet to check in.'],
  running: ['運行中', 'Running', '最近的打卡仍在預期時間內。', 'The latest check-in is on time.']
};

const offlineDescriptions = {
  waiting_expired: ['人工等待已滿 24 小時，請查看待辦。', 'The 24-hour wait ended. Review the pending task.'],
  heartbeat_missing: ['最後一次打卡已超過門檻。', 'The last check-in is older than the timeout.'],
  first_ping_missing: ['超過門檻，仍未收到首次打卡。', 'The first check-in deadline passed.']
};

const order = Object.keys(states);
const optional = ['sync', 'unavailable', 'late'];
function elapsed(ms, language) {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const format = (value, unit) => new Intl.NumberFormat(language, {
    style: 'unit', unit, unitDisplay: 'short'
  }).format(value);
  if (seconds < 60) return format(seconds, 'second');
  if (minutes < 60) return format(minutes, 'minute');
  return format(Math.floor(minutes / 60), 'hour') + ' ' + format(minutes % 60, 'minute');
}

export function TimingFields({ interval = heartbeatIntervalMinutes, grace = 5 }) {
  const { t } = useLanguage();
  return <div className={styles.fields}>
    <label>{t('預期間隔（分鐘）', 'Check-in interval (minutes)')}<input name="interval" type="number" min="1" max="525600" defaultValue={interval} required /></label>
    <label>{t('寬限（分鐘）', 'Grace period (minutes)')}<input name="grace" type="number" min="0" max="525600" defaultValue={grace} required /></label>
  </div>;
}

function CheckInCommand({ url, grace }) {
  const { t } = useLanguage();
  const [windows, setWindows] = useState(() => typeof navigator !== 'undefined' &&
    /^win/i.test(navigator.userAgentData?.platform ?? navigator.platform));
  const [copied, setCopied] = useState(null);
  const command = checkInCurlCommand(url, grace, windows);
  const messages = {
    command: ['已複製打卡指令。', 'Check-in command copied.'],
    url: ['已複製打卡網址。', 'Check-in URL copied.'],
    unavailable: ['無法使用剪貼簿，請手動複製畫面上的內容。', 'Clipboard unavailable. Copy the displayed text manually.']
  };

  async function copy(value, kind) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
    } catch {
      setCopied('unavailable');
    }
  }

  return <>
    <label>{t('終端機', 'Terminal')}
      <select value={windows ? 'windows' : 'unix'} onChange={event => {
        setWindows(event.target.value === 'windows');
        setCopied(null);
      }}>
        <option value="unix">macOS / Linux (curl)</option>
        <option value="windows">Windows PowerShell / cmd (curl.exe)</option>
      </select>
    </label>
    <p className={styles.description}>{t(
      'Windows PowerShell 5.1 的 curl 是別名。請選用 Windows 版本來執行 curl.exe。',
      'In Windows PowerShell 5.1, curl is an alias. Choose the Windows version to run curl.exe.'
    )}</p>
    <p className={styles.command}><code>{command}</code></p>
    <div className={styles.nav}>
      <button className={styles.primary} type="button" onClick={() => copy(command, 'command')}>
        {t('複製打卡指令', 'Copy check-in command')}
      </button>
      <button type="button" onClick={() => copy(url, 'url')}>
        {t('複製打卡網址', 'Copy check-in URL')}
      </button>
    </div>
    {copied && <p role="status" className={styles.description}>{t(...messages[copied])}</p>}
    <p className={styles.description}>{t(
      '若只使用打卡網址，請在助理端自行設定重試，並讓重試在寬限時間內結束。',
      'If you use only the check-in URL, configure retries in the agent and keep them within the grace period.'
    )}</p>
    {Number(grace) === 0 && <p className={styles.description}>{t(
      '寬限為 0 分鐘時只嘗試一次。若要在失聯門檻前重試，請設定至少 1 分鐘寬限。',
      'With zero grace, the command tries once. Set at least one minute of grace to allow retries before the deadline.'
    )}</p>}
    <p className={styles.description}>{t(
      '為每個助理設定不同的打卡起始時間。例如每小時打卡的 10 個助理可每隔 6 分鐘起跑。',
      'Give each agent a different check-in offset. For example, space ten hourly agents six minutes apart.'
    )}</p>
  </>;
}

function DiscordSettings({ row, busy, onDiscord }) {
  const { t } = useLanguage();
  const validation = useFormValidation();
  const state = row.discord;
  const source = row.status_source;
  const unavailable = source !== 'postgres' && state === undefined;
  const active = source === 'dynamodb' && state?.active && state.configVersion === row.settings_version;
  const test = state?.events.findLast(event => event.kind === 'test');
  const needsReview = state?.events.some(event => event.delivery === 'unknown' || event.delivery === 'queue-full');
  const labels = {
    queued: ['等待傳送', 'Queued'], sent: ['已送出', 'Sent'], unknown: ['結果待查', 'Delivery needs review'],
    invalid: ['連線失效', 'Webhook rejected'], rejected: ['訊息未送出', 'Message rejected'],
    'retry-limit': ['已達重試上限', 'Retry limit reached'], disabled: ['已停用', 'Disabled']
  };
  return <section>
    <h4>{t('Discord 通知', 'Discord alerts')}</h4>
    <p>{state?.masked && active ? (state.invalidWebhook ? t('連線失效', 'Webhook rejected') : t('已啟用', 'Enabled')) +
      ' · ' + state.masked : unavailable ? t('暫時無法讀取 Discord 狀態', 'Discord status is temporarily unavailable') : t('尚未啟用', 'Not enabled')}</p>
    {row.discordStale && <p>{t('目前顯示上次確認的 Discord 狀態。', 'Showing the last confirmed Discord status.')}</p>}
    {needsReview && <p>{t('有通知需要人工確認。', 'Some deliveries need review.')}</p>}
    {test && labels[test.delivery] && <p>{t('測試通知', 'Test notification')} · {t(...labels[test.delivery])}</p>}
    {source !== 'discord_returning' && <form {...validation} onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      const webhook = String(new FormData(form).get('discord'));
      form.reset();
      onDiscord('enable', row.id, webhook);
    }}>
      <p>{t('在 Discord 頻道設定的「整合」建立 Webhook，再將網址貼在這裡。首次切換時請先準備好更換打卡網址。',
        'Create a webhook under Integrations in your Discord channel settings, then paste its URL here. Have your agent ready to switch check-in URLs on first setup.')}</p>
      <label>{t('Discord webhook 網址', 'Discord webhook URL')}
        <input type="password" name="discord" required autoComplete="off" maxLength={220} /></label>
      <button disabled={busy}>{t('儲存並準備啟用', 'Save and prepare')}</button>
    </form>}
    {source !== 'postgres' && <>
      {!active && source !== 'discord_returning' && <button type="button"
        disabled={busy || row.discordStale || !state?.ready || !state.masked || state.configVersion !== row.settings_version}
        onClick={() => onDiscord('confirm', row.id)}>{t('確認排程並啟用', 'Confirm schedule and enable')}</button>}
      {active && state?.masked && <>
        <button type="button" disabled={busy || row.discordStale || state.invalidWebhook} onClick={() => onDiscord('test', row.id)}>{t('傳送測試', 'Send a test')}</button>{' '}
        <button type="button" disabled={busy} onClick={() => onDiscord('disable', row.id)}>{t('停用並刪除 webhook', 'Disable and delete webhook')}</button>{' '}
      </>}
      {source !== 'discord_returning' && <button type="button" disabled={busy}
        onClick={() => onDiscord('sync', row.id)}>{t('重試設定同步', 'Retry settings sync')}</button>}{' '}
      <button type="button" disabled={busy} onClick={() => onDiscord('return', row.id)}>
        {t('退回站內模式並更新打卡網址', 'Return to inbox mode and rotate check-in URL')}
      </button>
    </>}
  </section>;
}

export function MonitorDashboard({ rows, now, alarmMode, busy, children, onRefresh, onSync,
  onSaveTiming, onEnableAlerts, onShare, discordOrigin, discordProxy, onDiscord }) {
  const { language, t } = useLanguage();
  const validation = useFormValidation();
  const time = value => value == null ? t('尚無', 'None yet') : dateTime(language, value);
  const monitors = rows.map(row => {
    if (row.status_source === 'dynamodb') return {
      row, ...dashboardStatus({ ...row, alarm: row.discord, alarmUnavailable: !row.discord?.active }, true,
        row.discordStale ? row.discordCheckedAt : now)
    };
    if (row.status_source && row.status_source !== 'postgres') return { row, status: 'unavailable' };
    return { row, ...dashboardStatus(row, alarmMode?.enabled, now) };
  });
  monitors.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  const counts = Object.fromEntries(order.map(status => [status, 0]));
  for (const { status } of monitors) counts[status]++;

  return <>
    <section aria-labelledby="monitor-summary">
      <div className={styles.sectionHead}>
        <div><h2 id="monitor-summary">{t('狀態總覽', 'Monitor overview')}</h2><p>{t(rows.length + ' 個助理', rows.length === 1 ? '1 agent' : rows.length + ' agents')}</p></div>
        <button type="button" disabled={busy} onClick={onRefresh}>{t('更新狀態', 'Refresh status')}</button>
      </div>
      <ul className={styles.summary}>
        {order.filter(status => counts[status] || !optional.includes(status)).map(status =>
          <li data-state={status} key={status}>
            <strong>{counts[status]}</strong><span>{t(...states[status])}</span>
          </li>)}
      </ul>
    </section>
    {children}
    <section aria-labelledby="my-monitors">
      <div className={styles.sectionHead}><h2 id="my-monitors">{t('我的監控', 'My monitors')}</h2></div>
      {!rows.length && <p>{t('目前沒有監控。', 'No monitors yet.')}</p>}
      <div className={styles.monitors}>
        {monitors.map(({ row, status, reason, dueAt, lastPing, expectedAt, report, waitUntil }) => {
          const [label, english, zhDetail, enDetail] = states[status];
          const [detail, detailEn] = offlineDescriptions[reason] ?? [zhDetail, enDetail];
          const [reportZh, reportEn] = reportLabels[report] ?? ['原因未知', 'Cause unknown'];
          const externalOrigin = row.status_source === 'dynamodb' ? discordOrigin : alarmMode?.pingOrigin;
          const ping = new URL(externalOrigin ? '/ping/' + row.ping_token : '/api/ping/' + row.ping_token,
            externalOrigin ?? window.location.origin);
          if (row.status_source === 'dynamodb' && discordProxy) ping.searchParams.set('source', 'discord');
          return <article className={styles.monitor} data-state={status} key={row.id}>
            <div className={styles.monitorHead}>
              <h3>{row.name}</h3>
              <span className={styles.badge}>{t(label, english)}</span>
            </div>
            <p className={styles.description}>{t(detail, detailEn)}</p>
            <dl className={styles.metrics}>
              <div><dt>{t('最後打卡', 'Last check-in')}</dt><dd>{time(lastPing)}</dd></div>
              <div><dt>{t('距逾時門檻', 'Time to deadline')}</dt><dd>{dueAt == null ? t('尚無資料', 'Unavailable')
                : now === dueAt ? t('已達門檻', 'Due now')
                  : now < dueAt ? t('還有 ', 'In ') + elapsed(dueAt - now, language)
                    : elapsed(now - dueAt, language) + t(' 前已逾時', ' overdue')}</dd></div>
              <div className={styles.report}><dt>{t('最後回報', 'Last report')}</dt><dd>{t(reportZh, reportEn)}</dd></div>
            </dl>
            {status === 'sync' && row.status_source !== 'dynamodb' && <button type="button" disabled={busy} onClick={() => onSync(row.id)}>{t('同步鬧鐘', 'Sync alarm')}</button>}
            <div className={styles.share}>
              {row.public_id && <a href={'/status/' + row.public_id}>{t('開啟公開狀態頁', 'Open public status page')}</a>}
              <button type="button" disabled={busy} onClick={() => onShare(row)}>{row.public_id ? t('撤回公開連結', 'Revoke public link') : t('建立公開連結', 'Create public link')}</button>
              <small>{t('持有連結的人可查看名稱、狀態與最後打卡時間。', 'Anyone with the link can see the name, status, and last check-in.')}</small>
            </div>
            <details className={styles.details}>
              <summary>{t('打卡與通知設定', 'Check-in and alert settings')}</summary>
              <dl className={styles.metrics}>
                <div><dt>{t('下次預期打卡', 'Next expected check-in')}</dt><dd>{time(expectedAt)}</dd></div>
                {waitUntil != null && <div><dt>{t('人工等待上限', 'Approval deadline')}</dt><dd>{time(waitUntil)}</dd></div>}
                {row.alert_email && <div><dt>{t('警報收件人', 'Alert recipient')}</dt><dd>{row.alert_email}</dd></div>}
                {row.alarm?.pending > 0 && <div><dt>{t('待送通知', 'Pending alerts')}</dt><dd>{row.alarm.pending}</dd></div>}
              </dl>
              {alarmMode?.enabled && status !== 'sync' &&
                <button type="button" disabled={busy} onClick={() => onSync(row.id)}>{t('同步鬧鐘', 'Sync alarm')}</button>}
              {alarmMode?.enabled && !row.alert_email && <button type="button" disabled={busy} onClick={() => onEnableAlerts(row.id)}>{t('用登入信箱接收警報', 'Send alerts to my sign-in email')}</button>}
              <form {...validation} onSubmit={event => { event.preventDefault(); onSaveTiming(row.id, new FormData(event.currentTarget)); }}>
                <TimingFields key={row.settings_version} interval={row.interval_minutes} grace={row.grace_minutes} />
                <button disabled={busy}>{t('儲存逾時門檻', 'Save timing')}</button>
              </form>
              {(!row.status_source || row.status_source === 'postgres' ||
                (row.status_source === 'dynamodb' && row.discord?.active && (discordOrigin || discordProxy))) &&
                <CheckInCommand url={ping.href} grace={row.grace_minutes} />}
              {(discordOrigin || discordProxy) && <DiscordSettings row={row} busy={busy} onDiscord={onDiscord} />}
            </details>
          </article>;
        })}
      </div>
    </section>
  </>;
}
