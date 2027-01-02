'use client';
import { createClient } from '@aws-amplifygen3/backend-client-js';
import { useEffect, useRef, useState } from 'react';
import { MonitorDashboard, TimingFields } from './monitor-dashboard.js';
import { MonitorInbox } from './monitor-inbox.js';
import { mergeDiscordPoll, mergeDiscordSnapshot } from './discord-dashboard-state.js';
import { scheduleDashboardDeadline } from '../backend/alarm/dashboard-deadline.mjs';
import { heartbeatIntervalMinutes } from '../backend/alarm/status-view.mjs';
import { PageHeader, useFormValidation, useLanguage } from './language-ui.js';
import styles from './dashboard.module.css';

const url = process.env.AMPLIFY_BACKEND_URL;
const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
const messages = {
  operationFailed: ['操作失敗，請確認服務與輸入資料後再試。', 'Something went wrong. Check your details and try again.'],
  signUpSubmitted: ['註冊已提交。如需驗證，請查看信箱。本機開發可使用 Mailpit。', 'Sign-up submitted. If verification is required, check your inbox.'],
  monitorCreated: ['監控已建立。', 'Monitor created.'],
  timingSaved: ['逾時門檻已儲存。', 'Check-in timing saved.'],
  alertsEnabled: ['已啟用警報。', 'Alerts enabled.'],
  alarmSynced: ['鬧鐘已同步。', 'Alarm synced.'],
  alarmSyncFailed: ['鬧鐘同步失敗，請按「同步鬧鐘」重試。', 'Alarm sync failed. Select “Sync alarm” to try again.'],
  discordRateLimit: ['Discord 操作太頻繁，請稍候再試。', 'Discord settings are rate limited. Wait a moment and try again.'],
  discordTestQueued: ['測試通知已加入待送。', 'Test notification queued.'],
  discordWebhookSaved: ['Discord webhook 已儲存。', 'Discord webhook saved.'],
  discordWebhookDeleted: ['Discord 通知已停用，webhook 已刪除。', 'Discord alerts disabled and webhook deleted.'],
  discordUpdated: ['Discord 設定已更新。', 'Discord settings updated.'],
  statusRefreshFailed: ['狀態暫時無法更新，請重新整理。', 'Status could not be refreshed. Refresh to check the result.'],
  publicLinkRevoked: ['公開連結已撤回。', 'Public link revoked.'],
  publicLinkCreated: ['公開連結已建立。', 'Public link created.']
};
const discordConfirmations = {
  enable: 'discordWebhookSaved', disable: 'discordWebhookDeleted', test: 'discordTestQueued'
};
let client;
function backend() {
  return client ??= createClient(url, key);
}

export default function Page() {
  const { t } = useLanguage();
  const validation = useFormValidation();
  const [user, setUser] = useState(null);
  const [rows, setRows] = useState([]);
  const [messageKeys, setMessageKeys] = useState([]);
  const [busy, setBusy] = useState(true);
  const [register, setRegister] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const [alarmMode, setAlarmMode] = useState(null);
  const [visible, setVisible] = useState(true);
  const [snapshot, setSnapshot] = useState(null);
  const viewToken = snapshot?.discordView;
  const expiredView = useRef(null);
  const checkedSnapshot = useRef(null);
  const dashboardRevision = useRef(0);
  const currentView = useRef(null);
  const discordAction = useRef(false);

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
    const revision = ++dashboardRevision.current;
    const response = await fetch('/api/monitor-dashboard', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + await alarmToken() }
    });
    if (!response.ok) throw new Error('Cannot refresh the inbox');
    const data = await response.json();
    if (revision !== dashboardRevision.current) return;
    const receivedAt = Date.now();
    currentView.current = data.discordView;
    setRows(previous => mergeDiscordSnapshot(previous, data.rows, receivedAt));
    setSnapshot({ ...data, receivedAt });
  }

  async function refresh() {
    const { data: { session }, error } = await backend().auth.getSession();
    if (error) throw error;
    setUser(session?.user ?? null);
    if (!session?.user) {
      ++dashboardRevision.current;
      currentView.current = null;
      setRows([]);
      setSnapshot(null);
      return;
    }
    const response = await fetch('/api/alarm-monitor', { cache: 'no-store' });
    if (!response.ok) throw new Error('Cannot check alarm configuration');
    const mode = await response.json();
    setAlarmMode(mode);
    if (!mode.enabled) return refreshInbox();
    currentView.current = null;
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
    setMessageKeys([]);
    try { await action(); }
    catch { setMessageKeys(['operationFailed']); }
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
    setVisible(!document.hidden);
    const visibilityChanged = () => {
      setVisible(!document.hidden);
      if (!document.hidden && user && !viewToken && !alarmMode?.enabled) void run(refreshInbox);
    };
    document.addEventListener('visibilitychange', visibilityChanged);
    return () => document.removeEventListener('visibilitychange', visibilityChanged);
  }, [user, viewToken, alarmMode]);
  useEffect(() => {
    if (!user || !visible || !viewToken) return;
    const controller = new AbortController();
    let inFlight = false;
    const update = async () => {
      if (document.hidden || inFlight || discordAction.current || currentView.current !== viewToken ||
          expiredView.current === viewToken) return;
      inFlight = true;
      try {
        const response = await fetch('/api/discord-view', {
          method: 'POST', headers: { 'x-heartbeat-view': viewToken }, signal: controller.signal
        });
        if (controller.signal.aborted || currentView.current !== viewToken) return;
        if (response.status === 401) {
          expiredView.current = viewToken;
          await refreshInbox();
          return;
        }
        if (!response.ok) return;
        const updates = await response.json();
        if (!controller.signal.aborted && currentView.current === viewToken && !discordAction.current) {
          const checkedAt = Date.now();
          setRows(current => mergeDiscordPoll(current, updates, checkedAt));
        }
      } catch { /* The next visible update will try again. */ }
      finally { inFlight = false; }
    };
    const retryUnavailable = snapshot.rows.some(row => row.status_source !== 'postgres' && !Object.hasOwn(row, 'discord'));
    const firstRetry = retryUnavailable ? setTimeout(update, 5000) : null;
    const timer = setInterval(update, 60_000);
    return () => { controller.abort(); clearTimeout(firstRetry); clearInterval(timer); };
  }, [user, visible, viewToken, snapshot]);

  useEffect(() => {
    if (!visible || !user || busy || !snapshot || checkedSnapshot.current === snapshot) return;
    return scheduleDashboardDeadline(snapshot, () => {
      checkedSnapshot.current = snapshot;
      void run(refreshInbox);
    });
  }, [user, busy, snapshot, visible]);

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
      if (register) setMessageKeys(['signUpSubmitted']);
    });
  }

  function timing(form) {
    return { interval_minutes: Number(form.get('interval')), grace_minutes: Number(form.get('grace')) };
  }

  async function syncAndRefresh(id, confirmation) {
    let synced = true;
    if (alarmMode?.enabled) {
      try { await alarmRequest('register', id, await alarmToken()); }
      catch { synced = false; }
    }
    await refresh();
    setMessageKeys(synced ? [confirmation] : [confirmation, 'alarmSyncFailed']);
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
      await syncAndRefresh(result.data.id, 'monitorCreated');
    });
  }

  async function discordRequest(action, id, webhook) {
    const response = await fetch('/api/discord-monitor', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + await alarmToken() },
      body: JSON.stringify({ action, id, webhook })
    });
    if (!response.ok && response.status !== 429) throw new Error('Discord settings unavailable');
    return response;
  }

  async function updateDiscord(action, id, webhook) {
    if (discordAction.current) return;
    discordAction.current = true;
    try {
      await run(async () => {
        const response = await discordRequest(action, id, webhook);
        const confirmation = response.status === 429 ? 'discordRateLimit' : discordConfirmations[action] ?? 'discordUpdated';
        setMessageKeys([confirmation]);
        // The shared mutation route replenishes one request every four seconds.
        await new Promise(resolve => setTimeout(resolve, 4000));
        try { await refreshInbox(); }
        catch {
          setMessageKeys([confirmation, 'statusRefreshFailed']);
        }
      });
    } finally {
      discordAction.current = false;
    }
  }

  async function saveMonitor(id, update, confirmation) {
    const result = await backend().from('monitors').update(update).eq('id', id).select('id').single();
    if (result.error) throw result.error;
    const row = rows.find(candidate => candidate.id === id);
    if (row?.status_source === 'dynamodb' || row?.status_source === 'discord_pending') {
      let response;
      try { response = await discordRequest('sync', id); }
      finally { await refreshInbox(); }
      setMessageKeys([response.status === 429 ? 'discordRateLimit' : confirmation]);
      return;
    }
    await syncAndRefresh(id, confirmation);
  }

  return <main className={styles.page}>
    <PageHeader title={t('AI 助理心跳監控', 'Heartbeat Monitor')}
      links={[[ '/demo', t('45 秒展示', '45-second demo') ], [ '/status', t('公開狀態範例', 'Sample status page') ]]} />
    {!user && <section className={styles.hero}>
      <h2>{t('看得出 AI 助理是在等你，還是已經失聯', 'Know when an AI agent goes quiet')}</h2>
      <p>{t('給管理 AI 助理的營運人員與團隊主管。心跳打卡能讓你分辨助理是在等人批准，還是已經逾時失聯，並查看最後回報與下一步。',
        'For operations teams and managers who rely on AI agents. Check-ins tell you whether an agent is waiting for approval or has missed its deadline. See its last report and what to check next.')}</p>
      <a className={styles.primary} href="/demo">{t('試玩 45 秒展示', 'Try the 45-second demo')}</a>
    </section>}
    {!!messageKeys.length && <p role="status" className={styles.message}>
      {messageKeys.map(message => t(...messages[message])).join(' ')}
    </p>}
    {!url || !key ? <p>{t('服務暫時無法使用，請稍後再試。', 'The service is temporarily unavailable. Please try again later.')}</p> : user ? <>
      <div className={styles.account}>
        <span>{user.email}</span>
        <button disabled={busy} onClick={() => run(async () => {
          const result = await backend().auth.signOut();
          if (result.error) throw result.error;
          await refresh();
        })}>{t('登出', 'Sign out')}</button>
      </div>
      <MonitorDashboard {...{ rows, now, alarmMode, busy }} discordOrigin={snapshot?.discordOrigin}
        discordProxy={snapshot?.discordProxy} onDiscord={updateDiscord} onRefresh={() => run(refresh)}
        onSync={id => run(async () => {
          await alarmRequest('register', id, await alarmToken());
          await refresh();
          setMessageKeys(['alarmSynced']);
        })}
        onSaveTiming={(id, form) => run(() => saveMonitor(id, timing(form), 'timingSaved'))}
        onEnableAlerts={id => run(() => saveMonitor(id, { alert_email: user.email }, 'alertsEnabled'))}
        onShare={row => run(async () => {
          const { error } = await backend().from('monitors')
            .update({ public_id: row.public_id ? null : crypto.randomUUID() })
            .eq('id', row.id).select('id').single();
          if (error) throw error;
          await refresh();
          setMessageKeys([row.public_id ? 'publicLinkRevoked' : 'publicLinkCreated']);
        })}>
        {snapshot && <MonitorInbox alerts={[...snapshot.alerts, ...rows.flatMap(row => (row.discord?.events ?? [])
          .filter(event => event.kind !== 'test' && row.status_source === 'dynamodb').map(event => ({
            id: event.id, kind: event.kind, monitor_name: event.name, created_at: new Date(event.at).toISOString(),
            last_ping_at: event.lastPing, last_report: event.report, reason: event.reason, seconds_silent: event.seconds
          })))].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 50)} />}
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
