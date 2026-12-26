/** Restarts the backend when the control center asks for it (exit code 75). Any other exit is final. */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('./index.js', import.meta.url));
function run() {
  const child = spawn(process.execPath, [entry], { stdio: 'inherit' });
  const forward = (sig: NodeJS.Signals) => child.kill(sig);
  process.on('SIGINT', forward).on('SIGTERM', forward);
  child.on('exit', (code) => {
    process.off('SIGINT', forward).off('SIGTERM', forward);
    if (code === 75) run(); else process.exit(code ?? 1);
  });
}
run();
