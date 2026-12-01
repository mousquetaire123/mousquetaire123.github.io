'use strict';

const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { digest, exists, fail, safePath, stat, walk } = require('../files.cjs');
const { literatureStore } = require('../literature.cjs');

const pendingLifetime = 15 * 60 * 1000;
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const statusOf = error => Number.isInteger(error.status) ? error.status : 500;

function control(service) {
  const { root, docs, media, operations } = service;
  function readImport(relative, limit, literature = false) {
    const handoff = literature && relative.startsWith('.ether-literature/handoff/');
    const normalized = handoff ? relative : '.ether-studio/imports/' + relative;
    const visible = handoff ? relative.slice('.ether-literature/handoff/'.length) : relative;
    if (visible.split('/').some(segment => !segment || /^[._]/.test(segment)) ||
        !(literature ? /\.(?:md|markdown)$/i : /\.(?:png|jpe?g|webp|gif|mp3|wav|ogg|pdf)$/i).test(visible)) {
      throw fail('仅允许读取导入区中的素材或已授权交接目录中的 Markdown。', 403);
    }
    const file = safePath(root, normalized);
    const info = stat(file);
    if (!info?.isFile()) throw fail('导入文件不存在。', 404);
    if (info.size > limit) throw fail('导入文件超过大小限制。', 413);
    const bytes = fs.readFileSync(file);
    if (bytes.length > limit) throw fail('导入文件超过大小限制。', 413);
    return bytes;
  }
  const literature = literatureStore(root, docs, readImport);
  const directory = name => '.ether-studio/mcp/' + name;
  function records(name, limit = Infinity) {
    return walk(root, directory(name), file => /\.json$/.test(file))
      .sort().reverse().slice(0, limit).map(file => JSON.parse(fs.readFileSync(safePath(root, file), 'utf8')));
  }
  function audit(source, tool, args, value, outcome) {
    const documentId = value?.id ?? args?.id;
    const changes = typeof documentId === 'string' && args?.revision && value?.revision && args.revision !== value.revision
      ? { id: documentId, from: args.revision, to: value.revision } : undefined;
    const files = value?.files ?? (typeof documentId === 'string' ? [documentId] : []);
    docs.writeJson('mcp/activity/' + Date.now() + '-' + randomUUID() + '.json',
      { at: new Date().toISOString(), source, tool, outcome, files, changes, requestId: value?.requestId });
  }
  async function run(source, tool, args, task, mutates = false) {
    if (mutates) audit(source, tool, args, null, 'started');
    try {
      const result = await task();
      if (result?.deferred) {
        const { deferred, ...started } = result;
        deferred.then(value => audit(source, tool, args, value, value.state === 'success' ? 'ok' : 'error:422'))
          .catch(error => console.error('Studio audit completion: ' + error.message));
        return started;
      }
      try { audit(source, tool, args, result, result?.status === 'pending' ? 'pending' : 'ok'); }
      catch (error) { console.error('Studio audit completion: ' + error.message); }
      return result;
    } catch (error) {
      try { audit(source, tool, args, null, 'error:' + statusOf(error)); } catch {}
      throw error;
    }
  }
  function request(tool, args, preview) {
    const requestId = randomUUID();
    const item = { requestId, tool, args, preview, created: Date.now(), expires: Date.now() + pendingLifetime, status: 'pending' };
    docs.writeJson('mcp/approvals/' + requestId + '.json', item);
    return { status: 'pending', requestId, expires: item.expires, files: preview.files ?? [],
      message: '需要在 Studio 的「Codex / MCP」面板确认。' };
  }
  function summary(item) {
    return { requestId: item.requestId, tool: item.tool, preview: item.preview, created: item.created, expires: item.expires,
      status: item.status === 'pending' && item.expires < Date.now() ? 'expired' : item.status, error: item.error };
  }
  function decisions() {
    return records('approvals').sort((a, b) => b.created - a.created).map(summary);
  }
  function fingerprintAsset(id) {
    const item = media.entry(id);
    if (item.size > 20 * 1024 * 1024) throw fail('素材超过 Studio 管理大小限制。', 413);
    return digest(fs.readFileSync(item.file));
  }
  async function decide({ requestId, decision, confirmation }) {
    if (!idPattern.test(requestId) || !['approve', 'reject'].includes(decision)) throw fail('审批参数无效。');
    const name = 'mcp/approvals/' + requestId + '.json';
    const lock = safePath(root, '.ether-studio/mcp/approval-locks/' + requestId, true);
    try { fs.mkdirSync(lock); }
    catch (error) { if (error.code === 'EEXIST') throw fail('此请求正在处理。', 409); throw error; }
    try {
      const item = docs.readJson(name, null);
      if (!item) throw fail('审批请求不存在。', 404);
      if (summary(item).status !== 'pending') throw fail('请求已过期或已处理。', 409);
      if (decision === 'approve') {
        if (item.tool === 'publish_site' && confirmation !== true) throw fail('请在面板点击「确认发布」。', 428);
        if (item.tool !== 'publish_site' && confirmation !== '确认 ' + requestId.slice(0, 8)) {
          throw fail('请输入面板显示的确认文字。', 428);
        }
      }
      item.status = decision === 'approve' ? 'executing' : 'rejected';
      docs.writeJson(name, item);
      if (decision === 'reject') {
        audit('human', item.tool, item.args, { requestId }, 'rejected');
        return summary(item);
      }
      try {
        await run('human', item.tool, item.args, async () => {
          if (item.tool === 'delete_post') {
            const doc = docs.transfer({ ...item.args, action: 'trash', confirm: 'trash' });
            return { ...doc, files: [item.args.id, doc.id], requestId };
          }
          if (item.tool === 'restore_version') {
            const doc = docs.restoreVersion({ ...item.args, confirm: item.args.version });
            return { ...doc, requestId };
          }
          if (item.tool === 'update_asset') {
            const result = media.update({ ...item.args, action: 'rename', confirm: item.args.id });
            return { ...result, files: [item.args.id, result.id], requestId };
          }
          if (item.tool === 'publish_site') {
            const review = operations.preflight();
            if (!review.eligible || review.fingerprint !== item.args.fingerprint) {
              throw fail('审批请求之后工作区已变化或构建已过期，请重新构建并申请。', 409);
            }
            operations.deploy({ token: review.token, consent: '部署站点' });
            const result = await operations.wait();
            if (result.state !== 'success') throw fail('部署失败，详情见构建与部署日志。', 422);
            return { files: item.preview.files, requestId };
          }
          throw fail('该审批动作未注册。', 403);
        }, true);
        item.status = 'completed';
      } catch (error) {
        item.status = 'failed';
        item.error = statusOf(error) === 500 ? '请查看 Studio 本地日志。' : error.message;
      }
      docs.writeJson(name, item);
      return summary(item);
    } finally { fs.rmdirSync(lock); }
  }
  function heartbeat() {
    const session = randomUUID();
    const name = 'mcp/instances/' + session + '.json';
    const tick = () => docs.writeJson(name, { session, at: Date.now() });
    tick();
    const timer = setInterval(() => {
      try { tick(); } catch (error) { console.error('Studio MCP heartbeat: ' + error.message); }
    }, 5000);
    timer.unref();
    return () => {
      clearInterval(timer);
      const file = safePath(root, '.ether-studio/' + name);
      if (exists(file)) fs.unlinkSync(file);
    };
  }
  function state() {
    return { instances: records('instances').filter(item => Date.now() - item.at < 16000).length,
      recent: records('activity', 60), approvals: decisions() };
  }
  return { literature, readImport, request, decisions, decide, heartbeat, state, run, fingerprintAsset };
}

module.exports = { control, statusOf };
