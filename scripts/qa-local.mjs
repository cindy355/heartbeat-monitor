import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const cli = process.env.AWS_CLI_PATH || 'aws';
const env = {
  ...process.env, AWS_AMPLIFY_TELEMETRY: '0', AWS_EC2_METADATA_DISABLED: 'true',
  AWS_CONFIG_FILE: process.platform === 'win32' ? 'NUL' : '/dev/null',
  AWS_SHARED_CREDENTIALS_FILE: process.platform === 'win32' ? 'NUL' : '/dev/null',
  NEXT_TELEMETRY_DISABLED: '1'
};
for (const name of [
  'AWS_PROFILE', 'AWS_DEFAULT_PROFILE', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN', 'AWS_SECURITY_TOKEN', 'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI',
  'AWS_CONTAINER_CREDENTIALS_FULL_URI', 'AWS_WEB_IDENTITY_TOKEN_FILE', 'AWS_ROLE_ARN',
  'HEARTBEAT_ALARM_URL', 'HEARTBEAT_CONTROL_SECRET', 'HEARTBEAT_DISCORD_URL', 'HEARTBEAT_DISCORD_CONTROL_SECRET'
]) delete env[name];

function loopback(value) {
  const url = new URL(value);
  assert.ok(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) &&
    !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash,
  'QA only accepts loopback HTTP origins');
  return url.origin;
}

async function frontendPort(local) {
  let record;
  try {
    record = JSON.parse(await readFile('.heartbeat-frontend.local.json', 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  if (Number.isInteger(record?.pid) && record.pid > 0) {
    try {
      process.kill(record.pid, 0);
      return Number(record.port);
    } catch (error) {
      if (error.code === 'EPERM') return Number(record.port);
      if (error.code !== 'ESRCH') throw error;
    }
  }
  return Number(local.frontend_port);
}

function run(args, overrides = {}) {
  execFileSync(process.execPath, args, { env: { ...env, ...overrides }, stdio: 'inherit' });
}

async function sparePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

const children = [];
let demoDir;
function start(args, overrides) {
  const child = spawn(process.execPath, args, { env: { ...env, ...overrides }, stdio: 'inherit' });
  child.on('error', error => { child.startError = error; });
  children.push(child);
  return child;
}

async function ready(child, url, timeout = 45_000) {
  const deadline = Date.now() + timeout;
  do {
    if (child.startError) throw child.startError;
    if (child.exitCode !== null) throw new Error('Local test server exited: ' + child.exitCode);
    try {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(1000) });
      // The alarm handler has no readiness route. A 404 proves its HTTP service is running.
      if ([200, 404].includes(response.status)) return;
    } catch { /* wait for the local process to listen */ }
    await wait(250);
  } while (Date.now() < deadline);
  throw new Error('Local test server did not become ready: ' + url);
}

try {
  const status = JSON.parse(execFileSync(cli,
    ['amplifygen3', 'local', 'status', '--output', 'json'],
    { env, encoding: 'utf8', timeout: 20000 }));
  assert.equal(status.ok, true, 'Amplify local status must succeed');
  assert.equal(status.data.local, 'running', 'Start the Amplify project with amplifygen3 local run first');
  assert.equal(status.data.mail?.status, 'running', 'Start project Mailpit with amplifygen3 local run');
  const backend = loopback(status.data.endpoint);
  const mailpit = loopback(status.data.mail.ui);
  const local = JSON.parse(await readFile('amplify.local.json', 'utf8')).local;
  assert.equal(loopback(local.endpoint), backend, 'Recorded Amplify gateway differs from live gateway');
  const recordedPort = await frontendPort(local);
  if (!env.HEARTBEAT_QA_FRONTEND && (!Number.isInteger(recordedPort) || recordedPort < 1 || recordedPort > 65535)) {
    throw new Error('No frontend port recorded. Start this project with amplifygen3 local run.');
  }
  const frontend = loopback(env.HEARTBEAT_QA_FRONTEND || ('http://localhost:' + recordedPort));
  const smtpPort = String(env.HEARTBEAT_SMTP_PORT || local.mail_smtp_port || 1025);
  const testEnv = {
    HEARTBEAT_QA_FRONTEND: frontend, HEARTBEAT_MAILPIT_URL: mailpit,
    HEARTBEAT_SMTP_PORT: smtpPort, AMPLIFY_BACKEND_URL: backend,
    AMPLIFY_BACKEND_PUBLISHABLE_KEY: 'hpk_v1.local'
  };

  run(['node_modules/next/dist/bin/next', 'build'], testEnv);
  run(['--test', 'scripts/test-monitor-state.mjs', 'scripts/test-dashboard-deadline.mjs', 'scripts/test-language.mjs'], testEnv);
  run(['scripts/test-local-alerts.mjs'], testEnv);
  run(['--test', 'scripts/test-aws-alarm.mjs', 'scripts/test-discord.mjs'], testEnv);
  run(['--test', 'scripts/test-discord-status-refresh.mjs'], testEnv);
  run(['--test', 'scripts/test-check-in-retries.mjs'], testEnv);
  run(['--test', 'scripts/test-demo.mjs'], testEnv);
  run(['--test', 'scripts/test-heartbeat-cycle.mjs'], testEnv);

  const ingress = 'http://127.0.0.1:' + await sparePort();
  const bridge = 'http://127.0.0.1:' + await sparePort();
  const secret = randomUUID();
  const ingressProcess = start(['backend/alarm/local.mjs'], {
    ...testEnv, HEARTBEAT_PORT: new URL(ingress).port, HEARTBEAT_CONTROL_SECRET: secret,
    HEARTBEAT_TABLE: 'heartbeat-local-qa'
  });
  await ready(ingressProcess, ingress);
  demoDir = await mkdtemp(join(tmpdir(), 'heartbeat-demo-qa-'));
  const demoEnv = {
    HEARTBEAT_DEMO_DATA_DIR: demoDir
  };
  const next = start(['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port',
    new URL(bridge).port], { ...testEnv, ...demoEnv, HEARTBEAT_ALARM_URL: ingress, HEARTBEAT_CONTROL_SECRET: secret });
  await ready(next, bridge + '/api/alarm-monitor');
  run(['scripts/test-alarm-bridge.mjs'], { ...testEnv, HEARTBEAT_TEST_FRONTEND: bridge });
  run(['scripts/test-language-http.mjs'], { HEARTBEAT_TEST_FRONTEND: bridge });
  run(['scripts/test-demo-http.mjs'], { ...demoEnv, HEARTBEAT_TEST_FRONTEND: bridge });
  for (const proxy of ['false', 'true']) {
    const discordIngress = 'http://127.0.0.1:' + await sparePort();
    const discordFrontend = 'http://127.0.0.1:' + await sparePort();
    const discordEnv = {
      ...testEnv, HEARTBEAT_DISCORD_URL: discordIngress, HEARTBEAT_DISCORD_CONTROL_SECRET: randomUUID(),
      HEARTBEAT_DISCORD_PROXY: proxy
    };
    await ready(start(['backend/alarm/discord-local.mjs'], {
      ...discordEnv, HEARTBEAT_DISCORD_PORT: new URL(discordIngress).port,
      HEARTBEAT_DISCORD_TABLE: 'heartbeat-discord-bridge-qa-' + proxy
    }), discordIngress + '/control');
    await ready(start(['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port',
      new URL(discordFrontend).port], discordEnv), discordFrontend);
    run(['scripts/test-discord-bridge.mjs'], {
      ...discordEnv, HEARTBEAT_TEST_FRONTEND: discordFrontend, HEARTBEAT_TEST_DISCORD: discordIngress
    });
  }
  console.log('PASS: full local QA (Next.js build, dashboard states, bilingual mail, CORS, alarms, Amplify bridge, tool demo).');
} catch (error) {
  console.error('FAIL: local QA:', error.message);
  process.exitCode = 1;
} finally {
  for (const child of children.reverse()) if (child.exitCode === null) child.kill();
  if (demoDir) await rm(demoDir, { recursive: true, force: true });
}
