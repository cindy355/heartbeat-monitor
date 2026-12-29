'use client';

import { PageHeader, useLanguage } from './language-ui.js';
import styles from './dashboard.module.css';

export default function NotFound() {
  const { t } = useLanguage();
  return <main className={styles.page}>
    <PageHeader title={t('找不到頁面', 'Page not found')} links={[['/', t('監控首頁', 'Home')]]} />
    <section className={styles.hero}>
      <p>{t('請確認網址。公開狀態連結也可能已被撤回。', 'Check the address. A public status link may have been revoked.')}</p>
    </section>
  </main>;
}
