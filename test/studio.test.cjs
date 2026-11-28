'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { startStudio } = require('../tools/studio/server.cjs');
const { contentStore } = require('../tools/studio/content.cjs');
const { normalize, serialize, split } = require('../tools/studio/frontmatter.cjs');
const { sanitized } = require('../tools/studio/preview.cjs');

const posts = 'source/_posts';
const mixed = '\uFEFF---\r\ntitle: Old # note\ncustom: {layout: odd, keep: true}\r\n# author annotation\n' +
  'categories:\r\n  - Fiction\n---\r\n## Opening\n\n正文 <!-- more -->\r\n{漢字^かんじ}\n';
const book = 'posts/entry.md';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/v+kAAAAASUVORK5CYII=', 'base64');

function fixture(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ether-studio-')));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  fs.mkdirSync(path.join(root, posts), { recursive: true });
  fs.writeFileSync(path.join(root, '_config.yml'), 'title: ÉTHER\nauthor: Natsuki\nsource_dir: source\ntimezone: Asia/Shanghai\n');
  const file = path.join(root, posts, 'entry.md');
  fs.writeFileSync(file, mixed);
  return { root, file, docs: contentStore(root, { source_dir: 'source', timezone: 'Asia/Shanghai' }) };
}

test('existing ÉTHER posts and independent pages round-trip byte for byte', () => {
  const project = path.resolve(__dirname, '..');
  const docs = contentStore(project, { source_dir: 'source' });
  for (const id of [...docs.ids('posts'), ...docs.ids('pages')]) {
    const raw = docs.read(id).text;
    const parts = split(raw);
    assert.equal(serialize(parts, normalize(parts.heading), normalize(parts.body)), raw, id);
  }
  for (const raw of [mixed, 'title: Bare\r\n---\nX', ';;;\n"title": "JSON"\n;;;\r\nX', 'Body', '---\ntext: y\n---']) {
    const parts = split(raw);
    assert.equal(serialize(parts, normalize(parts.heading), normalize(parts.body)), raw);
  }
});

test('field edits keep unknown YAML, comments, body bytes, BOM and original line endings', t => {
  const { docs, file } = fixture(t);
  const doc = docs.get(book);
  const changed = docs.save({ id: book, revision: doc.revision, fields: { title: 'New', categories: ['Novel'] } });
  const raw = fs.readFileSync(file, 'utf8');
  assert(raw.startsWith('\uFEFF---\r\ntitle: "New" # note'));
  assert(raw.includes('custom: {layout: odd, keep: true}\r\n# author annotation\n'));
  assert.equal(split(raw).body, split(mixed).body);
  assert.deepEqual(changed.data.categories, ['Novel']);
  const unchanged = docs.save({ id: book, revision: changed.revision, markdown: changed.markdown });
  assert.equal(unchanged.revision, changed.revision);
  assert.equal(docs.versions(book).length, 1);
});

test('autosave, external change detection, version comparison and restore preserve disk versions', t => {
  const { docs, file } = fixture(t);
  const original = docs.get(book);
  const internal = docs.save({ id: book, revision: original.revision, markdown: '我的修改\n', reason: 'auto' });
  assert.equal(docs.versions(book)[0].reason, '自动保存前');
  fs.appendFileSync(file, 'Outside edit\n');
  assert.throws(() => docs.save({ id: book, revision: internal.revision, markdown: 'Stale' }), { status: 409 });
  const outside = docs.get(book);
  const { version } = docs.versions(book)[0];
  assert.equal(docs.versions(book, version).text, mixed);
  assert.throws(() => docs.restoreVersion({ id: book, revision: outside.revision, version }), { status: 428 });
  docs.restoreVersion({ id: book, revision: outside.revision, version, confirm: version });
  assert.equal(fs.readFileSync(file, 'utf8'), mixed);
  assert(docs.versions(book).some(item => item.revision === outside.revision));
});

test('drafts, copies, publication, archive, trash, search, filters and restoration use project Markdown', t => {
  const { docs, root } = fixture(t);
  docs.setTemplates({ 私人模板: '正文草稿\n' });
  const draft = docs.create({ title: '工作记录', template: '私人模板' });
  assert.match(draft.id, /^drafts\//);
  assert.equal(draft.markdown, '正文草稿\n');
  const draftEdit = docs.save({ id: draft.id, revision: draft.revision, fields: { tags: ['工作'] } });
  assert.equal(docs.index({ kind: 'drafts', query: '草稿', tag: '工作' }).length, 1);
  assert.throws(() => docs.transfer({ ...draftEdit, action: 'publish' }), { status: 428 });
  const published = docs.transfer({ ...draftEdit, action: 'publish', confirm: 'publish' });
  assert.match(published.id, /^posts\//);
  assert.match(published.data.date, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.equal(docs.versions(published.id).length, 2);
  const copy = docs.create({ id: published.id, title: '备份' });
  assert.equal(copy.markdown, draftEdit.markdown);
  assert.match(copy.id, /^drafts\//);
  const archived = docs.transfer({ ...published, action: 'archive', confirm: 'archive' });
  assert.match(archived.id, /^archive\//);
  assert.equal(docs.ids('posts').length, 1);
  assert.equal(docs.versions(archived.id).length, 3);
  const restored = docs.transfer({ ...archived, action: 'restore', confirm: 'restore' });
  assert.equal(restored.id, published.id);
  const trashed = docs.transfer({ ...restored, action: 'trash', confirm: 'trash' });
  assert.match(trashed.id, /^trash\//);
  const page = docs.create({ title: '新页面', kind: 'pages', page: 'journal' });
  assert.equal(page.id, 'pages/journal/index.md');
  assert(fs.existsSync(path.join(root, 'source/journal/index.md')));
});

test('local API sessions, Markdown import and protected media management', async t => {
  const { root, docs } = fixture(t);
  const studio = await startStudio({ directory: root, port: 0 });
  t.after(() => studio.close());
  const index = await (await fetch(studio.url)).text();
  const token = index.match(/name="studio-session" content="([^"]+)"/)[1];
  const call = async (route, value, extra = {}) => {
    const headers = { 'X-Studio-Session': token, ...extra };
    if (value !== undefined) headers['Content-Type'] = Buffer.isBuffer(value) ? 'application/octet-stream' : 'application/json';
    const response = await fetch(studio.url + route, { headers, ...(value !== undefined && {
      method: 'POST', body: Buffer.isBuffer(value) ? value : JSON.stringify(value)
    }) });
    return { status: response.status, value: await response.json() };
  };
  assert.equal((await fetch(studio.url + '/api/content')).status, 403);
  assert.equal((await call('/api/content', undefined, { Origin: 'https://another-origin.invalid' })).status, 403);
  assert.equal((await call('/api/document?id=posts%2F..%2F_config.yml')).status, 400);
  const article = Buffer.from(mixed);
  const importFile = (name, bytes = article) => call('/api/document/import?name=' + encodeURIComponent(name), bytes);
  assert.equal((await fetch(studio.url + '/api/document/import?name=private.md', {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: article
  })).status, 403);
  assert.equal((await importFile('../entry.md')).status, 400);
  assert.equal((await importFile('notes.txt')).status, 400);
  assert.equal((await importFile('encoding.md', Buffer.from([0xff]))).status, 422);
  assert.equal((await importFile('large.md', Buffer.alloc(4 * 1024 * 1024 + 1))).status, 413);
  const markdown = await importFile('原稿.markdown');
  assert.equal(markdown.status, 201);
  assert.equal(markdown.value.id, 'drafts/原稿.markdown');
  assert.equal(markdown.value.title, 'Old');
  assert.deepEqual(fs.readFileSync(path.join(root, 'source/_drafts/原稿.markdown')), article);
  const duplicate = await importFile('原稿.markdown', Buffer.from('# 新版'));
  assert.match(duplicate.value.id, /^drafts\/原稿-[a-f0-9]{8}\.markdown$/);
  assert.deepEqual(fs.readFileSync(path.join(root, 'source/_drafts/原稿.markdown')), article);
  const plainText = '# 标题\r\n\r\n一段文字。\n\n---\r\n\r\n下一段。\r\n';
  const plain = await importFile('无头部.md', Buffer.from('\uFEFF' + plainText));
  assert.equal(plain.status, 201);
  assert.equal(plain.value.title, '无头部');
  assert.equal(split(docs.read(plain.value.id).text).body, plainText);
  assert.match((await importFile('entry.md')).value.id, /^drafts\/entry-[a-f0-9]{8}\.md$/);
  assert.deepEqual(docs.ids('posts'), [book]);
  fs.linkSync(path.join(root, '_config.yml'), path.join(root, posts, 'hard-link.md'));
  assert.equal((await call('/api/document?id=posts%2Fhard-link.md')).status, 403);
  fs.unlinkSync(path.join(root, posts, 'hard-link.md'));
  const upload = '/api/media/upload?name=photo.png&category=Photography';
  assert.equal((await call(upload, Buffer.from('not a supported file'))).status, 415);
  const uploaded = (await call(upload, png)).value.item;
  assert.equal(uploaded.id, 'images/studio/Photography/photo.png');
  assert.equal((await call(upload, png)).value.duplicate, true);
  const update = '/api/media/update';
  assert.equal((await call(update, { id: uploaded.id, action: 'alt', alt: '照片' })).status, 200);
  assert.equal((await call('/api/media')).value[0].alt, '照片');
  const document = docs.get(book);
  const saved = docs.save({ id: book, revision: document.revision, markdown: '![](' + uploaded.url + ')' });
  const references = await call('/api/references?id=' + encodeURIComponent(uploaded.id));
  assert.deepEqual(references.value, [book]);
  assert.equal((await call(update, { id: uploaded.id, action: 'trash', confirm: uploaded.id })).status, 409);
  docs.save({ id: book, revision: saved.revision, markdown: 'Unlinked' });
  assert.equal((await call(update, { id: uploaded.id, action: 'trash' })).status, 428);
  const renamed = await call(update, { id: uploaded.id, action: 'rename', confirm: uploaded.id, name: '新素材' });
  assert.match(renamed.value.id, /新素材\.png$/);
  assert.equal((await call(update, { id: renamed.value.id, action: 'trash', confirm: renamed.value.id })).status, 200);
  assert.equal((await call('/api/deploy', { consent: '部署站点' })).status, 428);
  const rendered = await call('/api/render', { title: '测试', markdown:
    '# 标题\n\n{漢字^かんじ} $x^2$ !!隐藏!!\n\n::: info\n内容\n:::\n\n- [x] 任务\n\n' +
    '| A | B |\n| --- | --- |\n| 1 | 2 |\n\n' + '\x60\x60\x60js\nconst value = 1;\n\x60\x60\x60' });
  assert.equal(rendered.status, 200);
  for (const pattern of [/<ruby>/, /class="katex"/, /class="spoiler"/, /class="note info"/, /type="checkbox"/, /<table>/, /class="shiki/]) {
    assert.match(rendered.value.html, pattern);
  }
  assert.equal(rendered.value.toc.length, 1);
});

test('preview filtering preserves reader markup and removes executable content and remote loads', () => {
  const result = sanitized('<h2>Heading</h2><p onclick="x()">Text</p><script>bad()</script>' +
    '<iframe src="https://example.invalid"></iframe><img src="https://example.invalid/img">' +
    '<img src="/images/good.png" onerror="bad()"><a href="javascript:bad()">link</a>' +
    '<span style="color:red;background-image:url(https://example.invalid)">Style</span>', '<Title>');
  assert.match(result.html, /&lt;Title&gt;/);
  assert.match(result.html, /\/media\/images\/good\.png/);
  assert.match(result.html, /color:red/);
  assert.doesNotMatch(result.html, /onclick|onerror|script|iframe|example\.invalid|javascript|background-image/);
});
