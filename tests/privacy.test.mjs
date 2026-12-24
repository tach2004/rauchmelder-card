import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
const scanner=new URL('../scripts/privacy.mjs',import.meta.url);
function fixture(fn){const d=mkdtempSync(join(tmpdir(),'privacy-demo-'));try{mkdirSync(join(d,'scripts'));copyFileSync(scanner,join(d,'scripts/privacy.mjs'));copyFileSync(new URL('../scripts/assets.mjs',import.meta.url),join(d,'scripts/assets.mjs'));const run=(args=[],env={})=>spawnSync(process.execPath,['scripts/privacy.mjs',...args],{cwd:d,env:{...process.env,...env},encoding:'utf8'});const git=(...args)=>{const p=spawnSync('git',args,{cwd:d,encoding:'utf8',env:{...process.env,GIT_AUTHOR_NAME:'public-demo',GIT_AUTHOR_EMAIL:'public-demo@users.noreply.github.com',GIT_COMMITTER_NAME:'public-demo',GIT_COMMITTER_EMAIL:'public-demo@users.noreply.github.com'}});assert.equal(p.status,0);return p;};fn(d,run,git);}finally{rmSync(d,{recursive:true,force:true});}}
test('guard refuses unapproved binary and synthetic non-example email without exposing the value',()=>fixture((d,run)=>{writeFileSync(join(d,'README.md'),'Example');assert.equal(run().status,0);writeFileSync(join(d,'README.md'),['demo','local.test'].join('@'));const x=run();assert.equal(x.status,1);assert.ok(!x.stderr.includes('local.test'));writeFileSync(join(d,'README.md'),'Example');writeFileSync(join(d,'secret.png'),'not an image');assert.equal(run().status,1);}));
test('guard refuses wrong author name and scans staged files',()=>fixture((d,run,git)=>{writeFileSync(join(d,'README.md'),'Example');git('init','-b','main');git('add','.');assert.equal(run(['--staged']).status,0);git('commit','-m','Initial example');assert.equal(run(['--history'],{PUBLIC_GIT_NAME:'Different Demo'}).status,1);assert.equal(run(['--history'],{PUBLIC_GIT_NAME:'public-demo'}).status,0);writeFileSync(join(d,'README.md'),['demo','local.test'].join('@'));git('add','README.md');writeFileSync(join(d,'README.md'),'Example');assert.equal(run(['--staged']).status,1);}));

test('guard ignores unrelated branch history while scanning checked-out ancestry', () => fixture((d, run, git) => {
  writeFileSync(join(d, 'README.md'), 'Example');
  git('init', '-b', 'main');
  git('add', '.');
  git('commit', '-m', 'Initial example');

  git('switch', '-c', 'unrelated-history');
  writeFileSync(join(d, 'private-branch-only.png'), 'synthetic unrelated file');
  git('add', 'private-branch-only.png');
  git('commit', '-m', 'Unrelated branch commit');

  git('switch', 'main');
  const result = run(['--history'], { PUBLIC_GIT_NAME: 'public-demo' });
  assert.equal(result.status, 0);
}));

test('guard scans historical commit messages without exposing the matched value', () => fixture((d, run, git) => {
  writeFileSync(join(d, 'README.md'), 'Example');
  git('init', '-b', 'main');
  git('add', '.');
  const address = ['demo', 'local.test'].join('@');
  git('commit', '-m', 'Synthetic test ' + address);
  const result = run(['--history'], { PUBLIC_GIT_NAME: 'public-demo' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unexpected email address/);
  assert.ok(!result.stderr.includes(address));
}));

test('guard rejects a different username in a GitHub noreply address', () => fixture((d, run, git) => {
  writeFileSync(join(d, 'README.md'), 'Example');
  git('init', '-b', 'main');
  git('add', '.');
  const identity = 'public-demo <different-demo@users.noreply.github.com>';
  git('commit', '--author', identity, '-m', 'Synthetic test');
  const result = run(['--history'], { PUBLIC_GIT_NAME: 'public-demo' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unapproved Git author/);
  assert.ok(!result.stderr.includes(identity));
}));

test('guard rejects modified artwork at a known path and concealed image data in the bundle', () => fixture((dir, run) => {
  const path = 'src/assets/smoke-detector.webp';
  mkdirSync(join(dir, 'src/assets'), { recursive: true });
  writeFileSync(join(dir, path), 'synthetic substitute');
  assert.equal(run().status, 1);
  copyFileSync(new URL('../' + path, import.meta.url), join(dir, path));
  assert.equal(run().status, 0);

  mkdirSync(join(dir, 'dist'));
  const prefix = ['data:image', 'webp;base64,'].join('/');
  const example = Buffer.from('synthetic unapproved image').toString('base64');
  writeFileSync(join(dir, 'dist/rauchmelder-card.js'), JSON.stringify(prefix + example));
  const result = run();
  assert.equal(result.status, 1);
  assert.equal(result.stderr.includes(example), false);

  writeFileSync(join(dir, 'dist/rauchmelder-card.js'), '// empty example');
  mkdirSync(join(dir, 'docs'));
  writeFileSync(join(dir, 'docs/dashboard.png'), 'unapproved screenshot');
  assert.equal(run().status, 1);
}));

test('guard checks annotated tags and hides sensitive message values', () => fixture((dir, run, git) => {
  writeFileSync(join(dir, 'README.md'), 'Example');
  git('init', '-b', 'main');
  git('add', '.');
  git('commit', '-m', 'Demo');
  git('tag', '-a', 'v0.1.0', '-m', 'Public demo');
  assert.equal(run(['--history'], { PUBLIC_GIT_NAME: 'public-demo' }).status, 0);
  const privateValue = ['demo', 'local.test'].join('@');
  git('tag', '-a', 'v0.2.0', '-m', privateValue);
  const result = run(['--history'], { PUBLIC_GIT_NAME: 'public-demo' });
  assert.equal(result.status, 1);
  assert.equal(result.stderr.includes(privateValue), false);
}));

test('guard allows only the standard GitHub system co-author trailer', () => fixture((d, run, git) => {
  writeFileSync(join(d, 'README.md'), 'Example');
  git('init', '-b', 'main');
  git('add', '.');
  git('commit', '-m', 'Initial example');

  const githubCoAuthor = ['Co-authored-by: GitHub <noreply', 'github.com>'].join('@');
  git('commit', '--amend', '-m', 'Initial example\n\n' + githubCoAuthor);
  const allowed = run(['--history'], { PUBLIC_GIT_NAME: 'public-demo' });
  assert.equal(allowed.status, 0, allowed.stderr);

  git('commit', '--amend', '-m',
    'Initial example\n\nCo-authored-by: Another Contributor <another@users.noreply.github.com>');
  const otherCoAuthor = run(['--history'], { PUBLIC_GIT_NAME: 'public-demo' });
  assert.equal(otherCoAuthor.status, 1);
  assert.match(otherCoAuthor.stderr, /Commit message identity trailer requires manual review/);
  assert.ok(!otherCoAuthor.stderr.includes('Another Contributor'));

  const githubSignOff = ['Signed-off-by: GitHub <noreply', 'github.com>'].join('@');
  git('commit', '--amend', '-m', 'Initial example\n\n' + githubSignOff);
  const signOff = run(['--history'], { PUBLIC_GIT_NAME: 'public-demo' });
  assert.equal(signOff.status, 1);
  assert.match(signOff.stderr, /Commit message identity trailer requires manual review/);
}));
