import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { artwork, sha256, verifyArtwork } from './assets.mjs';

class PrivacyError extends Error {}

const git = args => execFileSync('git', args, {
  stdio: ['ignore', 'pipe', 'pipe'],
  maxBuffer: 32 * 1024 * 1024
});
const allow = /^(?:\.gitignore|\.gitattributes|AGENTS\.md|SPEC\.md|README\.md|LICENSE|SECURITY\.md|package(?:-lock)?\.json|tsconfig\.json|hacs\.json|src\/[a-z-]+\.ts|blueprints\/automation\/rauchmelder_backend\/[a-z-]+\.yaml|dist\/rauchmelder-card\.js|scripts\/[a-z-]+\.mjs|tests\/[a-z.-]+\.mjs|docs\/[a-z-]+\.md|examples\/[a-z-]+\.yaml|\.github\/workflows\/[a-z-]+\.yml)$/;
const backendPaths = /^(?:custom_components\/rauchmelder_backend\/(?:__init__\.py|alarm_rules\.py|button\.py|config_flow\.py|const\.py|coordinator\.py|notifications\.py|reservations\.py|storage\.py|websocket_api\.py|manifest\.json|strings\.json|translations\/(?:de|en)\.json)|scripts\/package-backend\.py|tests\/backend-ha\.py)$/;
const artworkByPath = new Map(artwork.map(item => [item.path, item]));
const screenshotPath = 'docs/dashboard.png';
const screenshotDigest = 'e14813c56dfd7c356375aa88306a6fd9739986f47ec6041db543ed2e9c305c10';
const historicalScreenshotDigests = new Set([
  'be20928464c60075b87b6fd4ac8a8eb245b15d606a5a7f369fbddcf5c485614f',
  '03501047f3fd7d5cb94951dc9661d1336b2ecfdb6aef2cffc373cdaf0b76c4fd',
  '827e867599228b55d40103bb79d8bf9e41796640ed2332fceb387e688942c793',
  'f0823a1906970dd5eaa197eac26e785e1683b843a19a8b298fbf0d08457d606a',
  '9102e0048c1230cdd093328a4e6ab4b2de4fc5940adf0f8193880969d851d42f',
  '9099e258b14f60fe990a3b4afc5d19762ca779afa77832961cff42a424d46be9',
  'a02623611bfe7a55a5a26716d9674ff8539aa0e278c6fb36efe149af654d9635'
]);

function allowedPath(path) {
  return allow.test(path) || backendPaths.test(path) || artworkByPath.has(path) || path === screenshotPath || path === 'blueprints/automation/rauchmelder_backend/rauchmelder_ha_benachrichtigungen.yaml';
}

function inspectScreenshot(bytes, historical) {
  const digest = sha256(bytes);
  const approved = digest === screenshotDigest || (historical && historicalScreenshotDigests.has(digest));
  if (!approved || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new PrivacyError('Unreviewed screenshot');
  }
  const allowedChunks = new Set(['IHDR', 'IDAT', 'IEND', 'sRGB', 'gAMA', 'cHRM']);
  let offset = 8;
  while (offset < bytes.length) {
    const size = bytes.readUInt32BE(offset);
    const kind = bytes.toString('ascii', offset + 4, offset + 8);
    if (!allowedChunks.has(kind)) throw new PrivacyError('Unexpected screenshot metadata');
    offset += size + 12;
    if (offset > bytes.length || (kind === 'IEND' && offset !== bytes.length)) {
      throw new PrivacyError('Invalid screenshot data');
    }
  }
}

const allowedDomains = new Set(['users.noreply.github.com', 'example.com', 'example.org', 'example.net', 'invalid']);
const rules = [
  ['private key', /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/],
  ['access credential', /(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}/],
  ['cloud credential', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['private network address', /\b(?:192\.168|10\.(?:\d{1,3})|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/],
  ['private hostname', /https?:\/\/[a-z0-9.-]+\.(?:local|internal|lan|home\.arpa)\b/i],
  ['MAC address', /\b(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}\b/],
  ['local user path', /(?:\/home\/|\/Users\/|[A-Za-z]:\\Users\\)[^\s/\\]+/],
  ['embedded binary image', /data:image\/[a-z+.-]+[;,][A-Za-z0-9+/=]{100,}/i],
  ['embedded image', /data:image\/[a-z0-9+.-]+(?:;base64)?,[A-Za-z0-9+/%=]{4,}/i],
  ['source map reference', /[#@]\s+sourceMappingURL\s*=/],
  ['secret assignment', /\b(?:password|client_secret|api_key|access_token)\s*[:=]\s*["'][^"'\n]{8,}["']/i]
];

function inspectText(text) {
  for (const [label, pattern] of rules) {
    if (pattern.test(text)) throw new PrivacyError('Possible ' + label);
  }
  for (const match of text.matchAll(/[A-Z0-9._%+-]+@(?:[A-Z0-9-]+\.)+[A-Z]{2,}/gi)) {
    if (!allowedDomains.has(match[0].split('@')[1].toLowerCase())) {
      throw new PrivacyError('Unexpected email address');
    }
  }
}

function inspectFile(path, bytes, historical = false) {
  const asset = artworkByPath.get(path);
  if (asset) return verifyArtwork(asset, bytes);
  if (path === screenshotPath) return inspectScreenshot(bytes, historical);
  if (!(allow.test(path) || backendPaths.test(path) || path === 'blueprints/automation/rauchmelder_backend/rauchmelder_ha_benachrichtigungen.yaml') || bytes.includes(0)) throw new PrivacyError('Unexpected path or binary file');
  let text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (path === 'dist/rauchmelder-card.js') {
    // Remove only exact, previously reviewed image bytes from the text scan.
    text = text.replace(/(["'])data:image\/webp;base64,([A-Za-z0-9+/]+={0,2})\1/g, (match, quote, payload) => {
      const image = Buffer.from(payload, 'base64');
      if (image.toString('base64') !== payload || !artwork.some(item => item.digest === sha256(image))) {
        throw new PrivacyError('Unapproved embedded image');
      }
      return quote + quote;
    });
  }
  inspectText(text);
  if (/^(?:src|dist|examples|tests|scripts|custom_components)\//.test(path)) {
    for (const match of text.matchAll(/\b(?:sensor|binary_sensor|switch|select|alarm_control_panel)\.([a-z0-9_]+)\b/g)) {
      if (!match[1].startsWith('demo_')) throw new PrivacyError('Non-demo entity identifier');
    }
  }
  if (path === 'package.json') {
    const manifest = JSON.parse(text);
    const hooks = ['preinstall', 'install', 'postinstall', 'prepare', 'prepack', 'postpack', 'preversion', 'version', 'postversion'];
    if (hooks.some(hook => manifest.scripts?.[hook])) throw new PrivacyError('Unexpected lifecycle hook');
  }
  if (path.startsWith('.github/workflows/') && /\btoJSON\s*\(\s*secrets\s*\)|pull_request_target\s*:/i.test(text)) {
    throw new PrivacyError('Unsafe workflow pattern');
  }
}

function walk(dir = '') {
  return readdirSync(dir || '.', { withFileTypes: true }).flatMap(entry => {
    if (!dir && ['.git', 'node_modules'].includes(entry.name)) return [];
    const path = dir ? dir + '/' + entry.name : entry.name;
    return entry.isDirectory() ? walk(path) : [path];
  });
}

function gitEntries(args) {
  return git(args).toString().split('\0').filter(Boolean).map(entry => {
    const separator = entry.indexOf('\t');
    const path = entry.slice(separator + 1);
    const parts = entry.slice(0, separator).split(' ');
    if (!allowedPath(path)) throw new PrivacyError('Unexpected repository path');
    if (!['100644', '100755'].includes(parts[0])) throw new PrivacyError('Unexpected file mode');
    return { path, parts };
  });
}

function approvedIdentity(name, email, owner) {
  if (name === 'GitHub' && email === ['noreply', 'github.com'].join('@')) return true;
  if (name !== owner && name !== 'github-actions[bot]') return false;
  const [address, domain, extra] = email.toLowerCase().split('@');
  return domain === 'users.noreply.github.com' && extra === undefined &&
    address.replace(/^\d+\+/, '') === name.toLowerCase();
}

function inspectHistory() {
  const owner = process.env.PUBLIC_GIT_NAME;
  if (!owner) throw new PrivacyError('PUBLIC_GIT_NAME must contain the approved public GitHub username');
  for (const ref of git(['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/tags']).toString().trim().split('\n').filter(Boolean)) {
    inspectText(ref);
    if (!ref.startsWith('refs/tags/')) continue;
    const target = git(['rev-parse', ref + '^{}']).toString().trim();
    if (git(['cat-file', '-t', target]).toString().trim() !== 'commit') throw new PrivacyError('Unexpected tag target');
    let object = ref;
    while (git(['cat-file', '-t', object]).toString().trim() === 'tag') {
      const tag = git(['cat-file', 'tag', object]).toString();
      const separator = tag.indexOf('\n\n');
      const header = tag.slice(0, separator);
      const tagger = /^tagger (.+) <([^>]+)> [0-9]+ [+-][0-9]{4}$/m.exec(header);
      if (!tagger || !approvedIdentity(tagger[1], tagger[2], owner)) throw new PrivacyError('Unapproved Git tagger identity');
      inspectText(/^tag (.+)$/m.exec(header)?.[1] ?? '');
      inspectText(tag.slice(separator + 2));
      object = /^object ([0-9a-f]+)$/m.exec(header)[1];
    }
  }
  // Scan the full ancestry of the checked-out commit, not unrelated fetched branches.
  const commits = git(['rev-list', 'HEAD']).toString().trim().split('\n');
  const scanned = new Set();
  for (const sha of commits) {
    const [author, authorEmail, committer, committerEmail, message] = git([
      'show', '-s', '--format=%an%x00%ae%x00%cn%x00%ce%x00%B', sha
    ]).toString().split('\0');
    if (!approvedIdentity(author, authorEmail, owner) || !approvedIdentity(committer, committerEmail, owner)) {
      throw new PrivacyError('Unapproved Git author/committer identity');
    }
    const inspectedMessage = message.split(/\r?\n/).filter(line =>
      line.trim() !== ['Co-authored-by: GitHub <noreply', 'github.com>'].join('@')
    ).join('\n');
    if (/(?:co-authored-by|signed-off-by):/i.test(inspectedMessage)) {
      throw new PrivacyError('Commit message identity trailer requires manual review');
    }
    inspectText(inspectedMessage);
    for (const { path, parts: [, type, blob] } of gitEntries(['ls-tree', '-rz', sha])) {
      if (type !== 'blob') throw new PrivacyError('Unexpected historical file type');
      const key = path + '\0' + blob;
      if (scanned.has(key)) continue;
      inspectFile(path, git(['cat-file', 'blob', blob]), true);
      scanned.add(key);
    }
  }
}

try {
  const inGit = existsSync('.git');
  const entries = inGit ? gitEntries(['ls-files', '--stage', '-z']) : walk().map(path => ({ path }));
  if (inGit) {
    for (const path of git(['ls-files', '--others', '--exclude-standard', '-z']).toString().split('\0').filter(Boolean)) {
      entries.push({ path });
    }
  }
  for (const { path, parts } of entries) {
    if (!lstatSync(path).isFile()) throw new PrivacyError('Unexpected symlink or special file');
    inspectFile(path, readFileSync(path));
    if (parts && process.argv.includes('--staged')) {
      const [, blob, stage] = parts;
      if (stage !== '0') throw new PrivacyError('Unmerged Git index entry');
      inspectFile(path, git(['cat-file', 'blob', blob]));
    }
  }
  if (inGit && process.argv.includes('--history')) inspectHistory();
  console.log('Privacy gate: ' + entries.length + ' files checked; manual review still required.');
} catch (error) {
  const reason = error instanceof PrivacyError ? error.message : 'Unable to read or validate repository data';
  console.error('Privacy gate blocked publication: ' + reason);
  process.exitCode = 1;
}
