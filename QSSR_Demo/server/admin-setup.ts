/** Creates or replaces the administrator credentials in .env. The password itself is never stored. */
import fs from 'node:fs';
import readline from 'node:readline/promises';
import { Writable } from 'node:stream';
import { ENV_FILE } from './config.js';
import { hashPassword } from './password.js';

let muted = false;
const output = new Writable({ write(chunk, _enc, done) { if (!muted) process.stdout.write(chunk); done(); } });
const rl = readline.createInterface({ input: process.stdin, output, terminal: Boolean(process.stdin.isTTY) });
const lines = rl[Symbol.asyncIterator]();
const ask = async (label: string, hidden: boolean) => {
  process.stdout.write(label);
  muted = hidden;
  const line = await lines.next();
  if (hidden) process.stdout.write('\n');
  muted = false;
  if (line.done) throw new Error('Input ended early. Nothing was saved.');
  return line.value;
};
const username = (await ask('Administrator username: ', false)).trim();
const password = await ask('Password (12+ characters, hidden): ', true);
const again = await ask('Repeat password: ', true);
rl.close();
if (!/^[\w.-]{3,64}$/.test(username)) throw new Error('Username must be 3-64 letters, digits, dots, dashes or underscores.');
if (password.length < 12) throw new Error('Password must have at least 12 characters.');
if (password !== again) throw new Error('Passwords do not match.');

const source = fs.existsSync(ENV_FILE) ? ENV_FILE : '.env.example';
const kept = fs.readFileSync(source, 'utf8').split(/\r?\n/).filter((l) => !/^ADMIN_(USERNAME|PASSWORD_HASH)=/.test(l));
while (kept.at(-1) === '') kept.pop();
fs.writeFileSync(ENV_FILE, [...kept, `ADMIN_USERNAME=${username}`, `ADMIN_PASSWORD_HASH=${await hashPassword(password)}`, ''].join('\n'), { mode: 0o600 });
console.log(`Saved to ${ENV_FILE}. Restart the server to use the new credentials.`);
