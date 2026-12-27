const URL = 'https://openrouter.ai/api/v1/images';
export const MODEL = process.env.IMAGE_MODEL || 'black-forest-labs/flux-3-image-klein';
export const PRICES = { '1K': 0.009, '2K': 0.014 }; // dollars per picture, OpenRouter, Dec 2026

const RATIOS = { '1:1': 1, '4:3': 4 / 3, '3:4': 3 / 4, '3:2': 1.5, '2:3': 2 / 3, '5:4': 1.25, '4:5': 0.8, '16:9': 16 / 9, '9:16': 9 / 16 };

export function nearestRatio(width, height) {
  const off = (r) => Math.abs(Math.log(r / (width / height)));
  return Object.keys(RATIOS).reduce((best, k) => (off(RATIOS[k]) < off(RATIOS[best]) ? k : best));
}

export class AiError extends Error {
  constructor(message, retry = false) {
    super(message);
    this.retry = retry;
  }
}

export async function makePicture({ prompt, photo, resolution, ratio }) {
  const body = {
    model: MODEL, prompt, resolution, aspect_ratio: ratio, n: 1,
    input_references: [{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${photo.toString('base64')}` } }],
  };
  let res;
  try {
    res = await fetch(URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(150_000),
    });
  } catch {
    throw new AiError('The image service did not answer. Try again.', true);
  }
  if (!res.ok) {
    console.error('OpenRouter', res.status, (await res.text()).slice(0, 300));
    if (res.status === 401) throw new AiError('The API key is wrong or has expired.');
    if (res.status === 402) throw new AiError('No OpenRouter credit left. Add credit, then press Redo.');
    if (res.status === 429) throw new AiError('The image service is busy. Try again in a minute.', true);
    if (res.status >= 500) throw new AiError('The image service had a problem. Try again.', true);
    throw new AiError(`The image service refused this photo (error ${res.status}).`);
  }
  try {
    const data = await res.json();
    const image = Buffer.from(data.data[0].b64_json, 'base64');
    if (!image.length) throw new Error('empty');
    return { image, cost: Number(data.usage?.cost) || PRICES[resolution] };
  } catch {
    throw new AiError('The image service sent no picture. Try again.', true);
  }
}

const LOOK_URL = 'https://openrouter.ai/api/v1/chat/completions';
export const LOOK_MODEL = process.env.LOOK_MODEL || 'qwen/qwen4-35b-a3b';
const LOOK = 'You sort pictures for an online shop. First list in a few words what was added with a design program on top of or around the photo: ' +
  'measurements, size lines or arrows, headlines or explaining text, icons, inset pictures, or several photos in one layout. ' +
  'Not added are things in the scene or on the product (a clock face, an engraving, a label, a printed mug). ' +
  'A small logo, a watermark or a few stray letters do not count either. If nothing counts, say "nothing". ' +
  'Then write the last line: GUIDE if something counts, or PHOTO if nothing counts.';

// Finds size guides and pictures with explaining text. One answer is sometimes wrong, so three vote.
export async function isGuide(photo) {
  const votes = await Promise.all([look(photo), look(photo), look(photo)]);
  return { guide: votes.filter((v) => v.guide).length >= 2, cost: votes.reduce((n, v) => n + v.cost, 0) };
}

// If a check does not work it counts as a normal photo.
async function look(photo) {
  try {
    const res = await fetch(LOOK_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: LOOK_MODEL, temperature: 0, max_tokens: 200, reasoning: { enabled: false },
        messages: [{ role: 'user', content: [{ type: 'text', text: LOOK }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${photo.toString('base64')}` } }] }],
      }),
      signal: AbortSignal.timeout(12_000),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(data).slice(0, 200)}`);
    return { guide: /GUIDE\W*$/.test(data.choices[0].message.content.trim()), cost: Number(data.usage?.cost) || 0 };
  } catch (e) {
    console.error('Size guide check:', e.message);
    return { guide: false, cost: 0 };
  }
}
