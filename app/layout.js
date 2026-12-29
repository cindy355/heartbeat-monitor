import { LanguageProvider } from './language-ui.js';
import { productName } from './language.mjs';
import { requestLanguage } from './request-language.js';

export async function generateMetadata() {
  return { title: (await requestLanguage()) === 'zh-Hant' ? 'AI 助理心跳監控 · ' + productName : productName };
}

export default async function Layout({ children }) {
  const language = await requestLanguage();
  return <html lang={language}><body><LanguageProvider language={language}>{children}</LanguageProvider></body></html>;
}
