import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { artwork, verifyArtwork } from '../scripts/assets.mjs';

test('the installed module contains the exact reviewed image for every role', () => {
  const context = {
    window: {}, HTMLElement: class {},
    customElements: { get() {}, define() {} }
  };
  runInNewContext(readFileSync('dist/rauchmelder-card.js', 'utf8'), context);
  const { house, detector, ceiling } = context.Rauchmelder.assets;
  const images = [house, detector, ceiling];
  for (const [index, asset] of artwork.entries()) {
    const source = readFileSync(asset.path);
    verifyArtwork(asset, source);
    assert.ok(images[index] === 'data:image/webp;base64,' + source.toString('base64'), 'image bytes changed');
  }
});
