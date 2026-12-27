import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';

// Amplify supplies PORT to npm run dev. Pass it explicitly and record the port
// from this process rather than trusting the CLI's persisted port selection.
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid development port');
const processFile = '.heartbeat-frontend.local.json';
const child = spawn(process.execPath, [
  'node_modules/next/dist/bin/next', 'dev', '--hostname', 'localhost', '--port', String(port)
], { stdio: 'inherit' });
child.on('error', error => { console.error(error); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
child.once('spawn', () => {
  writeFile(processFile, JSON.stringify({ port, pid: child.pid }) + '\n')
    .catch(error => console.error('Cannot record the local frontend port:', error.message));
});
