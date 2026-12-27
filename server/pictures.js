import sharp from 'sharp';
import heicConvert from 'heic-convert';

sharp.cache(false);
const LIMIT = { limitInputPixels: 80_000_000 };
const HEIC = /^(heic|heix|hevc|heim|heis|mif1|msf1)$/;

export class PhotoError extends Error {}

async function fromHeic(buffer) {
  const heic = buffer.toString('latin1', 4, 8) === 'ftyp' && HEIC.test(buffer.toString('latin1', 8, 12));
  return heic ? Buffer.from(await heicConvert({ buffer, format: 'JPEG', quality: 0.95 })) : buffer;
}

// Makes any uploaded photo a clean JPEG. sharp keeps no metadata unless asked to,
// so camera details and the GPS place are gone from here on.
export async function readPhoto(buffer) {
  try {
    const { data, info } = await sharp(await fromHeic(buffer), LIMIT).rotate().flatten({ background: '#fff' })
      .resize(3000, 3000, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 93, chromaSubsampling: '4:4:4' }).toBuffer({ resolveWithObject: true });
    if (Math.min(info.width, info.height) < 256) throw new PhotoError('is too small. Use a photo of at least 256 pixels on each side');
    return { data, width: info.width, height: info.height };
  } catch (e) {
    if (e instanceof PhotoError) throw e;
    throw new PhotoError('could not be read. Use a JPG, PNG, WebP or HEIC photo');
  }
}

export const forAi = (buffer) => sharp(buffer, LIMIT)
  .resize(1536, 1536, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer();

export const forLook = (buffer) => sharp(buffer, LIMIT)
  .resize(768, 768, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();

export async function readLogo(buffer) {
  try {
    return await sharp(buffer, LIMIT).rotate().resize(1200, 1200, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  } catch {
    throw new PhotoError('could not be read. Use a PNG or JPG logo');
  }
}

const isOpaque = async (buffer) => (await sharp(buffer).stats()).isOpaque;

// Turns a logo on one plain colour into a see-through PNG.
// 'around' clears only what is connected to the edge, 'all' also clears that colour inside the logo.
export async function cutLogo(buffer, mode) {
  if (mode === 'none' || !(await isOpaque(buffer))) return buffer;
  const { data, info: { width: W, height: H } } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const N = W * H, edge = [];
  for (let x = 0; x < W; x++) edge.push(x, (H - 1) * W + x);
  for (let y = 0; y < H; y++) edge.push(y * W, y * W + W - 1);
  const back = [0, 1, 2].map((c) => edge.map((i) => data[i * 4 + c]).sort((a, b) => a - b)[edge.length >> 1]);
  const off = new Float32Array(N);
  for (let i = 0; i < N; i++) off[i] = Math.hypot(data[i * 4] - back[0], data[i * 4 + 1] - back[1], data[i * 4 + 2] - back[2]);
  const PLAIN = 28, SOFT = 95;
  if (edge.filter((i) => off[i] < PLAIN).length < edge.length * 0.9) throw new PhotoError('does not have one plain background colour, so it cannot be cleared');

  const clear = new Uint8Array(N);
  if (mode === 'all') for (let i = 0; i < N; i++) clear[i] = off[i] < PLAIN ? 1 : 0;
  else {
    const todo = edge.filter((i) => off[i] < PLAIN);
    todo.forEach((i) => { clear[i] = 1; });
    while (todo.length) {
      const i = todo.pop(), x = i % W;
      for (const n of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
        if (n >= 0 && n < N && !clear[n] && off[n] < PLAIN) { clear[n] = 1; todo.push(n); }
      }
    }
  }
  // Pixels on the rim are a mix of logo and background: make them partly see-through and take the background colour out.
  for (let i = 0; i < N; i++) {
    if (clear[i]) { data[i * 4 + 3] = 0; continue; }
    if (off[i] >= SOFT) continue;
    const x = i % W, y = (i / W) | 0;
    let rim = false;
    for (let dy = -2; dy <= 2 && !rim; dy++) for (let dx = -2; dx <= 2; dx++) {
      if (x + dx >= 0 && x + dx < W && y + dy >= 0 && y + dy < H && clear[i + dy * W + dx]) { rim = true; break; }
    }
    if (!rim) continue;
    const a = Math.max(0.05, (off[i] - PLAIN * 0.6) / (SOFT - PLAIN * 0.6));
    for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.min(255, Math.max(0, (data[i * 4 + c] - (1 - a) * back[c]) / a));
    data[i * 4 + 3] = Math.round(a * 255);
  }
  if (clear.every(Boolean)) throw new PhotoError('is one plain colour, so nothing would be left');
  return sharp(data, { raw: { width: W, height: H, channels: 4 } }).trim().png().toBuffer();
}

const escape = (t) => t.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function blurEdges(base, W, H, { strength, clear }) {
  const soft = await sharp(base).blur(Math.max(0.4, (strength / 100) * W * 0.014)).removeAlpha().toBuffer();
  // Clear in the middle, fading to fully blurred at the edges.
  const inner = clear, outer = Math.min(100, clear + 35);
  const mask = await sharp(Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><radialGradient id="g" cx="50%" cy="50%" r="71%">` +
    `<stop offset="${inner}%" stop-color="#000"/><stop offset="${outer}%" stop-color="#fff"/></radialGradient></defs>` +
    `<rect width="100%" height="100%" fill="url(#g)"/></svg>`)).removeAlpha().extractChannel(0).raw().toBuffer();
  const layer = await sharp(soft).joinChannel(mask, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
  return sharp(base).composite([{ input: layer }]).removeAlpha().png({ compressionLevel: 1 }).toBuffer();
}

// A faint shadow keeps a see-through logo readable, also light letters on a light wall.
async function withShadow(logo) {
  if (await isOpaque(logo)) return logo;
  const pad = 40;
  const { data, info: { width, height } } = await sharp(logo).trim().resize(1000, 1000, { fit: 'inside' })
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png().toBuffer({ resolveWithObject: true });
  const alpha = await sharp(data).extractChannel(3).blur(7).linear(0.75, 0).raw().toBuffer();
  const shadow = await sharp({ create: { width, height, channels: 3, background: '#000' } })
    .joinChannel(alpha, { raw: { width, height, channels: 1 } }).png().toBuffer();
  return sharp(shadow).composite([{ input: data }]).png().toBuffer();
}

async function markImage(wm, logo) {
  if (wm.type === 'logo') return logo && withShadow(logo);
  const text = wm.text.trim();
  if (!text) return null;
  const [fill, edge] = wm.color === 'black' ? ['#111', '#fff'] : ['#fff', '#000'];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${text.length * 130 + 200}" height="260">` +
    `<text x="60" y="165" font-family="Helvetica, Arial, 'DejaVu Sans', sans-serif" font-weight="600" font-size="120" ` +
    `fill="${fill}" stroke="${edge}" stroke-opacity=".35" stroke-width="5" paint-order="stroke">${escape(text)}</text></svg>`;
  return sharp(Buffer.from(svg)).trim().png().toBuffer();
}

async function watermark(base, W, H, wm, logo) {
  const mark = await markImage(wm, logo);
  if (!mark) return base;
  const box = Math.min(W, Math.max(16, Math.round((wm.size / 100) * W)));
  const small = await sharp(mark)
    .resize(box, Math.max(12, Math.round(Math.min(H * 0.9, wm.type === 'logo' ? box : box / 3))), { fit: 'inside' })
    .composite([{ input: Buffer.from([255, 255, 255, Math.round(wm.opacity * 2.55)]), raw: { width: 1, height: 1, channels: 4 }, tile: true, blend: 'dest-in' }])
    .png().toBuffer({ resolveWithObject: true });
  let layer;
  if (wm.position === 'repeat') {
    const gap = Math.round(box * 0.25);
    const clear = { r: 0, g: 0, b: 0, alpha: 0 };
    const turned = await sharp(small.data).rotate(-30, { background: clear }).png().toBuffer();
    const padded = await sharp(turned).extend({ top: gap, bottom: gap, left: gap, right: gap, background: clear }).png().toBuffer();
    layer = { input: await sharp(padded).resize(W, H, { fit: 'inside', withoutEnlargement: true }).png().toBuffer(), tile: true };
  } else {
    const pad = Math.round(W * 0.03);
    const { width: w, height: h } = small.info;
    const [v, x] = wm.position.split('-');
    layer = {
      input: small.data,
      top: Math.max(0, v === 'top' ? pad : v === 'bottom' ? H - h - pad : Math.round((H - h) / 2)),
      left: Math.max(0, x === 'left' ? pad : x === 'right' ? W - w - pad : Math.round((W - w) / 2)),
    };
  }
  return sharp(base).composite([layer]).png({ compressionLevel: 1 }).toBuffer();
}

// AI picture in, finished JPEG out: blur, then watermark, then saved with no metadata at all.
// Every size is a share of the width, so a small preview looks the same as the full picture.
export async function finish(buffer, settings, logo, width) {
  const start = sharp(buffer, LIMIT).rotate().removeAlpha();
  if (width) start.resize(width, width, { fit: 'inside', withoutEnlargement: true });
  const { data, info } = await start.png({ compressionLevel: 1 }).toBuffer({ resolveWithObject: true });
  let img = data;
  if (settings.edges.on && settings.edges.strength > 0) img = await blurEdges(img, info.width, info.height, settings.edges);
  if (settings.watermark.on) img = await watermark(img, info.width, info.height, settings.watermark, logo);
  return sharp(img).jpeg({ quality: width ? 82 : 93, chromaSubsampling: '4:4:4' }).toBuffer();
}

// No AI: the same photo in its own size, with the watermark if there is one, and with no metadata at all.
// See-through pictures stay PNG, everything else becomes a JPEG.
export async function cleanPhoto(buffer, wm, logo) {
  let start;
  try {
    const photo = await fromHeic(buffer);
    const { pages = 1, hasAlpha } = await sharp(photo, LIMIT).metadata();
    if (pages > 1) throw new PhotoError('has more than one picture in it. Use a normal photo');
    const clear = hasAlpha && !(await sharp(photo, LIMIT).stats()).isOpaque;
    const img = sharp(photo, LIMIT).rotate();
    start = { ...(await (clear ? img : img.removeAlpha()).png({ compressionLevel: 1 }).toBuffer({ resolveWithObject: true })), clear };
  } catch (e) {
    if (e instanceof PhotoError) throw e;
    throw new PhotoError('could not be read. Use a JPG, PNG, WebP or HEIC photo');
  }
  const { data, info, clear } = start;
  const img = sharp(wm ? await watermark(data, info.width, info.height, wm, logo) : data);
  return clear
    ? { data: await img.png().toBuffer(), ext: 'png' }
    : { data: await img.jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer(), ext: 'jpg' };
}

// Only the watermark on an empty see-through picture, to lay over a video.
export async function markLayer(width, height, wm, logo) {
  const empty = await sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  return watermark(empty, width, height, wm, logo);
}

export const thumb = (buffer) => sharp(buffer).resize(600, 600, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
