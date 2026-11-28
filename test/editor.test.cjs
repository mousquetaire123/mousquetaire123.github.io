'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startEditor } = require('../tools/editor/server.cjs');
const { normalize } = require('../tools/editor/model.cjs');

const project = path.resolve(__dirname, '..');
function fixture(t, theme = 'kira') {
  const root = fs.mkdtempSync(path.join(project, '.deploy-editor-test-'));
  for (const file of ['package.json', '_config.yml', `_config.${theme}.yml`]) fs.copyFileSync(path.join(project, file), path.join(root, file));
  const configFile = path.join(root, '_config.yml');
  fs.writeFileSync(configFile, fs.readFileSync(configFile, 'utf8').replace(/^theme: .*/m, `theme: ${theme}`));
  for (const directory of ['source', 'scripts', 'tools']) fs.cpSync(path.join(project, directory), path.join(root, directory), { recursive: true });
  fs.symlinkSync(path.join(project, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  t.after(() => {
    fs.unlinkSync(path.join(root, 'node_modules'));
    const target = fs.realpathSync(root);
    const relative = path.relative(fs.realpathSync(project), target);
    assert.match(relative, /^\.deploy-editor-test-[\w-]+$/);
    fs.rmSync(target, { recursive: true, force: true });
  });
  return root;
}
async function open(t, options) {
  const editor = await startEditor({ port: 0, ...options });
  t.after(() => editor.close());
  const html = await (await fetch(editor.url)).text();
  const token = /name="editor-token" content="([a-f0-9]+)"/.exec(html)[1];
  async function request(endpoint, data, headers = {}) {
    const response = await fetch(`${editor.url}api/${endpoint}`, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { 'X-Editor-Token': token, 'Content-Type': 'application/json', ...headers },
      body: data === undefined ? undefined : Buffer.isBuffer(data) ? data : JSON.stringify(data)
    });
    return { status: response.status, body: await response.json() };
  }
  return { ...editor, request, token };
}
function fakeBuild(root) {
  fs.mkdirSync(path.join(root, 'public'), { recursive: true });
  fs.writeFileSync(path.join(root, 'public', 'index.html'), '<html>Preview</html>');
}

for (const theme of ['kira', 'landscape']) test(`${theme} 保存设置后真实页面生效，部署配置保留`, async t => {
  const root = fixture(t, theme);
  if (theme === 'kira') {
    const postFile = path.join(root, 'source', '_posts', 'My-New-Post.md');
    fs.writeFileSync(postFile, fs.readFileSync(postFile, 'utf8').replace('tags:', 'categories: [随笔]\ntags: [测试]') + '\n![Local image](images/owned.png)\n');
  }
  const original = fs.readFileSync(path.join(root, '_config.yml'), 'utf8');
  const editor = await open(t, { root });
  const initial = await editor.request('state');
  const updated = structuredClone(initial.body.state);
  updated.title = '山间手记'; updated.subtitle = '记录与生长'; updated.visual.accent = '#49764e';
  updated.visual.radius = 16; updated.sidebar = 'left';
  updated.menu = [{ label: '首页', url: '/' }, { label: '归档', url: '/archives/' }];
  const result = await editor.request('save', { state: updated, revision: initial.body.revision });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const blog = await (await fetch(new URL('/', editor.url))).text();
  assert.match(blog, /山间手记/); assert.match(blog, /记录与生长/);
  assert.match(blog, /border-radius:16px/); assert.match(blog, /#49764e/);
  assert.match(blog, theme === 'kira' ? /kira-list-item-content[^>]*>\s*首页/ : /class="main-nav-link"[^>]*>首页/);
  assert.doesNotMatch(blog, theme === 'kira' ? /kira-list-item-content[^>]*>\s*Home/ : /class="main-nav-link"[^>]*>Home/);
  assert.match(blog, /order:-1/);
  if (theme === 'kira') {
    const config = fs.readFileSync(path.join(root, '_config.kira.yml'), 'utf8');
    assert.match(config, /icon-unordered-list|icon-home/);
    assert.match(config, /r: 73/);
    assert.match(config, /sidebar: ''/);
    const post = fs.readFileSync(path.join(root, 'public', '2026', '07', '03', 'My-New-Post', 'index.html'), 'utf8');
    assert.match(post, /修钟表的人/);
    assert.match(post, /kira-post/);
    assert.ok(post.includes('data-src="/images/owned.png"'), 'Article images must keep their local site URL');
    assert.doesNotMatch(post, /cdn\.jsdelivr\.net\/gh\/ch1ny\/ch1ny\.github\.io/);
    for (const route of ['archives', 'categories/随笔', 'tags/测试']) {
      const archive = fs.readFileSync(path.join(root, 'public', route, 'index.html'), 'utf8');
      assert.ok(archive.includes('class="kira-archives"'), `${route} must use the Kira archive view`);
      assert.ok(!archive.includes('class="kira-posts"'), `${route} must not fall back to the home template`);
    }
  }
  const site = fs.readFileSync(path.join(root, '_config.yml'), 'utf8');
  assert.equal(site.slice(site.indexOf('deploy:')), original.slice(original.indexOf('deploy:')));
  assert.match(site, /# Hexo Configuration/);
  assert.notEqual(result.body.revision, initial.body.revision);
  const stale = await editor.request('save', { state: updated, revision: initial.body.revision });
  assert.equal(stale.status, 409);
});

test('ShokaX 可保存站点信息，预览使用原版主题并保留主题配置', async t => {
  const root = fixture(t, 'shokax');
  const configFile = path.join(root, '_config.shokax.yml');
  const themeConfig = fs.readFileSync(configFile, 'utf8');
  const editor = await open(t, { root });
  const initial = (await editor.request('state')).body;
  assert.equal(initial.state.theme, 'shokax');
  initial.state.title = '春日手记';
  const update = await editor.request('save', initial);
  assert.equal(update.status, 200, JSON.stringify(update.body));
  const home = await (await fetch(new URL('/', editor.url))).text();
  assert.ok(home.includes('春日手记') && home.includes('id="waves"') && home.includes('ShokaX'));
  assert.equal(home.includes('id="blog-appearance"'), false);
  assert.equal(fs.readFileSync(configFile, 'utf8'), themeConfig);
  assert.equal((await fetch(new URL('/assets/mount-fuji.jpg', editor.url))).status, 200);
  const script = await (await fetch(new URL('/js/siteInit.js', editor.url))).text();
  assert.equal(script.includes('检测到非法仿冒网站'), false);
});

test('写入需要本地会话；拒绝跨站请求、不正确设置和伪装图片', async t => {
  const root = fixture(t);
  const editor = await open(t, { root, build: () => fakeBuild(root) });
  const missing = await fetch(`${editor.url}api/state`);
  assert.equal(missing.status, 403);
  const crossSite = await editor.request('state', undefined, { Origin: 'https://example.invalid' });
  assert.equal(crossSite.status, 403);
  const initial = await editor.request('state');
  const invalid = structuredClone(initial.body.state);
  invalid.menu[0].url = 'javascript:alert(1)';
  assert.equal((await editor.request('save', { state: invalid, revision: initial.body.revision })).status, 400);
  assert.equal((await editor.request('upload', Buffer.from('<svg>not a raster image</svg>'))).status, 415);
  assert.throws(() => normalize({ ...initial.body.state, visual: { accent: '</style><script>' } }));
  const secret = await fetch(new URL('/_config.yml', editor.url));
  assert.equal(secret.status, 404);
});

test('背景上传到项目素材目录，保存后保留图片路径', async t => {
  const root = fixture(t);
  const editor = await open(t, { root, build: () => fakeBuild(root) });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jxuQAAAAASUVORK5CYII=', 'base64');
  const uploaded = await editor.request('upload', png);
  assert.equal(uploaded.status, 200);
  assert.match(uploaded.body.url, /^\/images\/editor\/banner-[a-f0-9]{24}\.png$/);
  const image = await fetch(new URL(uploaded.body.url, editor.url));
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
  const current = (await editor.request('state')).body;
  current.state.banner = uploaded.body.url;
  assert.equal((await editor.request('save', current)).status, 200);
  assert.match(fs.readFileSync(path.join(root, '_config.kira.yml'), 'utf8'), /banner-.*\.png/);
});

test('构建失败恢复配置；发布仅由发布接口显式触发并暴露结果', async t => {
  const root = fixture(t);
  let fail = false;
  let published = 0;
  const editor = await open(t, { root,
    build: () => { if (fail) throw new Error('test render failure'); fakeBuild(root); },
    publish: () => { published++; throw new Error('test authentication failure'); }
  });
  const current = (await editor.request('state')).body;
  const original = fs.readFileSync(path.join(root, '_config.yml'), 'utf8');
  current.state.title = 'Should roll back'; fail = true;
  assert.equal((await editor.request('save', current)).status, 500);
  assert.equal(fs.readFileSync(path.join(root, '_config.yml'), 'utf8'), original);
  assert.equal(fs.existsSync(path.join(root, '.deploy-lock')), false);
  assert.equal(published, 0);
  const fresh = (await editor.request('state')).body;
  assert.equal((await editor.request('deploy', { revision: fresh.revision })).status, 202);
  const status = await editor.request('status');
  assert.equal(published, 1);
  assert.equal(status.body.busy, false);
  assert.match(status.body.error, /authentication failure/);
});

test('ShokaX 文章可保存草稿、提交并更新真实页面', async t => {
  const root = fixture(t, 'shokax');
  const editor = await open(t, { root });
  const home = () => fetch(new URL('/', editor.url)).then(response => response.text());
  const initial = (await editor.request('articles')).body.articles;
  assert.ok(initial.some(item => item.id === 'posts/hello-world.md'));
  const draft = await editor.request('article/save', { title: '工作台测试', markdown: '这是第一份草稿。' });
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  assert.equal(draft.body.kind, 'drafts');
  const draftFile = path.join(root, 'source', '_drafts', path.basename(draft.body.id));
  assert.ok(fs.existsSync(draftFile));
  assert.doesNotMatch(await home(), /工作台测试/);
  assert.equal((await editor.request('article?id=' + encodeURIComponent(draft.body.id))).body.markdown, '这是第一份草稿。');
  assert.equal((await editor.request('article/submit', { ...draft.body, revision: 'old' })).status, 409);
  assert.equal((await editor.request('article?id=' + encodeURIComponent('posts/../_config.yml'))).status, 400);

  const submitted = await editor.request('article/submit', draft.body);
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  assert.equal(submitted.body.kind, 'posts');
  assert.equal(fs.existsSync(draftFile), false);
  assert.match(await home(), /工作台测试/);
  assert.deepEqual((await editor.request('articles')).body.articles.filter(item => item.title === '工作台测试')
    .map(item => item.kind), ['posts']);
  const before = JSON.parse(fs.readFileSync(path.join(root, 'db.json'))).models.Post
    .find(item => item.source === '_posts/hello-world.md');
  const legacy = (await editor.request('article?id=posts%2Fhello-world.md')).body;
  const updated = await editor.request('article/save', { ...legacy, title: '改动过的文章标题', markdown: '# 新的正文' });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.id, legacy.id);
  const after = JSON.parse(fs.readFileSync(path.join(root, 'db.json'))).models.Post
    .find(item => item.source === before.source);
  assert.equal(after.slug, before.slug);
  assert.equal(after.date.slice(0, 19), before.date.slice(0, 19));
  const legacyHref = /<a[^>]+href="([^"]*\/hello-world\/)"[^>]*>/.exec(await home())[1];
  assert.match(await (await fetch(new URL(legacyHref, editor.url))).text(), /新的正文/);
});

test('提交失败保留原草稿和元数据，同名文章得到保护', async t => {
  const root = fixture(t);
  let fail = false;
  const editor = await open(t, { root, build: () => {
    if (fail) throw new Error('Article build error');
    fakeBuild(root);
  } });
  const drafts = path.join(root, 'source', '_drafts');
  fs.mkdirSync(drafts, { recursive: true });
  const raw = '---\ntitle: 草稿\ntags: [随笔]\ncategories: [[一级, 二级]]\ncover: /images/cover.png\n---\n原正文\n';
  fs.writeFileSync(path.join(drafts, 'hello-world.md'), raw);
  const collision = (await editor.request('article?id=drafts%2Fhello-world.md')).body;
  assert.equal((await editor.request('article/submit', collision)).status, 409);
  const file = path.join(drafts, 'new.md');
  fs.writeFileSync(file, raw);
  const draft = (await editor.request('article?id=drafts%2Fnew.md')).body;
  fail = true;
  const failed = await editor.request('article/submit', { ...draft, title: '提交后的标题' });
  assert.equal(failed.status, 500, JSON.stringify(failed.body));
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
  const post = path.join(root, 'source', '_posts', 'new.md');
  assert.equal(fs.existsSync(post), false);
  fail = false;
  assert.equal((await editor.request('article/submit', { ...draft, title: '提交后的标题' })).status, 200);
  const saved = fs.readFileSync(post, 'utf8');
  assert.match(saved, /cover: \/images\/cover\.png/);
  assert.match(saved, /随笔/);
  assert.match(saved, /一级[\s\S]+二级/);
  assert.match(saved, /title: 提交后的标题/);
});
