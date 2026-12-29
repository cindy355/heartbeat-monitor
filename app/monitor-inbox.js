import { alertMessage } from '../backend/alarm/alert-message.mjs';
import styles from './dashboard.module.css';

export function MonitorInbox({ alerts }) {
  return <section className={styles.panel} aria-labelledby="monitor-inbox">
    <h2 id="monitor-inbox">站內警報收件匣</h2>
    <p>警報在站內顯示，目前不會自動寄送 email。</p>
    <p className={styles.description}>失聯警報到期會自動顯示。bot 恢復打卡後，請按「更新狀態」查看恢復通知。最多顯示 50 則。</p>
    <div role="log" aria-label="站內警報" aria-relevant="additions text">
      {alerts.length === 0 && <p>目前沒有警報。</p>}
      {alerts.map(alert => {
        const { subject, text } = alertMessage({ name: alert.monitor_name }, {
          kind: alert.kind, lastPing: alert.last_ping_at, report: alert.last_report,
          waitUntil: alert.wait_until, reason: alert.reason, seconds: Number(alert.seconds_silent)
        });
        const [chinese, english] = text.split('\n\n');
        return <details key={alert.id} className={styles.details} data-alert-kind={alert.kind}>
          <summary>{subject} · <time dateTime={alert.created_at}>{new Date(alert.created_at).toLocaleString('zh-TW')}</time></summary>
          <p className={styles.alertText}>{chinese}</p>
          <p className={styles.alertText} lang="en">{english}</p>
        </details>;
      })}
    </div>
  </section>;
}
