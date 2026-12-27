import mongoose from 'mongoose';
import { LENS } from './angles.js';

const { Schema, model } = mongoose;
const number = (def, min, max) => ({ type: Number, default: def, min, max });

// The first one is the default. 'photo' keeps the shape of the photo.
export const RATIOS = ['1:1', '4:5', '3:4', '2:3', '5:4', '4:3', '3:2', '16:9', '9:16', 'photo'];
export const POSITIONS = ['top-left', 'top-right', 'middle-center', 'bottom-left', 'bottom-right', 'repeat'];

const OWNER = { type: Schema.Types.ObjectId, ref: 'User', index: true };

export const User = model('User', new Schema({
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true }, // salt and scrypt hash, never the password itself
}, { timestamps: true }));
export const Secret = model('Secret', new Schema({ _id: String, value: String }));

// One per user, _id is the user's id.
export const Settings = model('Settings', new Schema({
  _id: String,
  watermark: {
    on: { type: Boolean, default: false },
    type: { type: String, enum: ['text', 'logo'], default: 'text' },
    text: { type: String, default: '', maxlength: 60 },
    logo: { type: String, default: '' }, // the file that is used
    logoSource: { type: String, default: '' }, // the file as uploaded
    logoCut: { type: String, enum: ['none', 'around', 'all'], default: 'none' },
    color: { type: String, enum: ['white', 'black'], default: 'white' },
    position: { type: String, enum: POSITIONS, default: 'bottom-right' },
    size: number(25, 10, 80),
    opacity: number(60, 5, 100),
  },
  lens: { type: String, enum: Object.keys(LENS), default: 'medium' },
  edges: { on: { type: Boolean, default: false }, strength: number(30, 0, 100), clear: number(65, 10, 90) },
  resolution: { type: String, enum: ['1K', '2K'], default: '2K' },
  originals: { type: Boolean, default: true },
}, { minimize: false }));

export const Product = model('Product', new Schema({
  user: OWNER,
  name: { type: String, required: true, trim: true, maxlength: 80 },
  angles: [String],
  perPhoto: { type: Number, default: 1, min: 1, max: 10 },
  ratio: { type: String, enum: RATIOS, default: RATIOS[0] },
  wall: { type: Boolean, default: false },
  keepGuides: { type: Boolean, default: true },
  background: { mode: { type: String, enum: ['same', 'new'], default: 'same' }, text: { type: String, default: '', trim: true, maxlength: 200 } },
  photos: [{ file: String, width: Number, height: Number, order: Number, hidden: { type: [String], default: undefined } }],
}, { timestamps: true }));

const shot = new Schema({
  user: OWNER,
  product: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
  photo: { type: Schema.Types.ObjectId, required: true },
  angle: { type: String, required: true },
  status: { type: String, enum: ['queued', 'working', 'done', 'failed'], default: 'queued', index: true },
  tries: { type: Number, default: 0 },
  file: { type: String, default: '' },
  cost: { type: Number, default: 0 }, // everything spent on this picture, redos included
  error: { type: String, default: '' },
  keep: { type: Boolean, default: true },
}, { timestamps: true });
export const Shot = model('Shot', shot);

// One line per paid picture (or per size guide check). It stays when a product is deleted, so the total and the daily limit stay right.
export const Spend = model('Spend', new Schema({ user: OWNER, cost: Number, check: { type: Boolean, default: false }, at: { type: Date, default: Date.now, index: true } }));

// A photo or video from "Watermark & clean". Only the finished file is kept. While a video is worked on, `file` is the one that was added.
export const Clean = model('Clean', new Schema({
  user: OWNER,
  name: { type: String, required: true },
  type: { type: String, enum: ['photo', 'video'], required: true },
  status: { type: String, enum: ['working', 'done', 'failed'], default: 'done' },
  error: { type: String, default: '' },
  file: { type: String, default: '' },
  size: { type: Number, required: true },
  marked: { type: Boolean, default: false },
  removed: [String],
}, { timestamps: true }));

export const getSettings = async (user) =>
  Settings.findByIdAndUpdate(String(user), {}, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });

// Before there were accounts everything belonged to nobody. The first account gets it.
export async function claimOldData(user) {
  const old = await Settings.findById('main').lean();
  if (old) {
    await Settings.create({ ...old, _id: String(user._id) });
    await Settings.deleteOne({ _id: 'main' });
  }
  for (const Model of [Product, Shot, Spend]) await Model.updateMany({ user: null }, { user: user._id });
}
