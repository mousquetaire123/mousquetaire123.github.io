'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const project = path.resolve(__dirname, '..');

function execute(cwd, command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd, encoding: 'utf8', timeout: 60000, ...options
  });
  if (result.error) throw result.error;
  return result;
}

function git(cwd, ...args) {
  const result = execute(cwd, 'git', args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function fixture(t) {
  const temporary = fs.mkdtempSync(path.join(project, '.deploy-test-'));
  const root = path.join(temporary, 'blog with spaces');
  const remote = path.join(temporary, 'remote.git');
  fs.mkdirSync(root);
  for (const file of ['package.json', '_config.yml', '_config.shokax.yml', '.gitignore']) {
    fs.copyFileSync(path.join(project, file), path.join(root, file));
  }
  for (const directory of ['source', 'scaffolds', 'tools', 'scripts']) {
    fs.cpSync(path.join(project, directory), path.join(root, directory), { recursive: true });
  }
  fs.symlinkSync(path.join(project, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  const configFile = path.join(root, '_config.yml');
  const config = fs.readFileSync(configFile, 'utf8').replace(
    /  repository: .*/, `  repository: ${JSON.stringify(remote)}`);
  fs.writeFileSync(configFile, config);
  git(temporary, 'init', '--bare', remote);
  git(root, 'init', '-b', 'gh-pages');
  git(root, 'config', 'user.name', 'Blog deploy test');
  git(root, 'config', 'user.email', 'blog-test@example.invalid');
  git(root, 'add', '--all');
  git(root, 'commit', '-m', 'Initial source history');
  git(root, 'push', remote, 'HEAD:refs/heads/gh-pages');
  const original = git(root, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(root, 'source', '_posts', 'deployment-test.md'),
    '---\ntitle: Deployment test\ndate: 2026-10-20 12:00:00\n---\nNew content for deployment.\n');

  t.after(() => {
    // Remove the junction itself first, so cleanup cannot traverse shared dependencies.
    const junction = path.join(root, 'node_modules');
    if (fs.existsSync(junction)) fs.unlinkSync(junction);
    const target = fs.realpathSync(temporary);
    const allowed = fs.realpathSync(project);
    const relative = path.relative(allowed, target);
    assert.match(relative, /^\.deploy-test-[\w-]+$/);
    fs.rmSync(target, { recursive: true, force: true });
  });
  return { root, remote, original };
}

function deploy(root, ...args) {
  return execute(root, process.execPath,
    [path.join(root, 'tools', 'deploy.cjs'), '--skip-install', ...args]);
}

test('Studio 审批范围改变时在构建和提交前停止', t => {
  const { root, remote, original } = fixture(t);
  const { buildManager } = require('../tools/studio/build.cjs');
  const approved = buildManager(fs.realpathSync.native(root)).workspace().fingerprint;
  fs.appendFileSync(path.join(root, 'source/_posts/deployment-test.md'), '\nChange after approval.\n');
  const result = execute(root, process.execPath, [path.join(root, 'tools/deploy.cjs'), '--skip-install'], {
    env: { ...process.env, ETHER_STUDIO_APPROVED_WORKSPACE: approved }
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /工作区与 Studio 审批内容不一致/);
  assert.equal(fs.existsSync(path.join(root, 'public')), false);
  assert.equal(fs.existsSync(path.join(root, '.deploy-lock')), false);
  assert.equal(git(root, 'rev-parse', 'HEAD'), original);
  assert.equal(git(remote, 'rev-parse', 'refs/heads/gh-pages'), original);
});

test('首次发布先备份源码历史，再更新静态分支；重复发布成功', t => {
  const { root, remote, original } = fixture(t);
  // A stale environment override must not redirect publishing away from the backup target.
  const result = execute(root, process.execPath, [path.join(root, 'tools', 'deploy.cjs'), '--skip-install'], {
    env: { ...process.env, HEXO_DEPLOYER_REPO: path.join(root, 'must-not-be-used.git') }
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(git(root, 'branch', '--show-current'), 'codex/blog-source');
  assert.match(git(root, 'config', 'branch.codex/blog-source.merge'), /refs\/heads\/codex\/blog-source/);
  git(remote, 'merge-base', '--is-ancestor', original, 'refs/heads/codex/blog-source');
  assert.match(git(remote, 'show', 'refs/heads/codex/blog-source:source/_posts/deployment-test.md'), /New content/);
  assert.match(git(remote, 'show', 'refs/heads/gh-pages:index.html'), /Deployment test/);
  git(remote, 'cat-file', '-e', 'refs/heads/gh-pages:.nojekyll');
  const noSourceInStatic = execute(remote, 'git', ['cat-file', '-e', 'refs/heads/gh-pages:package.json']);
  assert.notEqual(noSourceInStatic.status, 0);
  assert.equal(fs.existsSync(path.join(root, '.deploy-lock')), false);

  const sourceBefore = git(root, 'rev-parse', 'HEAD');
  const repeated = deploy(root);
  assert.equal(repeated.status, 0, repeated.stdout + repeated.stderr);
  assert.equal(git(root, 'rev-parse', 'HEAD'), sourceBefore, 'Unchanged source should not create empty commits');
});

test('仅检查与仅构建都不会提交或改变远端分支', t => {
  const { root, remote, original } = fixture(t);
  const check = deploy(root, '--check');
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.equal(fs.existsSync(path.join(root, 'public')), false);
  const build = deploy(root, '--build-only');
  assert.equal(build.status, 0, build.stdout + build.stderr);
  assert.ok(fs.existsSync(path.join(root, 'public', 'index.html')));
  assert.equal(git(root, 'branch', '--show-current'), 'gh-pages');
  assert.equal(git(root, 'rev-parse', 'HEAD'), original);
  assert.equal(git(remote, 'rev-parse', 'refs/heads/gh-pages'), original);
  assert.equal(git(remote, 'for-each-ref', '--format=%(refname)'), 'refs/heads/gh-pages');
});

test('源码备份被拒绝时，不允许发布静态页面', t => {
  const { root, remote, original } = fixture(t);
  // An unrelated commit on the backup branch makes a normal push fail.
  git(remote, 'update-ref', 'refs/heads/codex/blog-source', original);
  const divergent = execute(remote, 'git', ['-c', 'user.name=Remote test',
    '-c', 'user.email=remote@example.invalid', 'commit-tree', `${original}^{tree}`, '-m', 'Independent remote source']);
  assert.equal(divergent.status, 0, divergent.stderr);
  git(remote, 'update-ref', 'refs/heads/codex/blog-source', divergent.stdout.trim());
  const result = deploy(root);
  assert.notEqual(result.status, 0);
  assert.equal(git(remote, 'rev-parse', 'refs/heads/gh-pages'), original);
  assert.equal(fs.existsSync(path.join(root, '.deploy_git')), false);
  assert.equal(fs.existsSync(path.join(root, '.deploy-lock')), false);
});

test('危险输出目录在清理前被拒绝', t => {
  const { root, remote, original } = fixture(t);
  const file = path.join(root, '_config.yml');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('public_dir: public', 'public_dir: source'));
  const result = deploy(root);
  assert.notEqual(result.status, 0);
  assert.ok(fs.existsSync(path.join(root, 'source', '_posts', 'deployment-test.md')));
  assert.equal(git(remote, 'rev-parse', 'refs/heads/gh-pages'), original);
});

test('构建失败时，不提交源码或推送任何分支', t => {
  const { root, remote, original } = fixture(t);
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'scripts', 'fail.js'),
    "hexo.extend.generator.register('fail', () => { throw new Error('intentional test build error'); });\n");
  const result = deploy(root);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /intentional test build error/);
  assert.equal(git(root, 'branch', '--show-current'), 'gh-pages');
  assert.equal(git(root, 'rev-parse', 'HEAD'), original);
  assert.equal(git(remote, 'rev-parse', 'refs/heads/gh-pages'), original);
  assert.equal(git(remote, 'for-each-ref', '--format=%(refname)'), 'refs/heads/gh-pages');
  assert.equal(fs.existsSync(path.join(root, '.deploy-lock')), false);
});
