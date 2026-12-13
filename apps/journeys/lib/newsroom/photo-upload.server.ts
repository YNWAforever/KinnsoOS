import sharp from 'sharp';
import { object } from '../api/validation';
import type { Photo } from './contracts';

const MAX_FILE = 4_000_000;
const MAX_REQUEST = MAX_FILE + 65_536;
const fields = ['credit', 'source', 'license', 'confirmed'];

function clean(value: unknown, max: number) {
  if (typeof value !== 'string' || !value.trim() || [...value.trim()].length > max ||
    /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) throw new Error('INVALID');
  return value.trim();
}

// Source is a plain attribution or a link. Never fetch an editor-supplied URL.
export function photoRights(value: unknown): Pick<Photo,'credit'|'source'|'license'> & { confirmed: true } {
  const input = object(value, fields);
  if (input.confirmed !== true) throw new Error('INVALID');
  const source = clean(input.source, 500);
  if (/^(?:[a-z][a-z0-9+.-]*:|[\\/])/i.test(source)) {
    if (!/^https:\/\/[^@/?#\s\\]+(?:[/?#][^\s\\]*)?$/i.test(source)) throw new Error('INVALID');
    new URL(source);
  }
  return { credit: clean(input.credit, 200), source, license: clean(input.license, 200), confirmed: true };
}

// Bound the stream before multipart parsing, even without a truthful Content-Length.
async function multipart(request: Request) {
  const contentType = request.headers.get('content-type') ?? '';
  if (!/^multipart\/form-data\s*;/i.test(contentType) ||
    Number(request.headers.get('content-length')) > MAX_REQUEST || !request.body) throw new Error('INVALID');
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_REQUEST);
  let used = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (used + value.length > MAX_REQUEST) {
        await reader.cancel();
        throw new Error('INVALID');
      }
      bytes.set(value, used);
      used += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  const form = await new Response(bytes.subarray(0, used), {
    headers: { 'Content-Type': contentType },
  }).formData();
  const expected = ['file', ...fields];
  if ([...form.keys()].length !== expected.length || expected.some(key => !form.has(key))) throw new Error('INVALID');
  return form;
}

function format(bytes: Buffer) {
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpeg';
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') {
    // Some PNG loaders silently take only the first APNG frame.
    for (let pos = 8; pos + 12 <= bytes.length; pos += 12 + bytes.readUInt32BE(pos)) {
      if (bytes.toString('latin1', pos + 4, pos + 8) === 'acTL') throw new Error('INVALID');
    }
    return 'png';
  }
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  throw new Error('INVALID');
}

export async function photoUpload(request: Request) {
  const form = await multipart(request);
  const rights = photoRights({
    credit: form.get('credit'), source: form.get('source'), license: form.get('license'),
    confirmed: form.get('confirmed') === 'true',
  });
  const file = form.get('file');
  if (!(file instanceof File) || !file.size || file.size > MAX_FILE) throw new Error('INVALID');
  const name = file.name.split(/[\\/]/).pop()!.replace(/\.[^.]*$/, '');
  const filename = clean(name, 156) + '.jpg';
  const bytes = Buffer.from(await file.arrayBuffer());
  const kind = format(bytes);
  if (file.type !== 'image/' + kind) throw new Error('INVALID');

  const image = sharp(bytes, { limitInputPixels: 24_000_000, failOn: 'warning' });
  const meta = await image.metadata();
  if (meta.format !== kind || (meta.pages ?? 1) !== 1 ||
    meta.width > 12000 || meta.height > 12000) throw new Error('INVALID');

  // Apply EXIF orientation to the pixels. Sharp strips metadata by default.
  for (const [side, quality] of [[2400, 84], [1600, 76], [1024, 70]]) {
    const { data, info } = await image.clone().autoOrient()
      .resize(side, side, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#fff' }).jpeg({ quality }).timeout({ seconds: 5 })
      .toBuffer({ resolveWithObject: true });
    if (data.length <= 1_000_000) {
      return { p_input: { ...rights, filename, width: info.width, height: info.height },
        p_jpeg: data.toString('base64') };
    }
  }
  throw new Error('INVALID');
}
