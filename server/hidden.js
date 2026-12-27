// Reads which hidden data a picture file carries, so the tool can say what it really removed.
import sharp from 'sharp';

export const KINDS = {
  ai: 'AI tag',
  camera: 'Camera or phone details',
  gps: 'GPS location',
  date: 'Date and time taken',
  software: 'Editing software details',
  other: 'Other hidden notes',
};

// The marked blocks at the start of a JPEG. Picture data itself is not searched.
function jpegBlocks(b) {
  const blocks = [];
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff && b[i + 1] !== 0xda) {
    const length = b.readUInt16BE(i + 2);
    blocks.push({ type: b[i + 1], data: b.subarray(i + 4, i + 2 + length) });
    i += 2 + length;
  }
  return blocks;
}

function readExif(exif, found) {
  const t = exif.subarray(exif.toString('latin1', 0, 4) === 'Exif' ? 6 : 0);
  const little = t.toString('latin1', 0, 2) === 'II';
  const u16 = (o) => (little ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o) => (little ? t.readUInt32LE(o) : t.readUInt32BE(o));
  const list = (at, inner) => {
    for (let n = u16(at), i = 0; i < n; i++) {
      const e = at + 2 + i * 12, tag = u16(e);
      if (tag === 0x010f || tag === 0x0110 || tag === 0xa433 || tag === 0xa434) found.add('camera');
      if (tag === 0x0131) found.add('software');
      if (tag === 0x0132 || tag === 0x9003 || tag === 0x9004) found.add('date');
      if (tag === 0x8825 && u16(u32(e + 8)) > 0) found.add('gps');
      if (tag === 0x8769 && !inner) list(u32(e + 8), true);
    }
  };
  try { list(u32(4), false); } catch { found.add('other'); }
}

export async function hiddenData(buffer) {
  const found = new Set();
  const jpeg = buffer[0] === 0xff && buffer[1] === 0xd8;
  const blocks = jpeg ? jpegBlocks(buffer) : [];
  const text = jpeg ? Buffer.concat(blocks.map((b) => b.data)) : buffer;
  if (text.includes('c2pa.') || text.includes('trainedAlgorithmicMedia')) found.add('ai');

  const meta = await sharp(buffer).metadata().catch(() => ({}));
  let exif = meta.exif;
  if (!exif && !jpeg) { // HEIC photos from phones
    const at = buffer.indexOf('Exif\0\0', 0, 'latin1');
    if (at >= 0) exif = buffer.subarray(at, at + 65536);
  }
  if (exif) readExif(exif, found);
  if (meta.xmp) found.add(/photoshop|lightroom|canva|creatortool/i.test(meta.xmp.toString('latin1')) ? 'software' : 'other');
  if (meta.iptc || meta.comments?.length) found.add('other');
  return Object.keys(KINDS).filter((k) => found.has(k));
}

const PNG_PARTS = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'pHYs', 'sRGB', 'gAMA', 'cHRM', 'sBIT', 'bKGD']);
function pngParts(b) {
  const parts = [];
  for (let i = 8; i + 8 <= b.length; i += 12 + b.readUInt32BE(i)) parts.push(b.toString('latin1', i + 4, i + 8));
  return parts;
}

// A finished picture may only hold the picture: no information blocks of any kind.
export const isClean = (b) => (b.toString('latin1', 1, 4) === 'PNG'
  ? pngParts(b).every((p) => PNG_PARTS.has(p))
  : jpegBlocks(b).every((x) => x.type !== 0xfe && (x.type < 0xe1 || x.type > 0xef)));
