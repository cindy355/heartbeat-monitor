import styles from '../dashboard.module.css';

const statusText = {
  running: ['運行中', 'Running'],
  waiting: ['等待人工', 'Waiting for a person'],
  offline: ['逾時／失聯', 'Overdue'],
  first: ['等待首次打卡', 'First check-in pending'],
  late: ['等待下次打卡', 'In the grace period'],
  sync: ['狀態待同步', 'Status pending sync'],
  unavailable: ['狀態暫時無法讀取', 'Status temporarily unavailable']
};

export function StatusPage({ monitor, sample = false }) {
  const [zh, en] = statusText[monitor.status];
  const lastPing = monitor.lastPing == null ? null : new Date(monitor.lastPing).toISOString();
  return <main className={styles.page}>
    <header className={styles.header}>
      <h1>{sample ? '公開狀態頁範例' : '公開狀態頁'}</h1>
      <nav className={styles.nav}><a href="/">監控首頁</a><a href="/demo">三分鐘展示</a></nav>
    </header>
    <section className={styles.monitor} data-state={monitor.status}>
      <div className={styles.monitorHead}>
        <h2>{monitor.name}</h2>
        <span className={styles.badge}>{zh}<span lang="en">{en}</span></span>
      </div>
      <p className={styles.description}>最後打卡 <span lang="en">/ Last check-in</span>{' '}
        {lastPing ? <time dateTime={lastPing}>{lastPing.slice(0, 10)} {lastPing.slice(11, 19)} UTC</time> : '—'}</p>
    </section>
    <p className={styles.description}>{sample ? '這是虛構 agent 的公開頁範例。' : '重新整理頁面即可查看最新狀態。'}</p>
  </main>;
}
