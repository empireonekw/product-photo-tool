import path from 'node:path';
import { existsSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));

const stop = (why) => { console.error(why); process.exit(1); };
if (!process.env.OPENROUTER_API_KEY) stop('OPENROUTER_API_KEY is missing in the .env file.');
if (process.env.NODE_ENV === 'production' && (process.env.SIGNUP_CODE || '').length < 8) stop('Set SIGNUP_CODE (8 characters or more) in the .env file. Without it anyone could sign up and spend your credit.');
const { connect, disconnect } = await import('./db.js');
const { openFiles } = await import('./files.js');
const { resumeQueue } = await import('./queue.js');
const { createApp } = await import('./app.js');
const { openAuth } = await import('./auth.js');
const { startCleanup } = await import('./cleanup.js');
const { User } = await import('./models.js');

const client = path.join(root, 'client', 'dist');
if (!existsSync(path.join(client, 'index.html'))) stop('The pages are not built yet. Run: npm run build');
const data = process.env.DATA_DIR || path.join(root, 'data');
await openFiles(data);
await copyFile(path.join(root, 'server', 'sample.jpg'), path.join(data, 'pictures', 'sample.jpg'));
await connect(root).catch((e) => stop(`MongoDB did not start: ${e.message}`));
await User.init(); // makes sure one email is one account
await openAuth();
await startCleanup();
await resumeQueue();

// Only reachable from this computer, unless HOST says otherwise (Docker does).
const port = Number(process.env.PORT) || 4000;
const server = createApp(client).listen(port, process.env.HOST || '127.0.0.1', (e) => {
  if (e) stop(`Port ${port} is not free: ${e.message}`);
  console.log(`Ready: http://localhost:${port}`);
});

let closing = false;
const close = async () => {
  if (closing) return;
  closing = true;
  server.close();
  server.closeAllConnections();
  await disconnect().catch(() => {});
  process.exit(0);
};
process.on('SIGINT', close);
process.on('SIGTERM', close);
