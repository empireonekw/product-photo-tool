// Takes the hidden data out of a video and can put a watermark on it.
// Without a watermark, picture and sound are copied as they are, so the quality stays the same.
import { execFile } from 'node:child_process';
import { open, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { KINDS } from './hidden.js';
import { PhotoError } from './pictures.js';

const run = promisify(execFile);
const LIMITS = { timeout: 60 * 60_000, maxBuffer: 20 * 1024 * 1024 };
// How ffmpeg reads and writes each kind. The kind is always given, so an uploaded file can never pass as a playlist that opens other files.
const READ = { mp4: 'mov', mov: 'mov', webm: 'matroska', mkv: 'matroska' };
const WRITE = { mp4: 'mp4', mov: 'mov', webm: 'webm', mkv: 'matroska' };
const UNREADABLE = 'could not be read. Use an MP4, MOV, WebM or MKV video';

// Closing the tool also stops the videos it is working on.
const active = new Set();
process.on('exit', () => active.forEach((child) => child.kill('SIGKILL')));

async function ffmpeg(program, args) {
  const job = run(program, ['-v', 'error', ...args], LIMITS);
  active.add(job.child);
  try {
    return (await job).stdout;
  } catch (e) {
    if (e.signal) throw e; // stopped, so nothing is wrong with the video
    if (e.code === 'ENOENT') throw new PhotoError('is a video, and videos need the free program ffmpeg on this computer. Install it with "brew install ffmpeg", then start the tool again');
    console.error('Video:', e.stderr || e.message);
    throw new PhotoError(UNREADABLE);
  } finally {
    active.delete(job.child);
  }
}

// Looks at the first bytes, not at the file name.
export async function videoKind(path) {
  const file = await open(path);
  try {
    const b = Buffer.alloc(64);
    await file.read(b, 0, 64, 0);
    const type = b.toString('latin1', 4, 8), brand = b.toString('latin1', 8, 12);
    if (type === 'ftyp' && !/^(hei|hev|mif|msf|avi)/.test(brand)) return brand === 'qt  ' ? 'mov' : 'mp4';
    if (['moov', 'mdat', 'wide', 'free', 'skip'].includes(type)) return 'mov';
    if (b.readUInt32BE(0) === 0x1a45dfa3) return b.includes('webm') ? 'webm' : 'mkv';
  } finally {
    await file.close();
  }
  throw new PhotoError(UNREADABLE);
}

// Everything in an MP4 or MOV that is not picture or sound, as text to search in.
async function notes(path) {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    const head = Buffer.alloc(16), parts = [];
    for (let at = 0; at + 8 <= size;) {
      await file.read(head, 0, 16, at);
      let length = head.readUInt32BE(0);
      if (length === 1) length = Number(head.readBigUInt64BE(8));
      if (length === 0) length = size - at;
      if (length < 8) break;
      if (!['mdat', 'free', 'skip', 'wide'].includes(head.toString('latin1', 4, 8))) {
        const part = Buffer.alloc(Math.min(length, size - at, 50 * 1024 * 1024));
        await file.read(part, 0, part.length, at);
        parts.push(part);
      }
      at += length;
    }
    return Buffer.concat(parts);
  } finally {
    await file.close();
  }
}

const C2PA = Buffer.from('d8fec3d61b0e483c92975828877ec481', 'hex');
// Needed to play the file, or written by every video program. These say nothing about you.
const PLAIN = /^(major_brand|minor_version|compatible_brands|handler_name|vendor_id|language|duration)$/i;
const TAGS = [
  ['gps', /location|gps|xyz/i],
  ['date', /date|creation_?time/i],
  ['camera', /make|model|manufacturer|camera|lens/i],
  ['software', /encoder|encoded_by|software|android\.version|creator/i],
];

const probe = async (path, kind) => JSON.parse(await ffmpeg('ffprobe',
  ['-protocol_whitelist', 'file', '-f', READ[kind], '-show_format', '-show_streams', '-show_chapters', '-of', 'json', path]));

async function hiddenIn(path, kind, { format, streams = [], chapters = [] }) {
  const found = new Set();
  for (const tags of [format?.tags, ...streams.map((s) => s.tags), ...chapters.map((c) => c.tags)]) {
    for (const [name, value] of Object.entries(tags || {})) {
      if (PLAIN.test(name) || (/^encoder$/i.test(name) && value === 'Lavf')) continue; // WebM must name a program
      found.add(TAGS.find(([, is]) => is.test(name))?.[0] || 'other');
    }
  }
  // Extra tracks: phones store the place and movement of the camera in them, second by second.
  if (streams.some((s) => ['data', 'attachment'].includes(s.codec_type) || s.disposition?.attached_pic)) found.add('other');
  if (READ[kind] === 'mov') {
    const text = await notes(path);
    if (text.includes(C2PA) || text.includes('c2pa.') || text.includes('trainedAlgorithmicMedia')) found.add('ai');
    if (text.includes('<x:xmpmeta')) found.add('other');
  }
  return Object.keys(KINDS).filter((k) => found.has(k));
}
export const hiddenInVideo = async (path, kind) => hiddenIn(path, kind, await probe(path, kind));

// The picture and sound tracks, without what this computer cannot name.
function tracks({ streams = [] }) {
  const known = streams.filter((s) => s.codec_name && s.codec_name !== 'unknown' && s.codec_name !== 'none' && !s.disposition?.attached_pic);
  const video = known.filter((s) => s.codec_type === 'video');
  if (!video.length) throw new PhotoError(UNREADABLE);
  return { video, others: [...known.filter((s) => s.codec_type === 'audio'), ...known.filter((s) => s.codec_type === 'subtitle')] };
}

// Phones film in 10-bit HDR. That needs H.265, or the colours would get worse.
function encoder(kind, stream) {
  const deep = /10|12/.test(stream.pix_fmt?.replace(/^yuvj?4\d\dp?/, '') || '');
  if (kind === 'webm') return ['-c:v', 'libvpx-vp9', '-crf', '24', '-b:v', '0', '-row-mt', '1', '-cpu-used', '4', '-pix_fmt', 'yuv420p'];
  if (deep) return ['-c:v', 'libx265', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p10le', '-tag:v', kind === 'mkv' ? '0' : 'hvc1', '-x265-params', 'info=0:log-level=error'];
  return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p'];
}

// `layer` makes a see-through picture with the watermark in the size it is asked for. The sound is copied as it is.
async function markVideo(from, to, kind, info, layer) {
  const { video: [picture], others } = tracks(info);
  const turned = picture.side_data_list?.some((d) => Math.abs(d.rotation || 0) % 180 === 90);
  const even = (n) => n - (n % 2); // these video kinds need even sizes
  const [w, h] = (turned ? [picture.height, picture.width] : [picture.width, picture.height]).map(even);
  const png = `${to}.png`;
  await writeFile(png, await layer(w, h));
  try {
    await ffmpeg('ffmpeg', [
      '-nostdin', '-y', '-protocol_whitelist', 'file', '-f', READ[kind], '-i', from, '-protocol_whitelist', 'file', '-f', 'png_pipe', '-i', png,
      '-filter_complex', `[0:${picture.index}]crop=${w}:${h}:0:0[v];[v][1:0]overlay=format=${encoder(kind, picture).includes('libx265') ? 'yuv420p10' : 'yuv420'}[out]`,
      '-map', '[out]', ...others.flatMap((s) => ['-map', `0:${s.index}`]), '-map_metadata', '-1', '-map_chapters', '-1',
      '-c', 'copy', ...encoder(kind, picture), '-f', WRITE[kind], to,
    ]);
  } finally {
    await rm(png, { force: true });
  }
}

// Writes the finished video to `to` and tells what was hidden in the first one.
export async function cleanVideo(from, to, kind, layer) {
  const info = await probe(from, kind);
  const removed = await hiddenIn(from, kind, info);
  if (!layer) await copyClean(from, to, kind, info);
  else {
    const marked = `${to}.marked`;
    try {
      await markVideo(from, marked, kind, info, layer);
      await copyClean(marked, to, kind, await probe(marked, kind)); // takes out what the video program itself wrote
    } finally {
      await rm(marked, { force: true });
    }
  }
  const left = await hiddenInVideo(to, kind);
  if (left.length) throw new Error(`Hidden data left in the video: ${left}`);
  return removed;
}

async function copyClean(from, to, kind, info) {
  const { video, others } = tracks(info);
  await ffmpeg('ffmpeg', [
    '-nostdin', '-y', '-protocol_whitelist', 'file', '-f', READ[kind], '-i', from,
    ...[...video, ...others].flatMap((s) => ['-map', `0:${s.index}`]), '-map_metadata', '-1', '-map_chapters', '-1', '-c', 'copy',
    // H.264 videos also carry notes between the pictures, such as the name and settings of the program that made them.
    ...video.flatMap((s, i) => (s.codec_name === 'h264' ? [`-bsf:v:${i}`, 'filter_units=remove_types=6'] : [])),
    '-fflags', '+bitexact',
    ...(READ[kind] === 'mov' ? ['-write_tmcd', '0', '-movflags', '+faststart'] : []),
    '-f', WRITE[kind], to,
  ]);
}
