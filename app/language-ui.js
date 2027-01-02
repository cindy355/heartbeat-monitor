'use client';

import { createContext, useContext } from 'react';
import { useRouter } from 'next/navigation';
import { languageCookie } from './language.mjs';
import styles from './dashboard.module.css';

const Language = createContext('en');

export function LanguageProvider({ language, children }) {
  return <Language.Provider value={language}>{children}</Language.Provider>;
}

export function useLanguage() {
  const language = useContext(Language);
  return { language, t: (zh, en) => language === 'zh-Hant' ? zh : en };
}

export function LanguageSwitch() {
  const { language } = useLanguage();
  const router = useRouter();
  function select(value) {
    if (language === value) return;
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = languageCookie + '=' + value + '; Path=/; Max-Age=31536000; SameSite=Lax' + secure;
    router.refresh();
  }

  return <div className={styles.language} role="group" aria-label="Language / 語言">
    <button type="button" lang="en" aria-pressed={language === 'en'} onClick={() => select('en')}>English</button>
    <span aria-hidden="true">/</span>
    <button type="button" lang="zh-Hant" aria-pressed={language === 'zh-Hant'} onClick={() => select('zh-Hant')}>中文</button>
  </div>;
}

export function PageHeader({ title, links }) {
  return <header className={styles.header}>
    <h1>{title}</h1>
    <LanguageSwitch />
    <nav className={styles.nav}>{links.map(([url, label]) => <a key={url} href={url}>{label}</a>)}</nav>
  </header>;
}

export function useFormValidation() {
  const { t } = useLanguage();
  return {
    onInvalidCapture({ target }) {
      target.setCustomValidity('');
      const { validity } = target;
      if (validity.valid) return;
      const message = validity.valueMissing ? t('請填寫這個欄位。', 'This field is required.')
        : validity.typeMismatch ? t('請輸入有效的電子郵件地址。', 'Enter a valid email address.')
          : validity.tooShort ? t('請至少輸入 ' + target.minLength + ' 個字元。', 'Enter at least ' + target.minLength + ' characters.')
            : validity.rangeUnderflow || validity.rangeOverflow
              ? t('請輸入 ' + target.min + ' 到 ' + target.max + ' 之間的數字。', 'Enter a number from ' + target.min + ' to ' + target.max + '.')
              : t('請檢查這個欄位的格式。', 'Check the format of this field.');
      target.setCustomValidity(message);
    },
    onInput({ target }) {
      target.setCustomValidity?.('');
    }
  };
}
