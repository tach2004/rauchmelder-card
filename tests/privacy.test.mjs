import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
const scanner=new URL('../scripts/privacy.mjs',import.meta.url);
function fixture(fn){const d=mkdtempSync(join(tmpdir(),'privacy-demo-'));try{mkdirSync(join(d,'scripts'));copyFileSync(scanner,join(d,'scripts/privacy.mjs'));const run=(args=[],env={})=>spawnSync(process.execPath,['scripts/privacy.mjs',...args],{cwd:d,env:{...process.env,...env},encoding:'utf8'});const git=(...args)=>{const p=spawnSync('git',args,{cwd:d,encoding:'utf8',env:{...process.env,GIT_AUTHOR_NAME:'public-demo',GIT_AUTHOR_EMAIL:'public-demo@users.noreply.github.com',GIT_COMMITTER_NAME:'public-demo',GIT_COMMITTER_EMAIL:'public-demo@users.noreply.github.com'}});assert.equal(p.status,0);return p;};fn(d,run,git);}finally{rmSync(d,{recursive:true,force:true});}}
test('guard refuses unapproved binary and synthetic non-example email without exposing the value',()=>fixture((d,run)=>{writeFileSync(join(d,'README.md'),'Example');assert.equal(run().status,0);writeFileSync(join(d,'README.md'),['demo','local.test'].join('@'));const x=run();assert.equal(x.status,1);assert.ok(!x.stderr.includes('local.test'));writeFileSync(join(d,'README.md'),'Example');writeFileSync(join(d,'secret.png'),'not an image');assert.equal(run().status,1);}));
test('guard refuses wrong author name and scans staged files',()=>fixture((d,run,git)=>{writeFileSync(join(d,'README.md'),'Example');git('init','-b','main');git('add','.');assert.equal(run(['--staged']).status,0);git('commit','-m','Initial example');assert.equal(run(['--history'],{PUBLIC_GIT_NAME:'Different Demo'}).status,1);assert.equal(run(['--history'],{PUBLIC_GIT_NAME:'public-demo'}).status,0);writeFileSync(join(d,'README.md'),['demo','local.test'].join('@'));git('add','README.md');writeFileSync(join(d,'README.md'),'Example');assert.equal(run(['--staged']).status,1);}));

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
