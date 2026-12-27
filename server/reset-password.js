// Gives a user a new password: npm run reset-password -- someone@example.com
// Stop the tool first when it uses the local database. On the server: docker compose exec app node server/reset-password.js EMAIL
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { connect, disconnect } from './db.js';
import { hashPassword } from './auth.js';
import { User } from './models.js';

const root = path.resolve(import.meta.dirname, '..');
if (existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));
await connect(root);
const password = randomBytes(9).toString('base64url');
const user = await User.findOneAndUpdate({ email: String(process.argv[2] || '').trim().toLowerCase() }, { password: await hashPassword(password) });
console.log(user ? `New password for ${user.email}: ${password}` : 'No account with this email.');
await disconnect();
