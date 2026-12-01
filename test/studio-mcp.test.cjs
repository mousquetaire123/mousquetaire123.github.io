'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { startStudio } = require('../tools/studio/server.cjs');
const { digest } = require('../tools/studio/files.cjs');
const { connectCodex } = require('./studio-mcp-codex.cjs');

const project = path.resolve(__dirname, '..');
const entry = path.join(project, 'tools/studio/mcp/server.cjs');

test('MCP stdio shares Studio drafts, versioning, novel imports, asset scope and author approval', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ether-mcp-'));
  const serverArgs = ['-e', 'require(' + JSON.stringify(entry) + ').start(process.cwd()).catch(e => { console.error(e); process.exitCode = 1; })'];
  let client;
  let studio;
  try {
    fs.mkdirSync(path.join(root, 'source/_data'), { recursive: true });
    fs.writeFileSync(path.join(root, '_config.yml'), 'title: ÉTHER\nsource_dir: source\nauthor: 夏樹ナツキ\n');
    fs.writeFileSync(path.join(root, 'source/_data/ether.json'), '{"works":[]}');
    for (const args of [['init', '-q'], ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'fixture']]) {
      const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
      assert.equal(result.status, 0, result.stderr);
    }
    fs.writeFileSync(path.join(root, '.gitignore'), '.ether-studio/\nsource/_drafts/\n');
    studio = await startStudio({ directory: root, port: 0 });
    const page = await (await fetch(studio.url)).text();
    const token = page.match(/name="studio-session" content="([^"]+)"/)[1];
    const http = async (route, body, browser = true) => {
      const headers = { 'X-Studio-Session': token, 'Content-Type': 'application/json' };
      if (browser) Object.assign(headers, { Origin: studio.url, 'Sec-Fetch-Site': 'same-origin' });
      const response = await fetch(studio.url + '/api/' + route, { headers, ...(body && { method: 'POST', body: JSON.stringify(body) }) });
      return { status: response.status, data: await response.json() };
    };
    if (process.env.ETHER_TEST_CODEX) {
      client = await connectCodex({ codex: process.env.ETHER_TEST_CODEX, directory: root, serverArgs });
    } else {
      client = new Client({ name: 'ether-test', version: '1.0.0' });
      await client.connect(new StdioClientTransport({ command: process.execPath, cwd: root, args: serverArgs }));
    }
    assert.equal((await client.listTools()).tools.length, 28);
    const mcp = (name, args = {}) => client.callTool({ name, arguments: args });
    const ok = async (name, args, status = 'ok') => {
      const response = await mcp(name, args);
      assert(!response.isError, JSON.stringify(response.content));
      assert.equal(response.structuredContent.status, status);
      return response.structuredContent.data;
    };
    const blocked = async (name, args, code) => {
      const response = await mcp(name, args);
      assert.equal(response.isError, true);
      if (code) assert.equal(response.structuredContent.error.code, code);
    };
    assert.equal((await ok('list_posts')).total, 0);
    const draft = await ok('create_draft', { title: '验收草稿', markdown: '旧正文\n' });
    assert.equal((await http('content?kind=drafts')).data[0].id, draft.id);
    const updated = await ok('update_post', { id: draft.id, revision: draft.revision, markdown: '新正文\n' });
    await blocked('update_post', { id: draft.id, revision: draft.revision, markdown: '旧修订覆盖' }, 409);
    const saved = (await ok('list_versions', { id: draft.id })).items[0];
    const diff = await ok('compare_versions', { id: draft.id, from: saved.version });
    assert(diff.changes.some(item => item.added && item.value === '新正文\n'));
    assert((await http('mcp')).data.instances >= 1);
    assert((await http('mcp')).data.recent.some(item => item.source === 'codex' && item.changes?.to === updated.revision));

    const manuscript = '题名\r\n\n「青い空」—— L’été, flétri。\r\n';
    const chapter = { number: 1, title: '第一章', stage: 'formal', epigraph: '题记。', markdown: manuscript, sha256: digest(manuscript) };
    await ok('import_novel', { id: 'qa', title: '验收作品' });
    await blocked('import_chapters', { workId: 'qa', chapters: [chapter, { ...chapter, title: '重复章' }] }, 409);
    assert.equal((await ok('list_posts', { kind: 'drafts' })).total, 1);
    await blocked('import_chapters', { workId: 'qa', chapters: [{ ...chapter, sha256: '0'.repeat(64) }] }, 422);
    await ok('import_chapters', { workId: 'qa', chapters: [chapter] });
    assert.ok(fs.existsSync(path.join(root, '.ether-studio/literature/qa/1-formal.md')));
    assert.ok(!fs.existsSync(path.join(root, 'source/_drafts/literature/qa/1-formal.md')));
    const read = await ok('read_chapter', { workId: 'qa', number: 1 });
    assert.equal(read.markdown, manuscript);
    assert.equal(read.bodySha256, chapter.sha256);
    assert.equal(read.epigraph, chapter.epigraph);
    await ok('update_chapter_metadata', { id: read.id, revision: read.revision, epigraph: '题记更新。' });
    assert.equal((await ok('read_chapter', { workId: 'qa', number: 1 })).bodySha256, chapter.sha256);
    assert.equal((await ok('validate_chapter_order', { workId: 'qa' })).valid, true);
    assert.match((await ok('generate_novel_index', { workId: 'qa' })).markdown, /第一章/);
    assert.equal(fs.readFileSync(path.join(root, 'source/_data/ether.json'), 'utf8'), '{"works":[]}');
    const beforeStage = await ok('read_chapter', { workId: 'qa', number: 1 });
    const stage = revisions => ({ works: [{ workId: 'qa', revisions }] });
    const current = { id: beforeStage.id, revision: beforeStage.revision };
    await blocked('stage_reading_pages', stage([current]), 409);
    fs.writeFileSync(path.join(root, 'source/_data/ether.json'), '{"works":[{"id":"qa","title":"验收作品"}]}');
    await blocked('stage_reading_pages', stage([{ ...current, revision: read.revision }]), 409);
    assert.equal((await ok('stage_reading_pages', stage([current]))).count, 2);
    assert.ok(fs.readFileSync(path.join(root, 'source/literature/qa/01/index.md'), 'utf8').endsWith(manuscript));
    assert.equal((await ok('read_chapter', { workId: 'qa', number: 1 })).revision, current.revision);
    await blocked('stage_reading_pages', stage([current]), 409);
    await blocked('read_post', { id: 'posts/../_config.yml' }, 400);
    await blocked('import_asset', { file: '../private.png', category: 'Photography' }, 403);
    fs.mkdirSync(path.join(root, '.ether-studio/imports'), { recursive: true });
    fs.symlinkSync(os.tmpdir(), path.join(root, '.ether-studio/imports/outside'), process.platform === 'win32' ? 'junction' : 'dir');
    await blocked('import_asset', { file: 'outside/picture.png', category: 'Photography' }, 403);
    fs.writeFileSync(path.join(root, '.ether-studio/imports/one.png'),
      Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/v+kAAAAASUVORK5CYII=', 'base64'));
    const asset = await ok('import_asset', { file: 'one.png', category: 'Illustrations' });
    await ok('update_asset', { id: asset.item.id, revision: asset.revision, alt: '说明', expectedAlt: '' });
    assert.equal((await ok('find_unused_assets')).items[0].alt, '说明');
    const shelf = await ok('list_novels');
    const cover = { workId: 'qa', assetId: asset.item.id, assetRevision: asset.revision };
    await blocked('update_novel_covers', { revision: shelf.revision, covers: [cover, { ...cover, workId: 'missing' }] }, 404);
    assert.equal((await ok('list_novels')).revision, shelf.revision);
    const updatedShelf = await ok('update_novel_covers', { revision: shelf.revision, covers: [cover] });
    assert.notEqual(updatedShelf.revision, shelf.revision);
    assert.equal((await ok('list_novels')).items.find(item => item.id === 'qa').coverAsset, asset.item.id);
    await blocked('update_novel_covers', { revision: shelf.revision, covers: [cover] }, 409);
    assert.deepEqual((await ok('find_unused_assets')).items, []);

    await blocked('publish_site', { approve: true });
    const release = await ok('publish_site', {}, 'pending');
    assert.equal((await http('operations')).data.state, 'idle');
    assert.equal((await http('mcp/decision', { requestId: release.requestId, decision: 'approve', confirmation: true }, false)).status, 403);
    assert.equal((await http('mcp/decision', { requestId: release.requestId, decision: 'approve' })).status, 428);
    assert.equal((await http('mcp/decision', { requestId: release.requestId, decision: 'approve', confirmation: '没确认' })).status, 428);
    const decide = async (requestId, decision = 'approve') => (await http('mcp/decision', {
      requestId, decision, confirmation: '确认 ' + requestId.slice(0, 8)
    })).data;
    assert.equal((await decide(release.requestId, 'reject')).status, 'rejected');
    const unbuiltRelease = await ok('publish_site', {}, 'pending');
    const clicked = await http('mcp/decision', { requestId: unbuiltRelease.requestId, decision: 'approve', confirmation: true });
    assert.equal(clicked.status, 200);
    assert.equal(clicked.data.status, 'failed');
    assert.match(clicked.data.error, /工作区已变化或构建已过期/);
    assert.equal((await http('operations')).data.state, 'idle');
    const restore = await ok('restore_version', { id: draft.id, revision: updated.revision, version: saved.version }, 'pending');
    assert.equal((await ok('read_post', { id: draft.id })).revision, updated.revision);
    assert.equal((await decide(restore.requestId)).status, 'completed');
    assert.equal((await ok('read_post', { id: draft.id })).markdown, '旧正文\n');
    const remove = await ok('delete_post', { id: draft.id, revision: draft.revision }, 'pending');
    assert.equal((await decide(remove.requestId)).status, 'completed');
    assert.equal((await ok('list_posts', { kind: 'trash' })).total, 1);
    assert.equal((await http('mcp/decision', { requestId: remove.requestId, decision: 'reject' })).status, 409);
  } finally {
    await client?.close().catch(() => {});
    await studio?.close();
    assert(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep + 'ether-mcp-'));
    const junction = path.join(root, '.ether-studio/imports/outside');
    if (fs.lstatSync(junction, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(junction);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
