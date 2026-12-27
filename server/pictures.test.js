import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { cleanPhoto, cutLogo, finish, readLogo, readPhoto } from './pictures.js';
import { nearestRatio } from './ai.js';
import { hiddenData, isClean } from './hidden.js';

const sample = await readFile(new URL('./sample.jpg', import.meta.url));
const off = { watermark: { on: false }, edges: { on: false } };
const wm = { on: true, type: 'text', text: 'My <Shop> & Co', color: 'white', position: 'bottom-right', size: 30, opacity: 60 };
const raw = (b, box) => sharp(b).extract(box).raw().toBuffer();
const diff = (a, b) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
const TRACES = ['Exif', 'c2pa', 'jumb', 'ns.adobe.com', 'ICC_PROFILE', 'Photoshop', 'FLUX'];

test('metadata is gone after upload and after finishing', async () => {
  const dirty = await sharp(sample).withExif({ IFD0: { Software: 'FLUX' }, IFD3: { GPSLatitude: '51/1 30/1 0/1' } }).withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/">ns.adobe.com</x:xmpmeta>').jpeg().toBuffer();
  assert.ok(TRACES.some((t) => dirty.includes(t)));
  for (const clean of [(await readPhoto(dirty)).data, await finish(dirty, off)]) {
    for (const t of TRACES) assert.ok(!clean.includes(t), t);
    const m = await sharp(clean).metadata();
    assert.deepEqual([m.exif, m.xmp, m.iptc, m.icc], [undefined, undefined, undefined, undefined]);
  }
});

test('blur changes the sides and keeps the middle sharp', async () => {
  const { width: W } = await sharp(sample).metadata();
  const blurred = await finish(sample, { ...off, edges: { on: true, strength: 80, clear: 45 } });
  const plain = await finish(sample, off);
  const corner = { left: W - 220, top: W - 220, width: 200, height: 200 }, middle = { left: W / 2 - 100, top: W / 2 - 100, width: 200, height: 200 };
  const c = diff(await raw(plain, corner), await raw(blurred, corner)), m = diff(await raw(plain, middle), await raw(blurred, middle));
  assert.ok(m < 1 && c > m * 2, `middle ${m} corner ${c}`);
});

test('the watermark lands in every position, with text or a logo, in every shape', async () => {
  const logo = await readLogo(await sharp({ create: { width: 300, height: 500, channels: 4, background: '#c22' } }).png().toBuffer());
  for (const [w, h] of [[900, 900], [400, 900], [900, 400]]) {
    const photo = await sharp(sample).resize(w, h).jpeg().toBuffer();
    const plain = await sharp(await finish(photo, off)).raw().toBuffer();
    for (const type of ['text', 'logo']) for (const size of [10, 30, 80]) for (const position of ['top-left', 'top-right', 'middle-center', 'bottom-left', 'bottom-right', 'repeat']) {
      const out = await finish(photo, { ...off, watermark: { ...wm, type, size, position } }, logo);
      const m = await sharp(out).metadata();
      assert.deepEqual([m.width, m.height], [w, h]);
      const now = await sharp(out).raw().toBuffer();
      assert.ok(plain.some((v, i) => Math.abs(v - now[i]) > 15), `${type} ${size} ${position} ${w}x${h}`);
    }
  }
});

test('an empty watermark or missing logo does not break the picture', async () => {
  for (const w of [{ ...wm, text: ' ' }, { ...wm, type: 'logo' }]) assert.ok((await finish(sample, { ...off, watermark: w }, null)).length > 1000);
});

test('bad uploads give a clear message', async () => {
  await assert.rejects(readPhoto(Buffer.from('hello')), /could not be read/);
  await assert.rejects(readPhoto(await sharp(sample).resize(100).toBuffer()), /too small/);
});

test('the picture shape follows the photo', () => {
  assert.equal(nearestRatio(3000, 2250), '4:3');
  assert.equal(nearestRatio(1000, 1010), '1:1');
  assert.equal(nearestRatio(1080, 1920), '9:16');
});

test('a logo becomes a see-through PNG', async () => {
  const svg = (inside) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#fff"/><circle cx="150" cy="150" r="90" fill="#c22"/><circle cx="150" cy="150" r="40" fill="${inside}"/></svg>`);
  const alphaAt = async (png) => { const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true }); return (x, y) => data[(Math.round(y * info.height) * info.width + Math.round(x * info.width)) * 4 + 3]; };
  const logo = await sharp(svg('#fff')).flatten().jpeg({ quality: 90 }).toBuffer();
  const all = await alphaAt(await cutLogo(await readLogo(logo), 'all')), around = await alphaAt(await cutLogo(await readLogo(logo), 'around'));
  assert.deepEqual([all(0.01, 0.01), all(0.5, 0.5), all(0.5, 0.15)], [0, 0, 255]);
  assert.deepEqual([around(0.01, 0.01), around(0.5, 0.5), around(0.5, 0.15)], [0, 255, 255]);
  await assert.rejects(cutLogo(await readLogo(sample), 'all'), /plain background/);
  await assert.rejects(cutLogo(await sharp({ create: { width: 50, height: 50, channels: 3, background: '#fff' } }).png().toBuffer(), 'all'), /nothing would be left/);
});

test('the tool sees which hidden data a file has', async () => {
  const phone = await sharp(sample).withExif({ IFD0: { Make: 'Apple', Model: 'iPhone', Software: 'Photos', DateTime: '2026:12:27 10:00:00' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' } }).jpeg().toBuffer();
  assert.deepEqual(await hiddenData(phone), ['camera', 'gps', 'date', 'software']);
  assert.equal(isClean(phone), false);
  const done = await finish(phone, off);
  assert.deepEqual([await hiddenData(done), isClean(done)], [[], true]);
  assert.deepEqual(await hiddenData(await sharp(phone).keepMetadata().png().toBuffer()), ['camera', 'gps', 'date', 'software']);
  assert.deepEqual(await hiddenData(Buffer.from('broken')), []);
});

test('watermark and clean keeps the size, turns the photo upright and leaves no hidden data', async () => {
  const phone = await sharp(sample).resize(3600, 2400, { fit: 'fill' }).withExif({ IFD0: { Make: 'Apple' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  assert.deepEqual([(await sharp(phone).metadata()).orientation, await hiddenData(phone)], [6, ['camera', 'gps']]);
  const plain = await cleanPhoto(phone, null, null), marked = await cleanPhoto(phone, { ...wm }, null);
  for (const { data, ext } of [plain, marked]) {
    const m = await sharp(data).metadata();
    assert.deepEqual([ext, m.width, m.height, m.orientation], ['jpg', 2400, 3600, undefined]);
    assert.deepEqual([await hiddenData(data), isClean(data)], [[], true]);
  }
  const corner = { left: 1500, top: 3300, width: 800, height: 250 }, top = { left: 200, top: 200, width: 800, height: 250 };
  assert.ok(diff(await raw(plain.data, corner), await raw(marked.data, corner)) > 3);
  assert.ok(diff(await raw(plain.data, top), await raw(marked.data, top)) < 0.5);
});

test('watermark and clean keeps see-through pictures see-through', async () => {
  const png = await sharp({ create: { width: 400, height: 300, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 0 } } }).withExif({ IFD0: { Software: 'Canva' } }).png().toBuffer();
  assert.equal(isClean(png), false);
  for (const mark of [null, wm]) {
    const { data, ext } = await cleanPhoto(png, mark, null);
    assert.deepEqual([ext, isClean(data), (await sharp(data).metadata()).hasAlpha, (await sharp(data).stats()).isOpaque], ['png', true, true, false]);
  }
  await assert.rejects(cleanPhoto(Buffer.from('hello'), null, null), /could not be read/);
});
