'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const YAML = require('yaml');
const { digest, exists, fail, safePath, stat, writeAtomic } = require('./files.cjs');

const hexo = path.join(path.dirname(require.resolve('hexo/package.json')), 'bin', 'hexo');
const deployArgs = ['tools/deploy.cjs', '--skip-install'];

function buildManager(root, previewOrigin = () => null) {
  let review = null;
  let finished = Promise.resolve();
  let operation = { state: 'idle', action: '', log: '' };
  const safe = name => safePath(root, name);
  const git = (args, binary = false) => {
    const result = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: root, windowsHide: true, maxBuffer: 32 * 1024 * 1024,
      encoding: binary ? null : 'utf8' });
    if (result.error || result.status !== 0) throw fail('Git 无法读取当前工作区。', 422);
    return result.stdout;
  };
  function readConfig() {
    return YAML.parse(fs.readFileSync(safe('_config.yml'), 'utf8'));
  }
  function workspace() {
    const config = readConfig();
    const raw = git(['-c', 'core.quotepath=false', 'status', '--porcelain=v1', '--untracked-files=all', '-z']);
    const files = raw.split('\0').filter(Boolean);
    const changed = files.flatMap((record, index) => {
      if (index && /^[RC]|^.[RC]/.test(files[index - 1].slice(0, 2))) return [];
      const name = record.slice(3);
      if (/(?:^|\/)(?:\.env(?:\.|$)|\.ssh\/|id_(?:rsa|ed25519)(?:\.|$))|\.(?:pem|pfx|key)$/i.test(name)) {
        throw fail('Git 待提交项中包含疑似凭据，请先将其移出发布范围。', 422);
      }
      const file = safe(name);
      const info = stat(file);
      return [{ status: record.slice(0, 2), name,
        hash: info?.isFile() ? digest(fs.readFileSync(file)) : '' }];
    });
    const branch = git(['branch', '--show-current']).trim();
    const fingerprint = digest(JSON.stringify({ branch, head: git(['rev-parse', 'HEAD']).trim(),
      index: digest(git(['diff', '--cached', '--binary', '--no-ext-diff'], true)), changed }));
    return { changed: changed.map(({ hash, ...file }) => file), fingerprint, branch, target: config.deploy?.branch };
  }
  function launch(action, args, cleanup = () => {}, done = () => {}, approvedFingerprint) {
    operation = { state: 'running', action, log: '', started: new Date().toISOString() };
    const env = action === 'build' ? Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(?:path|pathext|systemroot|windir|comspec|temp|tmp|tmpdir|systemdrive|lang|lc_all)$/i.test(key))) : { ...process.env };
    if (action === 'build') env.MYBLOG_LOCAL_PREVIEW = '1';
    if (approvedFingerprint) env.ETHER_STUDIO_APPROVED_WORKSPACE = approvedFingerprint;
    const run = spawn(process.execPath, args, { cwd: root, windowsHide: true,
      env, stdio: ['ignore', 'pipe', 'pipe'] });
    const append = chunk => { operation.log = redact((operation.log + chunk).slice(-100000)); };
    run.stdout.setEncoding('utf8').on('data', append);
    run.stderr.setEncoding('utf8').on('data', append);
    run.once('error', error => append(error.message));
    finished = new Promise(resolve => {
      run.once('close', code => {
        operation.state = code === 0 ? 'success' : 'failed';
        operation.exitCode = code;
        operation.finished = new Date().toISOString();
        try { if (code === 0) done(); }
        catch (error) { operation.state = 'failed'; append(error.message); }
        finally {
          try { cleanup(); }
          catch (error) { append(error.message); }
        }
        resolve(status());
      });
    });
    return finished;
  }
  function requireIdle() {
    if (operation.state === 'running' || exists(safe('.deploy-lock'))) throw fail('已有构建、部署或写入任务正在运行。', 409);
  }
  function build() {
    requireIdle();
    const config = readConfig();
    const source = String(config.source_dir || 'source').replace(/\\/g, '/').replace(/\/$/, '');
    if (!/^[\w-]+(?:\/[\w-]+)*$/.test(source)) throw fail('站点源码目录须位于项目内。');
    safe(source);
    const lock = safe('.deploy-lock');
    fs.mkdirSync(lock);
    try {
      const dir = '.ether-studio/builds/' + randomUUID();
      const configName = dir + '/config.yml';
      const file = safePath(root, configName, true);
      const next = dir + '/public';
      writeAtomic(file, YAML.stringify({ ...config, public_dir: next, render_drafts: false }));
      let fingerprint;
      try { fingerprint = workspace().fingerprint; } catch {}
      const directory = safe(dir);
      const flag = Number(process.versions.node.split('.')[0]) <= 20 ? '--experimental-permission' : '--permission';
      const args = [flag, '--allow-fs-read=' + root, '--allow-fs-write=' + directory, '--allow-child-process', hexo,
        'generate', '--bail', '--config', configName, '--output', directory];
      return launch('build', args, () => fs.rmdirSync(lock), () => {
        if (!stat(safe(next + '/index.html'))?.isFile()) throw new Error('Hexo 未生成首页。');
        writeAtomic(safe('.ether-studio/builds/last-success.json'), JSON.stringify({
          publicPath: next, fingerprint, at: new Date().toISOString()
        }));
      });
    } catch (error) {
      fs.rmdirSync(lock);
      throw error;
    }
  }
  function latest() {
    try {
      const manifest = safe('.ether-studio/builds/last-success.json');
      if (!exists(manifest)) return null;
      const value = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      if (!/^\.ether-studio\/builds\/[a-f0-9-]{36}\/public$/.test(value.publicPath)) return null;
      return stat(safe(value.publicPath + '/index.html'))?.isFile() ? value : null;
    } catch { return null; }
  }
  function preflight() {
    requireIdle();
    const state = workspace();
    const check = spawnSync(process.execPath, ['tools/deploy.cjs', '--check'], {
      cwd: root, windowsHide: true, encoding: 'utf8', timeout: 20000
    });
    const built = state.fingerprint === latest()?.fingerprint;
    const eligible = check.status === 0 && built;
    review = eligible ? { token: randomUUID(), fingerprint: state.fingerprint, expires: Date.now() + 5 * 60 * 1000 } : null;
    return { ...state, token: review?.token, log: redact((check.stdout || '') + (check.stderr || '')),
      built, eligible };
  }
  function deploy({ token, consent }) {
    requireIdle();
    const authorized = review;
    review = null;
    if (consent !== '部署站点' || !authorized || token !== authorized.token || Date.now() > authorized.expires) {
      throw fail('请重新检查并确认正式部署。', 428);
    }
    if (workspace().fingerprint !== authorized.fingerprint) throw fail('预检后工作区发生变化，请重新构建与检查。', 409);
    safe('.deploy_git');
    safe('public');
    launch('deploy', deployArgs, undefined, undefined, authorized.fingerprint);
    return status();
  }
  function status() {
    const last = latest();
    return { ...operation, preview: last ? previewOrigin() : null, lastBuild: last?.at ?? null };
  }
  async function buildAndWait() {
    const result = await build();
    if (result.state !== 'success') throw fail(result.log.trim() || 'Hexo 未能生成本地博客。', 422);
    return result;
  }
  return {
    build: () => { build(); return status(); },
    buildAndWait, buildPreview: async () => (await buildAndWait()).preview,
    deploy, preflight, status, workspace, wait: () => finished,
    output: () => { const last = latest(); return last ? safe(last.publicPath) : null; }
  };
}

function redact(text) {
  return text.replace(/(https?:\/\/)[^/\s]+@/gi, '$1[credentials]@');
}

module.exports = { buildManager };
