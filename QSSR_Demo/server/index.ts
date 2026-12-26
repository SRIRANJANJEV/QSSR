import { loadConfig } from './config.js';
import { createQssr } from './app.js';

const config = loadConfig();
const app = createQssr(config, { onExit: (code) => process.exit(code) });
const { port, adminPort } = await app.start();
console.log(`User application:  http://localhost:${port}`);
console.log(`Control center:    http://${config.adminHost}:${adminPort} (private)`);
if (!config.adminPasswordHash) console.log('Administrator sign-in is disabled until you run: npm run admin:setup');
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => { void app.stop().then(() => process.exit(0)); });
