import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';

let folder;

export async function openFiles(dataDir) {
  folder = path.join(dataDir, 'pictures');
  await mkdir(folder, { recursive: true });
}
export const newName = (ext) => `${randomUUID()}.${ext}`;
export const where = (name = '') => path.join(folder, path.basename(name));
export async function save(buffer, ext) {
  const name = newName(ext);
  await writeFile(where(name), buffer);
  return name;
}
export const load = (name) => readFile(where(name));
export const remove = (name) => (name ? rm(where(name), { force: true }) : undefined);
export async function listOld(before) {
  const names = await readdir(folder);
  const times = await Promise.all(names.map((n) => stat(path.join(folder, n)).then((s) => s.mtime, () => new Date())));
  return names.filter((_, i) => times[i] < before);
}
