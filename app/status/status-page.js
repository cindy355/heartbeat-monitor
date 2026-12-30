'use client';

import { dateTime } from '../language.mjs';
import { PageHeader, useLanguage } from '../language-ui.js';
import styles from '../dashboard.module.css';

const statusText = {
  running: ['運行中', 'Running'],
  waiting: ['等待人工', 'Waiting for human action'],
  offline: ['逾時／失聯', 'Overdue'],
  first: ['等待首次打卡', 'First check-in pending'],
  late: ['寬限期內', 'In the grace period'],
  sync: ['狀態待同步', 'Status pending sync'],
  unavailable: ['狀態暫時無法讀取', 'Status temporarily unavailable']
};

export function StatusPage({ monitor, sample = false }) {
  const { language, t } = useLanguage();
  const lastPing = monitor.lastPing == null ? null : new Date(monitor.lastPing).toISOString();
  const absolute = lastPing && dateTime(language, lastPing, 'UTC') + ' UTC';
  const relative = sample && new Intl.RelativeTimeFormat(language).format(
    Math.round((monitor.lastPing - monitor.sampledAt) / 60_000), 'minute');
  return <main className={styles.page}>
    <PageHeader title={sample ? t('公開狀態頁範例', 'Sample status page') : t('公開狀態頁', 'Public status page')}
      links={[['/', t('監控首頁', 'Home')], ['/demo', t('45 秒展示', '45-second demo')]]} />
    <section className={styles.monitor} data-state={monitor.status}>
      <div className={styles.monitorHead}>
        <h2>{sample ? t('訂單摘要助理', 'Order summary agent') : monitor.name ?? t('監控狀態', 'Monitor status')}</h2>
        <span className={styles.badge}>{t(...statusText[monitor.status])}</span>
      </div>
      <p className={styles.description}>{t('最後打卡', 'Last check-in')}{' '}
        {lastPing ? <time dateTime={lastPing} title={sample ? absolute : undefined}>{relative || absolute}</time> : '—'}</p>
    </section>
    <p className={styles.description}>{sample ? t('範例資料。這是虛構助理的公開狀態。', 'Sample data from a fictional agent.')
      : t('重新整理頁面即可查看最新狀態。', 'Reload this page for the latest status.')}</p>
  </main>;
}
