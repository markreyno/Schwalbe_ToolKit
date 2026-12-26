import type { IncomingMessage } from 'node:http';
import { photoLimit, validateSample, type CountSample, type SamplePhotos } from '../shared/palletCounts';

export async function readCountUpload(req: IncomingMessage, touch: () => void) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.startsWith('multipart/form-data')) throw new Error('Expected pallet photos.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > photoLimit + 256 * 1024) throw new Error('Photos exceed 40 MB.');
    chunks.push(chunk);
    touch();
  }
  const form = await new Response(new Uint8Array(Buffer.concat(chunks)), {
    headers: { 'Content-Type': contentType }
  }).formData();
  const sample: CountSample = JSON.parse(String(form.get('sample')));
  validateSample(sample);
  const photos: SamplePhotos = {};
  for (const [key, value] of form.entries()) {
    if (key === 'sample') continue;
    if (!/^(pallet|label-\d{1,3})$/.test(key) || typeof value === 'string' || photos[key])
      throw new Error('Unexpected photo field.');
    photos[key] = new Uint8Array(await value.arrayBuffer());
  }
  return { sample, photos };
}

export function countFiles(sample: CountSample, photos: SamplePhotos) {
  const totals = validateSample(sample);
  const files = new Map<string, Uint8Array>();
  let size = 0;
  function photo(key: string) {
    const data = photos[key];
    if (!(data instanceof Uint8Array)) throw new Error('Missing ' + key + ' photograph.');
    size += data.length;
    if (size > photoLimit) throw new Error('Photos exceed 40 MB.');
    const signature = Buffer.from(data.subarray(0, 8)).toString('hex');
    const ext = signature.startsWith('ffd8ff') ? 'jpg' : signature === '89504e470d0a1a0a' ? 'png' : '';
    if (!ext) throw new Error('Choose a JPEG or PNG photograph.');
    const file = key + '.' + ext;
    files.set(file, data);
    return file;
  }
  const image = photo('pallet');
  const skus = sample.rows.map((row, i) => ({
    part_number: row.part.trim(), barcode: row.barcode.trim(), packages: row.packages,
    pieces_per_package: row.pieces, total_pieces: row.packages * row.pieces,
    visible_labels: row.visibleLabels, label_photo: row.labelPhoto ? photo('label-' + (i + 1)) : null
  }));
  if (Object.keys(photos).length !== files.size) throw new Error('Unexpected extra photograph.');
  return { files, inventory: { packaging: sample.packaging, layout: sample.layout, image, skus, totals } };
}
