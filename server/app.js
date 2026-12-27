import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import multer from 'multer';
import yazl from 'yazl';
import mongoose from 'mongoose';
import { ANGLES, KEEP } from './angles.js';
import { PRICES, isGuide } from './ai.js';
import { Clean, POSITIONS, Product, RATIOS, Settings, Shot, Spend, getSettings } from './models.js';
import { load, newName, remove, save, where } from './files.js';
import { PhotoError, cleanPhoto, cutLogo, finish, forLook, readLogo, readPhoto, thumb } from './pictures.js';
import { videoKind } from './video.js';
import { queueVideo } from './video-queue.js';
import { KINDS, hiddenData, isClean } from './hidden.js';
import { runQueue } from './queue.js';
import { login, loginLimit, logout, me, needLogin, onlyOwnSite, signup, signupLimit, signupTries } from './auth.js';
import { KEEP_HOURS, removeClean, removeProduct } from './cleanup.js';

const MAX_PHOTOS = 100;
const perDay = () => Number(process.env.MAX_PICTURES_PER_DAY) || 300;
const perUser = () => Number(process.env.MAX_PICTURES_PER_USER) || 100;
const upload = multer({ defParamCharset: 'utf8', storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 1 } });
// Videos are too big for the memory, so they go straight to the disk.
const MAX_VIDEO_MB = 500;
const CLEAN_ROOM_GB = 2; // for each user, so nobody can fill the disk
const uploadVideo = multer({
  storage: multer.diskStorage({ destination: (req, file, done) => done(null, where()), filename: (req, file, done) => done(null, newName('upload')) }),
  limits: { fileSize: MAX_VIDEO_MB * 1024 * 1024, files: 1 }, defParamCharset: 'utf8',
});

class Problem extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const slug = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'product';
const logoOf = async (s) => (s.watermark.on && s.watermark.type === 'logo' && s.watermark.logo ? load(s.watermark.logo).catch(() => null) : null);
const pickAngles = (list) => {
  const angles = [...new Set([].concat(list || []))].filter((a) => Object.hasOwn(ANGLES, a));
  if (!angles.length) throw new Problem('Pick at least one angle.');
  return angles;
};

// Two limits protect the credit: one for each user and one for everybody together.
async function checkRoom(user, count) {
  const at = { $gte: new Date(Date.now() - 86400_000) };
  const used = async (who) => (await Spend.countDocuments({ ...who, at, check: { $ne: true } })) + (await Shot.countDocuments({ ...who, status: { $in: ['queued', 'working'] } }));
  const mine = await used({ user: user._id });
  if (mine + count > perUser()) throw new Problem(`Your daily limit is ${perUser()} pictures and you have used ${mine}. Try again tomorrow or add fewer photos.`, 429);
  if ((await used({})) + count > perDay()) throw new Problem('The tool has reached its limit for today. Try again tomorrow.', 429);
}
// Always looked up together with the user, so nobody can open what belongs to someone else.
async function findProduct(req, id = req.params.id) {
  const product = mongoose.isValidObjectId(id) && (await Product.findOne({ _id: id, user: req.user._id }));
  if (!product) throw new Problem('These photos were not found. Photos are deleted automatically after a while.', 404);
  return product;
}
async function findShot(req) {
  const shot = mongoose.isValidObjectId(req.params.id) && (await Shot.findOne({ _id: req.params.id, user: req.user._id }));
  if (!shot) throw new Problem('This picture was not found.', 404);
  return shot;
}
const nameOf = (shot) => (shot.angle === KEEP ? 'original' : slug(ANGLES[shot.angle]?.label || shot.angle));
async function finishShot(shot, product, settings, logo, width) {
  if (shot.angle !== KEEP) {
    if (!shot.file) throw new Problem('This picture is not ready.', 404);
    return finish(await load(shot.file), settings, logo, width);
  }
  const photo = product.photos.id(shot.photo);
  if (!photo) throw new Problem('This photo was not found.', 404);
  return finish(await load(photo.file), { watermark: settings.watermark, edges: { on: false } }, logo, width);
}

function sendZip(res, name) {
  const zip = new yazl.ZipFile();
  const fail = (e) => { // a broken download is better than a ZIP that silently misses pictures
    console.error('ZIP:', e);
    res.destroy(e);
  };
  zip.on('error', fail);
  res.attachment(name);
  zip.outputStream.pipe(res);
  return { zip, fail };
}

// Photos upload side by side, so they are put back in the order they were added.
const inOrder = (product) => [...product.photos].sort((a, b) => a.order - b.order);

export function createApp(clientDir) {
  const app = express();
  app.set('trust proxy', 'loopback, uniquelocal');
  app.use(helmet({
    contentSecurityPolicy: { directives: { imgSrc: ["'self'", 'blob:', 'data:'], upgradeInsecureRequests: null } },
    strictTransportSecurity: false,
  }));
  const api = express.Router();
  api.use(onlyOwnSite, express.json({ limit: '50kb' }));
  api.get('/me', me);
  api.post('/login', loginLimit, login);
  api.post('/signup', signupTries, signupLimit, signup);
  api.post('/logout', logout);
  api.use(needLogin);

  api.get('/config', async (req, res) => {
    const [sum] = await Spend.aggregate([{ $match: { user: req.user._id } }, { $group: { _id: null, cost: { $sum: '$cost' }, count: { $sum: { $cond: ['$check', 0, 1] } } } }]);
    res.json({
      angles: Object.entries(ANGLES).map(([id, a]) => ({ id, label: a.label, guess: !!a.guess })),
      prices: PRICES, positions: POSITIONS, ratios: RATIOS, maxPhotos: MAX_PHOTOS, maxVideoMb: MAX_VIDEO_MB, keepHours: KEEP_HOURS,
      spent: sum?.cost || 0, made: sum?.count || 0,
      settings: await getSettings(req.user._id),
    });
  });

  api.put('/settings', async (req, res) => {
    const s = await getSettings(req.user._id);
    const { watermark = {}, edges = {}, lens, resolution, originals } = req.body || {};
    const { logo, logoSource, logoCut, ...wm } = watermark; // only changed through /settings/logo
    s.set({ watermark: { ...s.watermark.toObject(), ...wm }, edges: { ...s.edges.toObject(), ...edges }, lens, resolution, originals });
    await s.save();
    res.json(s);
  });
  const setLogo = async (req, source, wanted) => {
    let mode = wanted, note = '';
    const file = await cutLogo(await load(source), wanted).catch((e) => {
      if (!(e instanceof PhotoError)) throw e;
      mode = 'none';
      note = `This logo ${e.message}.`;
      return load(source);
    }).then((png) => save(png, 'png'));
    const old = (await getSettings(req.user._id)).watermark;
    await Settings.updateOne({ _id: String(req.user._id) }, { 'watermark.logo': file, 'watermark.logoSource': source, 'watermark.logoCut': mode });
    for (const f of new Set([old.logo, old.logoSource])) if (f && f !== file && f !== source) await remove(f);
    return { settings: await getSettings(req.user._id), note };
  };
  api.post('/settings/logo', upload.single('logo'), async (req, res) => {
    if (!req.file) throw new Problem('Choose a logo file.');
    res.json(await setLogo(req, await save(await readLogo(req.file.buffer), 'png'), 'all'));
  });
  api.put('/settings/logo', async (req, res) => {
    const { watermark } = await getSettings(req.user._id);
    const source = watermark.logoSource || watermark.logo;
    if (!source) throw new Problem('Add a logo first.');
    if (!['none', 'around', 'all'].includes(req.body?.cut)) throw new Problem('One of the settings is not valid.');
    res.json(await setLogo(req, source, req.body.cut));
  });
  api.get('/settings/logo.png', async (req, res) => {
    const { watermark } = await getSettings(req.user._id);
    if (!watermark.logo) throw new Problem('Add a logo first.', 404);
    if (req.query.download === '1') res.attachment('logo.png');
    res.set({ 'Cache-Control': 'private, max-age=3600', Vary: 'Cookie' }).type('png').send(await load(watermark.logo));
  });
  // Shows settings on a picture before they are saved.
  api.post('/settings/preview', async (req, res) => {
    const saved = await getSettings(req.user._id);
    const draft = new Settings({ ...req.body, _id: 'draft' });
    draft.watermark.logo = saved.watermark.logo;
    await draft.validate();
    const shot = await Shot.findOne({ user: req.user._id, status: 'done', angle: { $ne: KEEP } }).sort({ updatedAt: -1 });
    const sample = shot ? await load(shot.file).catch(() => null) : null;
    const picture = sample || (await load('sample.jpg'));
    res.type('jpeg').send(await finish(picture, draft, await logoOf(draft), 900));
  });

  api.get('/products', async (req, res) => {
    const products = await Product.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(200).lean();
    const counts = await Shot.aggregate([{ $match: { user: req.user._id } }, { $group: { _id: { p: '$product', s: '$status' }, n: { $sum: 1 } } }]);
    res.json(products.map((p) => {
      const of = (s) => counts.find((c) => String(c._id.p) === String(p._id) && c._id.s === s)?.n || 0;
      return { ...p, done: of('done'), failed: of('failed'), waiting: of('queued') + of('working') };
    }));
  });
  api.post('/products', async (req, res) => {
    const { name, angles, perPhoto, background, count, ratio, wall, keepGuides, unchanged } = req.body || {};
    const photos = Math.floor(Number(count)) || 0;
    if (photos < 1 || photos > MAX_PHOTOS) throw new Problem(`Add between 1 and ${MAX_PHOTOS} photos.`);
    const changing = photos - Math.min(photos, Math.max(0, Math.floor(Number(unchanged)) || 0));
    const picked = changing ? pickAngles(angles) : [];
    const each = Math.max(1, Math.min(picked.length, Math.floor(Number(perPhoto)) || 1));
    if (changing) await checkRoom(req.user, changing * each);
    res.status(201).json(await Product.create({
      user: req.user._id,
      name: String(name || '').trim().slice(0, 80) || 'Untitled product', angles: picked, perPhoto: each, ratio, wall: wall === true, keepGuides: keepGuides !== false,
      background: { mode: background?.mode, text: background?.text },
    }));
  });
  // One photo per request, so any number of photos can be added without filling the memory.
  api.post('/products/:id/photos', upload.single('photo'), async (req, res) => {
    const product = await findProduct(req);
    if (!req.file) throw new Problem('Choose a photo.');
    if (product.photos.length >= MAX_PHOTOS) throw new Problem(`Add up to ${MAX_PHOTOS} photos at a time.`);
    const only = req.body.only === 'true' || !product.angles.length; // only the watermark, no AI
    if (!only) await checkRoom(req.user, product.perPhoto);
    const order = Math.max(0, Math.floor(Number(req.body.order)) || 0);
    const { data, width, height } = await readPhoto(req.file.buffer);
    const photo = { _id: new mongoose.Types.ObjectId(), file: await save(data, 'jpg'), width, height, order, hidden: await hiddenData(req.file.buffer) };
    await Product.updateOne({ _id: product._id }, { $push: { photos: photo } });
    if (only || product.keepGuides) {
      const { guide, cost } = only ? { guide: true, cost: 0 } : await isGuide(await forLook(data));
      if (cost) await Spend.create({ user: req.user._id, cost, check: true });
      if (guide) {
        await Shot.create({ user: req.user._id, product: product._id, photo: photo._id, angle: KEEP, status: 'done', cost });
        return res.status(201).json({ ok: true });
      }
    }
    // The photos take turns through the chosen angles, so the set does not look all the same.
    await Shot.insertMany(Array.from({ length: product.perPhoto }, (_, i) => (
      { user: req.user._id, product: product._id, photo: photo._id, angle: product.angles[(order + i) % product.angles.length] })));
    runQueue();
    res.status(201).json({ ok: true });
  });
  api.get('/products/:id', async (req, res) => {
    const product = await findProduct(req);
    res.json({ ...product.toObject(), photos: inOrder(product), shots: await Shot.find({ product: product._id }).sort({ createdAt: 1, _id: 1 }) });
  });
  api.delete('/products/:id', async (req, res) => {
    const product = await findProduct(req);
    await removeProduct(product);
    res.json({ ok: true });
  });

  const picture = async (res, buffer, name, download) => {
    res.set({ 'Cache-Control': 'private, max-age=3600', Vary: 'Cookie' });
    if (download) res.attachment(name);
    res.type('jpeg').send(buffer);
  };
  api.get('/products/:id/photos/:photo', async (req, res) => {
    const product = await findProduct(req);
    const photo = mongoose.isValidObjectId(req.params.photo) && product.photos.id(req.params.photo);
    if (!photo) throw new Problem('This photo was not found.', 404);
    const plain = new Settings();
    await picture(res, await finish(await load(photo.file), plain, null, 900));
  });
  api.get('/shots/:id/image', async (req, res) => {
    const shot = await findShot(req);
    const s = await getSettings(req.user._id);
    const full = req.query.download === '1';
    const product = await findProduct(req, shot.product);
    await picture(res, await finishShot(shot, product, s, await logoOf(s), full ? 0 : 900), `${slug(product.name)}-${nameOf(shot)}.jpg`, full);
  });
  api.patch('/shots/:id', async (req, res) => {
    const shot = await findShot(req);
    await Shot.updateOne({ _id: shot._id }, { keep: req.body?.keep === true });
    res.json({ ok: true });
  });
  api.post('/shots/:id/redo', async (req, res) => {
    const shot = await findShot(req);
    if (req.body?.angle === KEEP) { // free: the AI picture is only put aside
      await Shot.updateOne({ _id: shot._id, status: { $in: ['done', 'failed'] } }, { angle: KEEP, status: 'done', error: '', keep: true });
      return res.json({ ok: true });
    }
    await checkRoom(req.user, 1);
    if (typeof req.body?.wall === 'boolean') await Product.updateOne({ _id: shot.product }, { wall: req.body.wall });
    const angle = pickAngles(req.body?.angle || shot.angle)[0];
    const changed = await Shot.updateOne({ _id: shot._id, status: { $in: ['done', 'failed'] } }, { angle, status: 'queued', tries: 0, error: '', keep: true });
    if (!changed.modifiedCount) throw new Problem('This picture is already being made.');
    runQueue();
    res.json({ ok: true });
  });

  // What was found in the files behind this ZIP and is no longer in it.
  api.get('/products/:id/removed', async (req, res) => {
    const product = await findProduct(req);
    const shots = await Shot.find({ product: product._id, status: 'done', keep: true });
    const { originals } = await getSettings(req.user._id);
    const counts = Object.fromEntries(Object.keys(KINDS).map((k) => [k, 0]));
    const seen = (kinds) => kinds.forEach((k) => { counts[k]++; });
    for (const shot of shots) if (shot.angle !== KEEP) seen(await hiddenData(await load(shot.file)));
    const used = product.photos.filter((p) => originals || shots.some((s) => p._id.equals(s.photo)));
    used.forEach((p) => seen(p.hidden || []));
    res.json({
      files: shots.length + (originals ? product.photos.length : 0),
      removed: Object.entries(KINDS).map(([kind, label]) => ({ kind, label, count: counts[kind] })),
      unknown: used.filter((p) => !p.hidden).length, // added before the tool kept this list
    });
  });
  api.get('/products/:id/zip', async (req, res) => {
    const product = await findProduct(req);
    const shots = await Shot.find({ product: product._id, status: 'done', keep: true }).sort({ createdAt: 1, _id: 1 });
    const photos = inOrder(product);
    if (!shots.length) throw new Problem('Tick at least one finished picture first.');
    const s = await getSettings(req.user._id);
    const logo = await logoOf(s);
    const base = slug(product.name);
    const { zip, fail } = sendZip(res, `${base}-photos.zip`);
    try {
      const add = (buffer, name) => {
        if (!isClean(buffer)) throw new Error(`Hidden data left in ${name}`);
        zip.addBuffer(buffer, name, { compress: false }); // JPEGs do not get smaller
      };
      for (const shot of shots) {
        if (res.destroyed) return;
        const number = photos.findIndex((p) => p._id.equals(shot.photo)) + 1;
        add(await finishShot(shot, product, s, logo), `${base}-${number}-${nameOf(shot)}.jpg`);
      }
      if (s.originals) for (const [i, p] of photos.entries()) add(await load(p.file), `real-photos/${base}-real-${i + 1}.jpg`);
      zip.end();
    } catch (e) {
      fail(e);
    }
  });

  // Watermark & clean: no AI and free. Photos are finished at once, videos in the background. They wait here to be downloaded.
  const showClean = ({ _id, name, type, status, error, size, marked, removed, createdAt }) => ({ _id, name, type, status, error, size, marked, createdAt, ai: removed.includes('ai'), removed: removed.map((k) => KINDS[k]) });
  const findClean = async (req) => {
    const item = mongoose.isValidObjectId(req.params.id) && (await Clean.findOne({ _id: req.params.id, user: req.user._id }));
    if (!item) throw new Problem('This file was not found. Files are deleted automatically after a while.', 404);
    return item;
  };
  const hasRoom = async (req, res, next) => {
    const [sum] = await Clean.aggregate([{ $match: { user: req.user._id } }, { $group: { _id: null, size: { $sum: '$size' } } }]);
    if ((sum?.size || 0) + (Number(req.headers['content-length']) || 0) > CLEAN_ROOM_GB * 1024 ** 3) throw new Problem(`There is room for ${CLEAN_ROOM_GB} GB of files. Download and delete some first.`, 413);
    next();
  };
  const markFor = async (req) => {
    if (req.body.watermark !== 'true') return { wm: null, logo: null };
    const wm = (await getSettings(req.user._id)).watermark;
    const logo = wm.type === 'logo' && wm.logo ? await load(wm.logo).catch(() => null) : null;
    if (wm.type === 'logo' ? !logo : !wm.text.trim()) throw new Problem('Your watermark is not set. Set it up in Settings first.');
    return { wm, logo };
  };
  const cleanName = (file, ext) => `${slug(path.parse(file.originalname).name)}.${ext}`;
  api.get('/clean', async (req, res) => {
    res.json((await Clean.find({ user: req.user._id }).sort({ createdAt: -1, _id: -1 })).map(showClean));
  });
  api.post('/clean/photos', hasRoom, upload.single('photo'), async (req, res) => {
    if (!req.file) throw new Problem('Choose a photo.');
    const { wm, logo } = await markFor(req);
    const { data, ext } = await cleanPhoto(req.file.buffer, wm, logo);
    const removed = await hiddenData(req.file.buffer);
    if (!isClean(data)) throw new Error('Hidden data left in a photo');
    const file = await save(data, ext);
    res.status(201).json(showClean(await Clean.create({ user: req.user._id, name: cleanName(req.file, ext), type: 'photo', file, size: data.length, marked: !!wm, removed })));
  });
  api.post('/clean/videos', hasRoom, uploadVideo.single('video'), async (req, res) => {
    if (!req.file) throw new Problem('Choose a video.');
    try {
      const kind = await videoKind(req.file.path);
      const mark = await markFor(req);
      const item = await Clean.create({ user: req.user._id, name: cleanName(req.file, kind), type: 'video', status: 'working', file: req.file.filename, size: req.file.size, marked: !!mark.wm });
      queueVideo(item, kind, mark);
      res.status(201).json(showClean(item));
    } catch (e) {
      await remove(req.file.filename);
      throw e;
    }
  });
  api.get('/clean/zip', async (req, res) => {
    const items = await Clean.find({ user: req.user._id, status: 'done' }).sort({ createdAt: 1, _id: 1 });
    if (!items.length) throw new Problem('Add a photo or video first.');
    const { zip } = sendZip(res, 'clean-files.zip');
    items.forEach((c, i) => zip.addFile(where(c.file), `${i + 1}-${c.name}`, { compress: false }));
    zip.end();
  });
  api.get('/clean/:id/thumb', async (req, res) => {
    const item = await findClean(req);
    if (item.type !== 'photo') throw new Problem('Not found.', 404);
    res.set({ 'Cache-Control': 'private, max-age=3600', Vary: 'Cookie' }).type('webp').send(await thumb(await load(item.file)));
  });
  api.get('/clean/:id/file', async (req, res) => {
    const item = await findClean(req);
    if (item.status !== 'done') throw new Problem('This file is not ready.', 404);
    if (req.query.download === '1') res.attachment(item.name);
    res.set({ 'Cache-Control': 'private, max-age=3600', Vary: 'Cookie' }).sendFile(item.file, { root: where(), cacheControl: false });
  });
  api.delete('/clean/:id', async (req, res) => {
    await removeClean(await findClean(req));
    res.json({ ok: true });
  });
  api.delete('/clean', async (req, res) => {
    for (const item of await Clean.find({ user: req.user._id })) await removeClean(item);
    res.json({ ok: true });
  });

  api.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use('/api', api);
  app.use(express.static(clientDir));
  app.use((req, res) => res.sendFile(path.join(clientDir, 'index.html')));

  app.use((err, req, res, next) => {
    if (res.headersSent) return res.destroy(err);
    if (err instanceof multer.MulterError) {
      const say = { LIMIT_FILE_SIZE: err.field === 'video' ? `A video is bigger than ${MAX_VIDEO_MB} MB.` : 'A photo is bigger than 25 MB.', LIMIT_FILE_COUNT: 'Send one file at a time.' };
      return res.status(400).json({ error: say[err.code] || 'The upload did not work.' });
    }
    if (err instanceof PhotoError) return res.status(400).json({ error: `The file ${err.message}.` });
    if (err instanceof mongoose.Error.ValidationError || err instanceof mongoose.Error.CastError) return res.status(400).json({ error: 'One of the settings is not valid.' });
    if (err instanceof Problem || (err.status >= 400 && err.status < 500)) return res.status(err.status).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });
  return app;
}
