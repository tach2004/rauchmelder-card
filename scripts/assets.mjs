import { createHash } from 'node:crypto';

// These are the reviewed, public image files used by the card and its editor.
export const artwork = [
  {
    token: '__EMBED_HOUSE__', path: 'src/assets/house-cutaway.webp',
    width: 1672, height: 941, alpha: false,
    digest: '02ba4635e0516555d875a3a8552cc1e35a281315162c83ae2ffc02620e9b2ead'
  },
  {
    token: '__EMBED_DETECTOR__', path: 'src/assets/smoke-detector.webp',
    width: 768, height: 554, alpha: true,
    digest: '4eb81c2ef28767f2c4495d61e084911e767975218e912fe8ae5bb6472aca7683'
  },
  {
    token: '__EMBED_CEILING__', path: 'src/assets/smoke-detector-ceiling.webp',
    width: 256, height: 189, alpha: true,
    digest: '5b33dcb2c100e9046b0f5cf513618655a1277428d5cc77194eb281388e5eae82'
  }
];
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function verifyArtwork(spec, bytes) {
  if (sha256(bytes) !== spec.digest || bytes.toString('ascii', 0, 4) !== 'RIFF' ||
      bytes.readUInt32LE(4) !== bytes.length - 8 || bytes.toString('ascii', 8, 12) !== 'WEBP') {
    throw Error('Unapproved WebP image');
  }
  const chunks = [];
  for (let offset = 12; offset < bytes.length;) {
    const kind = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const data = offset + 8;
    chunks.push(kind);
    if (kind === 'VP8 ' && ((bytes.readUInt16LE(data + 6) & 0x3fff) !== spec.width ||
        (bytes.readUInt16LE(data + 8) & 0x3fff) !== spec.height)) throw Error('Unexpected WebP dimensions');
    if (kind === 'VP8X' && (bytes[data] !== 0x10 || bytes.readUIntLE(data + 4, 3) + 1 !== spec.width ||
        bytes.readUIntLE(data + 7, 3) + 1 !== spec.height)) throw Error('Unexpected WebP features');
    offset = data + size + (size % 2);
    if (offset > bytes.length) throw Error('Invalid WebP chunk');
  }
  const expected = spec.alpha ? ['VP8X', 'ALPH', 'VP8 '] : ['VP8 '];
  if (chunks.join('|') !== expected.join('|')) throw Error('Unexpected WebP chunks');
}
