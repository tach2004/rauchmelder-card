import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

class PrivacyError extends Error {}

const git = args => execFileSync('git', args, {
  stdio: ['ignore', 'pipe', 'pipe'],
  maxBuffer: 32 * 1024 * 1024
});
const allow = /^(?:\.gitignore|\.gitattributes|AGENTS\.md|SPEC\.md|README\.md|LICENSE|SECURITY\.md|package(?:-lock)?\.json|tsconfig\.json|hacs\.json|src\/[a-z-]+\.ts|dist\/rauchmelder-card\.js|scripts\/[a-z-]+\.mjs|tests\/[a-z.-]+\.mjs|docs\/[a-z-]+\.md|examples\/[a-z-]+\.yaml|\.github\/workflows\/[a-z-]+\.yml)$/;
const allowedDomains = new Set(['users.noreply.github.com', 'example.com', 'example.org', 'example.net', 'invalid']);
const rules = [
  ['private key', /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/],
  ['access credential', /(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}/],
  ['cloud credential', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['private network address', /\b(?:192\.168|10\.(?:\d{1,3})|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/],
  ['private hostname', /https?:\/\/[a-z0-9.-]+\.(?:local|internal|lan|home\.arpa)\b/i],
  ['MAC address', /\b(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}\b/],
  ['local user path', /(?:\/home\/|\/Users\/|[A-Za-z]:\\Users\\)[^\s/\\]+/],
  ['embedded image', /data:image\/[a-z+.-]+[;,][A-Za-z0-9+/=]{100,}/i],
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

function inspectFile(path, bytes) {
  if (!allow.test(path) || bytes.includes(0)) throw new PrivacyError('Unexpected path or binary file');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  inspectText(text);
  if (/^(?:src|dist|examples|tests)\//.test(path)) {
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
    if (!allow.test(path) || !['100644', '100755'].includes(parts[0])) {
      throw new PrivacyError('Unexpected path or file mode');
    }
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
  const commits = git(['rev-list', '--all', 'HEAD']).toString().trim().split('\n');
  const scanned = new Set();
  for (const sha of commits) {
    const [author, authorEmail, committer, committerEmail, message] = git([
      'show', '-s', '--format=%an%x00%ae%x00%cn%x00%ce%x00%B', sha
    ]).toString().split('\0');
    if (!approvedIdentity(author, authorEmail, owner) || !approvedIdentity(committer, committerEmail, owner)) {
      throw new PrivacyError('Unapproved Git author/committer identity');
    }
    if (/(?:co-authored-by|signed-off-by):/i.test(message)) {
      throw new PrivacyError('Commit message identity trailer requires manual review');
    }
    inspectText(message);
    for (const { path, parts: [, type, blob] } of gitEntries(['ls-tree', '-rz', sha])) {
      if (type !== 'blob') throw new PrivacyError('Unexpected historical file type');
      const key = path + '\0' + blob;
      if (scanned.has(key)) continue;
      inspectFile(path, git(['cat-file', 'blob', blob]));
      scanned.add(key);
    }
  }
}

try {
  const inGit = existsSync('.git');
  const entries = inGit ? gitEntries(['ls-files', '--stage', '-z']) : walk().map(path => ({ path }));
  for (const { path, parts } of entries) {
    if (!lstatSync(path).isFile()) throw new PrivacyError('Unexpected symlink or special file');
    inspectFile(path, readFileSync(path));
    if (inGit && process.argv.includes('--staged')) {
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
