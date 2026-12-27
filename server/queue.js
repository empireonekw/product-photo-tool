import { promptFor } from './angles.js';
import { AiError, makePicture, nearestRatio } from './ai.js';
import { Product, Shot, Spend, getSettings } from './models.js';
import { load, remove, save } from './files.js';
import { forAi } from './pictures.js';

const AT_ONCE = 8;
const TRIES = 3;
let running = 0;

async function work(shot) {
  try {
    const [product, settings] = await Promise.all([Product.findById(shot.product), getSettings(shot.user)]);
    const main = product?.photos.id(shot.photo);
    if (!main) return;
    const { image, cost } = await makePicture({
      prompt: promptFor(shot.angle, { background: product.background, lens: settings.lens, wall: product.wall }),
      photo: await forAi(await load(main.file)),
      resolution: settings.resolution,
      ratio: product.ratio === 'photo' ? nearestRatio(main.width, main.height) : product.ratio,
    });
    await Spend.create({ user: shot.user, cost });
    const file = await save(image, 'img');
    const before = await Shot.findOneAndUpdate({ _id: shot._id }, { status: 'done', file, error: '', $inc: { cost } });
    await remove(before ? before.file : file); // the older version, or this one if the product was deleted meanwhile
  } catch (e) {
    if (!(e instanceof AiError)) console.error('Picture failed:', e);
    const again = e instanceof AiError && e.retry && shot.tries < TRIES;
    if (again) await new Promise((r) => setTimeout(r, shot.tries * 4000));
    await Shot.updateOne({ _id: shot._id }, again
      ? { status: 'queued' }
      : { status: 'failed', error: e instanceof AiError ? e.message : 'Something went wrong. Press Redo.' });
  }
}

export async function runQueue() {
  while (running < AT_ONCE) {
    running++;
    let shot;
    try {
      shot = await Shot.findOneAndUpdate({ status: 'queued' }, { status: 'working', $inc: { tries: 1 } },
        { sort: { createdAt: 1 }, returnDocument: 'after' });
    } catch (e) {
      console.error('Queue:', e.message);
    }
    if (!shot) {
      running--;
      return;
    }
    work(shot).catch((e) => console.error('Queue:', e)).finally(() => {
      running--;
      runQueue();
    });
  }
}

// Pictures that were being made when the tool was closed start again, but never more than TRIES times.
export async function resumeQueue() {
  await Shot.updateMany({ status: 'working', tries: { $gte: TRIES } }, { status: 'failed', error: 'The tool was closed while making this. Press Redo.' });
  await Shot.updateMany({ status: 'working' }, { status: 'queued' });
  runQueue();
}
