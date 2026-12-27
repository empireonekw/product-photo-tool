import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { markLayer } from './pictures.js';
import { cleanVideo, hiddenInVideo, videoKind } from './video.js';

const skip = spawnSync('ffmpeg', ['-version']).error ? 'ffmpeg is not installed' : false;
const dir = mkdtempSync(path.join(tmpdir(), 'video-test-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const at = (name) => path.join(dir, name);
const ff = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]).toString();
const PICTURE = ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=1'], SOUND = ['-f', 'lavfi', '-i', 'sine=d=1'];
const PRIVATE = ['-movflags', 'use_metadata_tags', '-metadata', 'creation_time=2026-12-20T10:00:00Z', '-metadata', 'com.apple.quicktime.make=Apple', '-metadata', 'com.apple.quicktime.model=iPhone',
  '-metadata', 'com.apple.quicktime.location.ISO6709=+51.5000-000.1200/', '-metadata', 'comment=secret note'];
// Every decoded picture and sound. The same text means nothing you see or hear has changed.
const content = (file) => ff('-i', file, '-map', '0:v', '-map', '0:a?', '-f', 'md5', '-');

test('a phone video loses its hidden data and nothing else', { skip }, async () => {
  ff(...PICTURE, ...SOUND, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-timecode', '01:00:00:00', ...PRIVATE, at('flat.mov'));
  ff('-display_rotation', '90', '-i', at('flat.mov'), '-map', '0', '-c', 'copy', ...PRIVATE, at('phone.mov'));
  assert.equal(await videoKind(at('phone.mov')), 'mov');
  assert.deepEqual(await cleanVideo(at('phone.mov'), at('out.mov'), 'mov'), ['camera', 'gps', 'date', 'software', 'other']);
  const out = readFileSync(at('out.mov'));
  for (const t of ['Apple', 'iPhone', '+51.5', 'secret', 'x264', 'Lavf']) assert.ok(!out.includes(t), t);
  assert.deepEqual(await hiddenInVideo(at('out.mov'), 'mov'), []);
  assert.equal(content(at('out.mov')), content(at('phone.mov')));
  assert.match(execFileSync('ffprobe', ['-v', 'error', '-show_streams', at('out.mov')]).toString(), /rotation=90/);
});

test('MP4, WebM and MKV work too', { skip }, async () => {
  for (const [kind, codec] of [['mp4', 'libx264'], ['webm', 'libvpx-vp9'], ['mkv', 'libx264']]) {
    const from = at(`in.${kind}`), to = at(`out.${kind}`);
    ff(...PICTURE, '-c:v', codec, '-pix_fmt', 'yuv420p', '-metadata', 'title=secret note', from);
    assert.equal(await videoKind(from), kind);
    assert.ok((await cleanVideo(from, to, kind)).includes('other'), kind);
    assert.ok(!readFileSync(to).includes('secret note'), kind);
    assert.equal(content(to), content(from), kind);
  }
});

test('a watermark is put on the video, the sound stays the same', { skip }, async () => {
  const wm = { type: 'text', text: 'My Shop', color: 'white', position: 'bottom-right', size: 40, opacity: 100 };
  const layer = (w, h) => markLayer(w, h, wm, null);
  const DARK = ['-f', 'lavfi', '-i', 'color=c=0x202020:s=320x180:r=30:d=1'];
  const HLG = ['-vf', 'format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv', '-c:v', 'libx265', '-tag:v', 'hvc1', '-x265-params', 'log-level=none']; // like an iPhone
  const kinds = [['mov', ['-c:v', 'libx264', '-pix_fmt', 'yuv420p'], 'aac', true], ['mp4', HLG, 'aac'], ['webm', ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p'], 'libopus'], ['mkv', ['-c:v', 'libx264', '-pix_fmt', 'yuv420p'], 'aac']];
  for (const [kind, codec, audio, turned] of kinds) {
    const flat = at(`mark-flat.${kind}`), from = at(`mark.${kind}`), to = at(`mark-out.${kind}`);
    ff(...DARK, ...SOUND, ...codec, '-c:a', audio, ...PRIVATE, flat);
    ff(...(turned ? ['-display_rotation', '90'] : []), '-i', flat, '-c', 'copy', ...PRIVATE, from);
    await cleanVideo(from, to, kind, layer);
    assert.deepEqual(await hiddenInVideo(to, kind), [], kind);
    for (const t of ['secret', 'x264', 'x265', 'iPhone']) assert.ok(!readFileSync(to).includes(t), `${kind} ${t}`);
    const [w, h] = turned ? [180, 320] : [320, 180];
    // The last picture, in grey: bright letters bottom right, nothing top left.
    const grey = execFileSync('ffmpeg', ['-v', 'error', '-i', to, '-vf', 'format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1e9 }).subarray(-w * h);
    const max = (x0, y0) => { let m = 0; for (let y = y0; y < y0 + h / 2; y++) for (let x = x0; x < x0 + w / 2; x++) m = Math.max(m, grey[y * w + x]); return m; };
    assert.ok(max(w / 2, h / 2) > 150 && max(0, 0) < 80, `${kind} ${max(w / 2, h / 2)} ${max(0, 0)}`);
    const sound = (f) => ff('-i', f, '-map', '0:a', '-c', 'copy', '-f', 'md5', '-');
    assert.equal(sound(to), sound(from), kind);
    const look = (f) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', f])).streams[0];
    assert.equal(look(to).nb_read_frames, '30', kind);
    if (kind === 'mp4') for (const f of [from, to]) {
      const v = look(f);
      assert.deepEqual([v.codec_tag_string, v.pix_fmt, v.color_transfer, v.color_primaries], ['hvc1', 'yuv420p10le', 'arib-std-b67', 'bt2020']);
    }
  }
});

test('an AI tag in a video is found and removed', { skip }, async () => {
  ff(...PICTURE, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', at('ai.mp4'));
  const tag = Buffer.concat([Buffer.alloc(4), Buffer.from('uuid'), Buffer.from('d8fec3d61b0e483c92975828877ec481', 'hex'), Buffer.from('c2pa.claim')]);
  tag.writeUInt32BE(tag.length);
  appendFileSync(at('ai.mp4'), tag);
  assert.ok((await cleanVideo(at('ai.mp4'), at('ai-out.mp4'), 'mp4')).includes('ai'));
  assert.ok(!readFileSync(at('ai-out.mp4')).includes('c2pa'));
});

test('files that are not videos give a clear message', { skip }, async () => {
  writeFileSync(at('text.mp4'), 'hello');
  writeFileSync(at('list.mp4'), '#EXTM3U\n#EXTINF:1,\n/etc/hosts\n');
  writeFileSync(at('broken.mp4'), Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftypisom0000junkjunk')]));
  copyFileSync(new URL('./sample.jpg', import.meta.url), at('photo.mp4'));
  for (const f of ['text.mp4', 'list.mp4', 'photo.mp4']) await assert.rejects(videoKind(at(f)), /could not be read/, f);
  await assert.rejects(cleanVideo(at('broken.mp4'), at('x.mp4'), 'mp4'), /could not be read/);
});
