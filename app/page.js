'use client';
import { createClient } from '@aws-amplifygen3/backend-client-js';
import { useEffect, useRef, useState } from 'react';
import { MonitorDashboard, TimingFields } from './monitor-dashboard.js';
import { MonitorInbox } from './monitor-inbox.js';
import { scheduleDashboardDeadline } from '../backend/alarm/dashboard-deadline.mjs';
import { heartbeatIntervalMinutes } from '../backend/alarm/status-view.mjs';
import { PageHeader, useFormValidation, useLanguage } from './language-ui.js';
import styles from './dashboard.module.css';

const url = process.env.AMPLIFY_BACKEND_URL;
const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
let client;
function backend() {
  return client ??= createClient(url, key);
}

export default function Page() {
  const { t } = useLanguage();
  const validation = useFormValidation();
  const [user, setUser] = useState(null);
  const [rows, setRows] = useState([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(true);
  const [register, setRegister] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const [alarmMode, setAlarmMode] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const checkedSnapshot = useRef(null);

  async function alarmRequest(action, id, token) {
    const response = await fetch('/api/alarm-monitor', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ action, id })
    });
    if (action === 'status' && response.status === 404) return null;
    if (!response.ok) throw new Error('Alarm service unavailable');
    return response.status === 204 ? null : response.json();
  }

  async function alarmToken() {
    const result = await backend().auth.token();
    if (result.error || !result.data?.token) throw new Error('Sign-in expired');
    return result.data.token;
  }

  async function refreshInbox() {
    const response = await fetch('/api/monitor-dashboard', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + await alarmToken() }
    });
    if (!response.ok) throw new Error('Cannot refresh the inbox');
    const data = await response.json();
    setRows(data.rows);
    setSnapshot({ ...data, receivedAt: Date.now() });
  }

  async function refresh() {
    const { data: { session }, error } = await backend().auth.getSession();
    if (error) throw error;
    setUser(session?.user ?? null);
    if (!session?.user) {
      setRows([]);
      setSnapshot(null);
      return;
    }
    const response = await fetch('/api/alarm-monitor', { cache: 'no-store' });
    if (!response.ok) throw new Error('Cannot check alarm configuration');
    const mode = await response.json();
    setAlarmMode(mode);
    if (!mode.enabled) return refreshInbox();
    setSnapshot(null);
    const result = await backend().from('monitors').select(
      'id,name,ping_token,last_ping_at,created_at,interval_minutes,grace_minutes,alert_email,' +
      'last_report,wait_until,offline_since,offline_reason,settings_version,public_id'
    ).order('name');
    if (result.error) throw result.error;
    let monitors = result.data ?? [];
    if (monitors.length) {
      const token = await alarmToken();
      monitors = await Promise.all(monitors.map(async row => {
        try { return { ...row, alarm: await alarmRequest('status', row.id, token) }; }
        catch { return { ...row, alarmUnavailable: true }; }
      }));
    }
    setRows(monitors);
  }

  async function run(action) {
    setBusy(true);
    setMessage('');
    try { await action(); }
    catch { setMessage(t('操作失敗，請確認服務與輸入資料後再試。', 'Something went wrong. Check your details and try again.')); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (url && key) void run(refresh);
    else setBusy(false);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!user || busy || !snapshot || checkedSnapshot.current === snapshot) return;
    return scheduleDashboardDeadline(snapshot, () => {
      checkedSnapshot.current = snapshot;
      void run(refreshInbox);
    });
  }, [user, busy, snapshot]);

  function onAuth(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      const email = String(form.get('email'));
      const password = String(form.get('password'));
      const auth = backend().auth;
      const result = register
        ? await auth.signUp.email({ email, password, name: String(form.get('name')) })
        : await auth.signIn.email({ email, password });
      if (result.error) throw result.error;
      await refresh();
      if (register) setMessage(t('註冊已提交。如需驗證，請查看信箱。本機開發可使用 Mailpit。', 'Sign-up submitted. If verification is required, check your inbox.'));
    });
  }

  function timing(form) {
    return { interval_minutes: Number(form.get('interval')), grace_minutes: Number(form.get('grace')) };
  }

  async function syncAndRefresh(id, savedMessage) {
    let synced = true;
    if (alarmMode?.enabled) {
      try { await alarmRequest('register', id, await alarmToken()); }
      catch { synced = false; }
    }
    await refresh();
    setMessage(synced ? savedMessage : savedMessage + t(' 鬧鐘同步失敗，請按「同步鬧鐘」重試。', ' Alarm sync failed. Select “Sync alarm” to try again.'));
  }

  function onCreate(event) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    void run(async () => {
      const result = await backend().from('monitors').insert({
        name: String(form.get('name')).trim(),
        ...(alarmMode?.enabled ? { alert_email: user.email } : {}),
        ...timing(form)
      }).select('id').single();
      if (result.error) throw result.error;
      formEl.reset();
      await syncAndRefresh(result.data.id, t('監控已建立。', 'Monitor created.'));
    });
  }

  async function saveMonitor(id, update, confirmation) {
    const result = await backend().from('monitors').update(update).eq('id', id).select('id').single();
    if (result.error) throw result.error;
    await syncAndRefresh(id, confirmation);
  }

  return <main className={styles.page}>
    <PageHeader title={t('AI 助理心跳監控', 'Heartbeat Monitor')}
      links={[[ '/demo', t('三分鐘展示', '3-minute demo') ], [ '/status', t('公開狀態範例', 'Sample status page') ]]} />
    {!user && <section className={styles.hero}>
      <h2>{t('看得出 AI 助理是在等你，還是已經失聯', 'Know when an AI agent goes quiet')}</h2>
      <p>{t('給管理 AI 助理的營運人員與團隊主管。心跳打卡能讓你分辨助理是在等人批准，還是已經逾時失聯，並查看最後回報與下一步。',
        'For operations teams and managers who rely on AI agents. Check-ins tell you whether an agent is waiting for approval or has missed its deadline. See its last report and what to check next.')}</p>
      <a className={styles.primary} href="/demo">{t('試玩三分鐘展示', 'Try the 3-minute demo')}</a>
    </section>}
    {message && <p role="status" className={styles.message}>{message}</p>}
    {!url || !key ? <p>{t('服務暫時無法使用，請稍後再試。', 'The service is temporarily unavailable. Please try again later.')}</p> : user ? <>
      <div className={styles.account}>
        <span>{user.email}</span>
        <button disabled={busy} onClick={() => run(async () => {
          const result = await backend().auth.signOut();
          if (result.error) throw result.error;
          await refresh();
        })}>{t('登出', 'Sign out')}</button>
      </div>
      <MonitorDashboard {...{ rows, now, alarmMode, busy }} onRefresh={() => run(refresh)}
        onSync={id => run(async () => {
          await alarmRequest('register', id, await alarmToken());
          await refresh();
        })}
        onSaveTiming={(id, form) => run(() => saveMonitor(id, timing(form), t('逾時門檻已儲存。', 'Check-in timing saved.')))}
        onEnableAlerts={id => run(() => saveMonitor(id, { alert_email: user.email }, t('已啟用警報。', 'Alerts enabled.')))}
        onShare={row => run(async () => {
          const { error } = await backend().from('monitors')
            .update({ public_id: row.public_id ? null : crypto.randomUUID() })
            .eq('id', row.id).select('id').single();
          if (error) throw error;
          await refresh();
          setMessage(row.public_id ? t('公開連結已撤回。', 'Public link revoked.') : t('公開連結已建立。', 'Public link created.'));
        })}
        onCopy={async ping => {
          try { await navigator.clipboard.writeText(ping); setMessage(t('已複製打卡網址。', 'Check-in URL copied.')); }
          catch { setMessage(t('無法使用剪貼簿，請手動複製網址。', 'Clipboard unavailable. Copy the URL manually.')); }
        }}>
        {snapshot && <MonitorInbox alerts={snapshot.alerts} />}
      </MonitorDashboard>
      <section className={styles.panel}>
        <h2>{t('建立監控', 'Create a monitor')}</h2>
        <p className={styles.description}>{t(
          '新監控預設每 ' + heartbeatIntervalMinutes + ' 分鐘打卡一次，另留 5 分鐘寬限。請在助理設定相同頻率。',
          'New monitors expect a check-in every ' + heartbeatIntervalMinutes + ' minutes, with a 5-minute grace period. Set your agent to check in at the same interval.') }</p>
        <form {...validation} onSubmit={onCreate}>
          <label>{t('名稱', 'Name')}<input name="name" required maxLength={100} /></label>
          <TimingFields />
          <button disabled={busy}>{t('建立', 'Create monitor')}</button>
        </form>
      </section>
    </> : <section className={styles.panel} id="account">
      <h2>{register ? t('建立帳號', 'Create an account') : t('登入', 'Sign in')}</h2>
      <form {...validation} onSubmit={onAuth}>
        {register && <label>{t('名稱', 'Name')}<input name="name" autoComplete="name" required /></label>}
        <label>{t('電子郵件', 'Email address')}<input name="email" type="email" autoComplete="email" required /></label>
        <label>{t('密碼', 'Password')}<input name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} minLength={8} required /></label>
        <button disabled={busy}>{register ? t('註冊', 'Sign up') : t('登入', 'Sign in')}</button>
      </form>
      <button disabled={busy} onClick={() => setRegister(!register)}>{register ? t('已有帳號', 'I already have an account') : t('建立帳號', 'Create an account')}</button>
    </section>}
  </main>;
}
