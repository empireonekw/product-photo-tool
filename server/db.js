import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import mongoose from 'mongoose';

let local;

// On the server MONGODB_URI is set. On your own computer it can stay empty:
// a real MongoDB is then started by this tool. Its data stays in data/mongodb, the program in ~/.cache.
export async function connect(root) {
  let uri = process.env.MONGODB_URI;
  if (!uri) {
    const { MongoMemoryServer } = await import('mongodb-memory-server-core');
    const dbPath = path.join(root, 'data', 'mongodb');
    await mkdir(dbPath, { recursive: true });
    console.log('Starting the local MongoDB (the first time ever it is downloaded, about a minute)...');
    local = await MongoMemoryServer.create({
      instance: { dbPath, storageEngine: 'wiredTiger', ip: '127.0.0.1' },
    });
    uri = local.getUri('phototool');
  }
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
}

export async function disconnect() {
  await mongoose.disconnect();
  await local?.stop({ doCleanup: false });
}
