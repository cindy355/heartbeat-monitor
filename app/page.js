'use client';
import { createClient } from '@aws-amplifygen3/backend-client-js';
import { useEffect, useRef, useState } from 'react';
import { MonitorDashboard, TimingFields } from './monitor-dashboard.js';
import { MonitorInbox } from './monitor-inbox.js';
import { scheduleDashboardDeadline } from '../backend/alarm/dashboard-deadline.mjs';
import { heartbeatIntervalMinutes } from '../backend/alarm/status-view.mjs';
import styles from './dashboard.module.css';

const url = process.env.AMPLIFY_BACKEND_URL;
const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
let client;
function backend() {
  return client ??= createClient(url, key);
}

export default function Page() {
  const [user, setUser] = useState(null);
  const [rows, setRows] = useState([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(true);
  const [register, setRegister] = useState(false);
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
    catch { setMessage('操作失敗，請確認服務與輸入資料後再試。'); }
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
      if (register) setMessage('註冊已提交。如需驗證，請查看信箱。本機開發可使用 Mailpit。');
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
    setMessage(synced ? savedMessage : savedMessage + ' 鬧鐘同步失敗，請按「同步鬧鐘」重試。');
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
      await syncAndRefresh(result.data.id, '監控已建立。');
    });
  }

  async function saveMonitor(id, update, confirmation) {
    const result = await backend().from('monitors').update(update).eq('id', id).select('id').single();
    if (result.error) throw result.error;
    await syncAndRefresh(id, confirmation);
  }

  return <main className={styles.page}>
    <header className={styles.header}>
      <h1>AI Agent 心跳監控</h1>
      <nav className={styles.nav}><a href="/demo">三分鐘展示</a><a href="/status">公開狀態範例</a></nav>
    </header>
    <section className={styles.hero}>
      <h2>AI 助理突然沒消息，下一步怎麼做？</h2>
      <p>給管理 AI agent 的非工程師。助理有打卡、正在等你批准時，顯示「等待人工」。打卡中斷超過期限時，顯示「逾時」，並告訴你最後收到什麼回報、接下來該查哪裡。</p>
      <p className={styles.comparison}>Healthchecks.io 以排程工作打卡為核心。Heartbeat Monitor 專為 AI agent 靜默停擺設計，把人工待辦、失聯與恢復整理成中英文白話通知。</p>
    </section>
    {message && <p role="status" className={styles.message}>{message}</p>}
    {!url || !key ? <p>請先啟動 Amplify Gen 3 本機後端。啟動方式見 README。</p> : user ? <>
      <div className={styles.account}>
        <span>{user.email}</span>
        <button disabled={busy} onClick={() => run(async () => {
          const result = await backend().auth.signOut();
          if (result.error) throw result.error;
          await refresh();
        })}>登出</button>
      </div>
      <MonitorDashboard {...{ rows, now, alarmMode, busy }} onRefresh={() => run(refresh)}
        onSync={id => run(async () => {
          await alarmRequest('register', id, await alarmToken());
          await refresh();
        })}
        onSaveTiming={(id, form) => run(() => saveMonitor(id, timing(form), '逾時門檻已儲存。'))}
        onEnableAlerts={id => run(() => saveMonitor(id, { alert_email: user.email }, '已啟用警報。'))}
        onShare={row => run(async () => {
          const { error } = await backend().from('monitors')
            .update({ public_id: row.public_id ? null : crypto.randomUUID() })
            .eq('id', row.id).select('id').single();
          if (error) throw error;
          await refresh();
          setMessage(row.public_id ? '公開連結已撤回。' : '公開連結已建立。');
        })}
        onCopy={async ping => {
          try { await navigator.clipboard.writeText(ping); setMessage('已複製打卡網址。'); }
          catch { setMessage('無法使用剪貼簿，請手動複製網址。'); }
        }}>
        {snapshot && <MonitorInbox alerts={snapshot.alerts} />}
      </MonitorDashboard>
      <section className={styles.panel}>
        <h2>建立監控</h2>
        <p className={styles.description}>新監控預設每 {heartbeatIntervalMinutes} 分鐘打卡一次，另留 5 分鐘寬限。請在 agent 設定相同頻率。Amplify Basic 每個後端每月有 100 BCU-hours，頻繁打卡或輪詢會加快消耗額度。</p>
        <form onSubmit={onCreate}>
          <label>名稱<input name="name" required maxLength={100} /></label>
          <TimingFields />
          <button disabled={busy}>建立</button>
        </form>
      </section>
    </> : <section className={styles.panel}>
      <h2>{register ? '建立帳號' : '登入'}</h2>
      <form onSubmit={onAuth}>
        {register && <label>名稱<input name="name" autoComplete="name" required /></label>}
        <label>Email<input name="email" type="email" autoComplete="email" required /></label>
        <label>密碼<input name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} minLength={8} required /></label>
        <button disabled={busy}>{register ? '註冊' : '登入'}</button>
      </form>
      <button disabled={busy} onClick={() => setRegister(!register)}>{register ? '已有帳號' : '建立帳號'}</button>
    </section>}
  </main>;
}
