import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { artwork, verifyArtwork } from './assets.mjs';

mkdirSync('dist', { recursive: true });
const directory = mkdtempSync(join('dist', '.build-'));
try {
  // Compile the namespace scripts in isolation, then assemble them in dependency order.
  execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json', '--outDir', directory],
    { stdio: 'inherit' });
  const { files } = JSON.parse(readFileSync('tsconfig.json', 'utf8'));
  const scripts = files.map(path => readFileSync(join(directory, basename(path, '.ts') + '.js'), 'utf8'));
  let bundle = '/*! Rauchmelder Card | MIT License */\n' + scripts.join('\n');
  for (const asset of artwork) {
    const bytes = readFileSync(asset.path);
    verifyArtwork(asset, bytes);
    if (bundle.split(asset.token).length !== 2) throw Error('Expected one asset placeholder');
    bundle = bundle.replace(asset.token, 'data:image/webp;base64,' + bytes.toString('base64'));
  }
  const target = 'dist/rauchmelder-card.js';
  if (process.argv.includes('--check')) {
    if (!readFileSync(target).equals(Buffer.from(bundle))) throw Error('Distribution differs from source');
  } else {
    const candidate = join(directory, 'bundle.js');
    writeFileSync(candidate, bundle);
    renameSync(candidate, target);
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
