import { Clean, Product, Settings, Shot } from './models.js';
import { listOld, remove } from './files.js';

export const KEEP_HOURS = Number(process.env.KEEP_HOURS) || 24;

export async function removeProduct(product) {
  const shots = await Shot.find({ product: product._id });
  await Shot.deleteMany({ product: product._id });
  await product.deleteOne();
  await Promise.all([...product.photos, ...shots].map((x) => remove(x.file)));
}

export async function removeClean(item) {
  await item.deleteOne();
  await remove(item.file);
}

// Photos are only here to be downloaded. After KEEP_HOURS everything about them is deleted; accounts, settings and logos stay.
export async function cleanUp() {
  const end = new Date(Date.now() - KEEP_HOURS * 3600_000);
  for (const product of await Product.find({ createdAt: { $lt: end } })) await removeProduct(product);
  for (const old of await Clean.find({ createdAt: { $lt: end } })) await removeClean(old);
  // Files nothing points to any more, for example after a crash.
  const [products, shots, settings, cleaned] = await Promise.all([Product.find().lean(), Shot.find().lean(), Settings.find().lean(), Clean.find().lean()]);
  const used = new Set(['sample.jpg', ...products.flatMap((p) => p.photos.map((x) => x.file)), ...shots.map((s) => s.file), ...cleaned.map((c) => c.file),
    ...settings.flatMap((s) => [s.watermark?.logo, s.watermark?.logoSource])]);
  for (const name of await listOld(end)) if (!used.has(name)) await remove(name);
}

export async function startCleanup() {
  await cleanUp();
  setInterval(() => cleanUp().catch((e) => console.error('Clean-up:', e)), 10 * 60_000).unref();
}
