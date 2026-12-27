// Videos can take minutes, so they are finished in the background while the page shows them as "working".
import { stat } from 'node:fs/promises';
import { newName, remove, where } from './files.js';
import { Clean } from './models.js';
import { PhotoError, markLayer } from './pictures.js';
import { cleanVideo } from './video.js';

const AT_ONCE = 2; // saving a video again keeps the whole processor busy
const waiting = [];
let running = 0;

async function work({ item, kind, wm, logo }) {
  if (!(await Clean.exists({ _id: item._id }))) return; // deleted while it was waiting
  const file = newName(kind);
  let result;
  try {
    const removed = await cleanVideo(where(item.file), where(file), kind, wm && ((w, h) => markLayer(w, h, wm, logo)));
    result = { status: 'done', file, removed, size: (await stat(where(file))).size };
  } catch (e) {
    if (!(e instanceof PhotoError)) console.error('Video failed:', e);
    await remove(file);
    result = { status: 'failed', file: '', size: 0, error: e instanceof PhotoError ? `The file ${e.message}.` : 'Something went wrong. Delete it and try again.' };
  }
  const before = await Clean.findOneAndUpdate({ _id: item._id }, result);
  if (!before) await remove(result.file); // deleted meanwhile
  await remove(item.file);
}

export function queueVideo(item, kind, { wm, logo }) {
  waiting.push({ item, kind, wm, logo });
  next();
}
function next() {
  while (running < AT_ONCE && waiting.length) {
    running++;
    work(waiting.shift()).catch((e) => console.error('Video queue:', e)).finally(() => { running--; next(); });
  }
}

// Videos that were being worked on when the tool was closed.
export async function endOldVideos() {
  for (const item of await Clean.find({ status: 'working' })) {
    await remove(item.file);
    await Clean.updateOne({ _id: item._id }, { status: 'failed', file: '', size: 0, error: 'The tool was closed while working on this. Add the video again.' });
  }
}
