import { alertParts } from '../backend/alarm/alert-message.mjs';
import { dateTime } from './language.mjs';
import { useLanguage } from './language-ui.js';
import styles from './dashboard.module.css';

export function BilingualAlert({ name, event, createdAt, timeZone, showPrimary = false }) {
  const { language, t } = useLanguage();
  const format = (locale, value) => dateTime(locale, value, timeZone) + (timeZone === 'UTC' ? ' UTC' : '');
  const parts = alertParts({ name }, event, format);
  if (language === 'en') parts.reverse();
  const [primary, secondary] = parts;
  if (showPrimary) return <div className={styles.notice} data-alert-kind={event.kind}>
    <strong lang={primary.language}>{primary.title}</strong>
    <pre lang={primary.language}>{primary.text}</pre>
    <details key={secondary.language}>
      <summary>{t('查看英文版本', 'View Chinese translation')}</summary>
      <pre lang={secondary.language}>{secondary.text}</pre>
    </details>
  </div>;
  return <details className={styles.notice} data-alert-kind={event.kind}>
    <summary>
      <span lang={parts[0].language}>{parts[0].title}</span>{' / '}
      <span lang={parts[1].language}>{parts[1].title}</span>{' · '}{parts[0].name}
      {createdAt && <> · <time dateTime={createdAt}>{format(language, createdAt)}</time></>}
    </summary>
    {parts.map(part => <pre key={part.language} lang={part.language}>{part.text}</pre>)}
  </details>;
}

export function MonitorInbox({ alerts }) {
  const { t } = useLanguage();
  return <section className={styles.panel} aria-labelledby="monitor-inbox">
    <h2 id="monitor-inbox">{t('站內警報收件匣', 'Alert inbox')}</h2>
    <p>{t('警報在站內顯示，目前不會自動寄送電子郵件。', 'Alerts appear here. Automatic email delivery is currently off.')}</p>
    <p className={styles.description}>{t(
      '失聯警報到期會自動顯示。助理恢復打卡後，請按「更新狀態」查看恢復通知。最多顯示 50 則。',
      'Keep the dashboard open to see timeout alerts as they happen. After an agent checks in again, select Refresh status to see its recovery notice. Up to 50 alerts are shown.')}</p>
    <div role="log" aria-label={t('站內警報', 'Monitor alerts')} aria-relevant="additions text">
      {alerts.length === 0 && <p>{t('目前沒有警報。', 'No alerts yet.')}</p>}
      {alerts.map(alert => <BilingualAlert key={alert.id} name={alert.monitor_name} createdAt={alert.created_at} event={{
        kind: alert.kind, lastPing: alert.last_ping_at, report: alert.last_report,
        reason: alert.reason, seconds: Number(alert.seconds_silent)
      }} />)}
    </div>
  </section>;
}
