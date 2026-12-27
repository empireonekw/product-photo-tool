import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { rateLimit } from 'express-rate-limit';
import { Secret, User, claimOldData } from './models.js';

const DAYS = 30;
const hashOf = promisify(scrypt);
let secret;

// The key that signs the login cookies. Made once and kept in the database, so a restart does not sign people out.
export async function openAuth() {
  secret = (await Secret.findByIdAndUpdate('session', { $setOnInsert: { value: randomBytes(32).toString('hex') } }, { upsert: true, returnDocument: 'after' })).value;
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await hashOf(password, salt, 64)).toString('hex')}`;
}
async function matches(password, stored) {
  const [salt, hash] = stored.split(':').map((h) => Buffer.from(h, 'hex'));
  return timingSafeEqual(await hashOf(password, salt, 64), hash);
}
const NOBODY = await hashPassword(randomBytes(16).toString('hex'));

const sign = (text) => createHmac('sha256', secret).update(text).digest('hex');
const cookie = (req) => ({ httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/' });
// The end of the password hash is signed too, so a new password signs out every device.
const ticket = (user, until) => `${user._id}.${until}.${sign(`${user._id}.${until}.${user.password.slice(-32)}`)}`;

function letIn(req, res, user) {
  const until = Date.now() + DAYS * 86400_000;
  res.cookie('pt', ticket(user, until), { ...cookie(req), maxAge: DAYS * 86400_000 }).json({ ok: true });
}
async function whoIs(req) {
  const value = /(?:^|;\s*)pt=([0-9a-f]{24}\.\d{13}\.[0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  if (!value) return null;
  const [id, until] = value.split('.');
  if (Number(until) < Date.now()) return null;
  const user = await User.findById(id);
  return user && timingSafeEqual(Buffer.from(ticket(user, until)), Buffer.from(value)) ? user : null;
}

const minutes = 60_000;
const tooMany = (wait) => ({ error: `Too many tries. Wait ${wait} and try again.` });
export const loginLimit = rateLimit({ windowMs: 15 * minutes, limit: 10, skipSuccessfulRequests: true, message: tooMany('15 minutes') });
export const signupLimit = rateLimit({ windowMs: 60 * minutes, limit: 10, skipFailedRequests: true, message: tooMany('an hour') });
export const signupTries = rateLimit({ windowMs: 15 * minutes, limit: 40, message: tooMany('15 minutes') });

const read = (req) => {
  const { email, password, code } = req.body || {};
  return {
    email: typeof email === 'string' ? email.trim().toLowerCase() : '',
    password: typeof password === 'string' ? password : '',
    code: typeof code === 'string' ? code.trim() : '',
  };
};
// The very first account on your own computer needs no code: only you can open the tool there.
const codeNeeded = (first) => !!process.env.SIGNUP_CODE && !(first && !process.env.HOST);
const no = (res, error, status = 400) => res.status(status).json({ error });

export async function signup(req, res) {
  const { email, password, code } = read(req);
  const first = !(await User.exists({}));
  if (codeNeeded(first) && code !== process.env.SIGNUP_CODE) return no(res, 'The team code is not right. Ask the person who runs this tool.');
  if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return no(res, 'Enter a valid email address.');
  if (password.length < 8 || password.length > 200) return no(res, 'Use a password of at least 8 characters.');
  let user;
  try {
    user = await User.create({ email, password: await hashPassword(password) });
  } catch (e) {
    if (e.code === 11000) return no(res, 'This email already has an account. Log in instead.', 409);
    throw e;
  }
  if (first) await claimOldData(user);
  letIn(req, res, user);
}
export async function login(req, res) {
  const { email, password } = read(req);
  const user = email && (await User.findOne({ email }));
  // A password is checked either way, so the time it takes does not tell whether the email exists.
  const right = await matches(password.slice(0, 200), user ? user.password : NOBODY);
  if (!user || !right) return no(res, 'Wrong email or password.', 401);
  letIn(req, res, user);
}
export const logout = (req, res) => res.clearCookie('pt', cookie(req)).json({ ok: true });
export const me = async (req, res) => {
  const user = await whoIs(req);
  res.json({ email: user?.email || null, needCode: !user && codeNeeded(!(await User.exists({}))) });
};
export async function needLogin(req, res, next) {
  req.user = await whoIs(req);
  if (!req.user) return no(res, 'Please log in.', 401);
  next();
}

// Stops other websites from using this tool through a visitor's browser.
export function onlyOwnSite(req, res, next) {
  const origin = req.headers.origin;
  if (origin && req.method !== 'GET') {
    let from = '';
    try { from = new URL(origin).host; } catch { /* "null" */ }
    if (from !== req.headers.host) return no(res, 'Not allowed from another website.', 403);
  }
  next();
}
