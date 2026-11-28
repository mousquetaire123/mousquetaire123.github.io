'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');
const { spawn } = require('node:child_process');
const appearance = require('./model.cjs');
const { articleStore } = require('./posts.cjs');

const prefix = '/__editor';
function failure(message, status = 400) { return Object.assign(new Error(message), { status }); }
function contained(base, file) {
  const relative = path.relative(base, file);
  return relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
function atomic(file, value) {
  const temporary = `${file}.editor-tmp`;
  try { fs.writeFileSync(temporary, value); fs.renameSync(temporary, file); }
  finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}
function updateSite(raw, values, yaml) {
  const newline = raw.includes('\r\n') ? '\r\n' : '\n';
  for (const [key, value] of Object.entries(values)) {
    const lines = raw.split(/\r?\n/);
    const index = lines.findIndex(line => line.startsWith(`${key}:`));
    const replacement = `${key}: ${JSON.stringify(value)}`;
    if (index < 0) lines.push(replacement);
    else {
      // A YAML scalar can span several lines. Replace the whole value, preserving surrounding comments.
      let end = index + 1;
      while (end < lines.length && (/^\s+\S/.test(lines[end]) || /^\s*$/.test(lines[end]))) end++;
      lines.splice(index, end - index, replacement, '');
    }
    raw = lines.join(newline);
  }
  const parsed = yaml.load(raw);
  for (const [key, value] of Object.entries(values)) {
    if (parsed[key] !== value) throw failure(`无法保存 ${key}，请检查主配置的 YAML 格式。`);
  }
  return raw;
}
function imageExtension(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'png';
  if (buffer.length >= 3 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return 'jpg';
  if (buffer.length >= 6 && /^GIF8[79]a$/.test(buffer.toString('ascii', 0, 6))) return 'gif';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  throw failure('请选择 PNG、JPG、GIF 或 WebP 图片。', 415);
}
async function body(req, limit, tooLarge = '请求内容过大。') {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw failure(tooLarge, 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function startEditor(options = {}) {
  const root = fs.realpathSync(options.root || path.resolve(__dirname, '../..'));
  const projectRequire = createRequire(path.join(root, 'package.json'));
  const hexoPackage = projectRequire.resolve('hexo/package.json');
  const hexoRequire = createRequire(hexoPackage);
  const yaml = hexoRequire('js-yaml');
  const siteFile = path.join(root, '_config.yml');
  let themeFile;
  const publicDir = path.join(root, 'public');
  const assetDir = path.join(root, 'source', 'images', 'editor');
  const token = crypto.randomBytes(24).toString('hex');
  const lock = path.join(root, '.deploy-lock');
  let operation = { busy: false, action: '', log: '', error: null };
  let child;
  let address;
  function log(chunk) { operation.log = (operation.log + chunk).slice(-24000); }
  function command(file, args, env = process.env) {
    return new Promise((resolve, reject) => {
      const proc = spawn(file, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      child = proc;
      proc.stdout.on('data', chunk => log(chunk.toString()));
      proc.stderr.on('data', chunk => log(chunk.toString()));
      proc.once('error', reject);
      proc.once('close', code => {
        if (child === proc) child = null;
        code === 0 ? resolve() : reject(failure(`命令执行失败（退出码 ${code}），请查看操作日志。`, 500));
      });
    });
  }
  const build = options.build || (() => command(process.execPath,
    [path.join(path.dirname(hexoPackage), 'bin', 'hexo'), 'generate', '--force', '--bail'],
    { ...process.env, MYBLOG_LOCAL_PREVIEW: '1' }));
  const publish = options.publish || (() => command(process.execPath,
    [path.join(root, 'tools', 'deploy.cjs'), '--skip-install']));
  const articles = articleStore({ root, lock, failure, frontMatter: hexoRequire('hexo-front-matter'), yaml, build, log });
  function read() {
    const siteRaw = fs.readFileSync(siteFile, 'utf8');
    const site = yaml.load(siteRaw);
    if (!['landscape', 'kira', 'shokax'].includes(site.theme)) throw failure('此主题暂不支持工作台。');
    themeFile = path.join(root, `_config.${site.theme}.yml`);
    const themeRaw = fs.existsSync(themeFile) ? fs.readFileSync(themeFile, 'utf8') : '';
    const theme = yaml.load(themeRaw) || {};
    if (site.theme_config && Object.keys(site.theme_config).length) {
      throw failure(`主配置中存在 theme_config 覆盖，请先将它合并到 _config.${site.theme}.yml。`);
    }
    if ((site.public_dir || 'public') !== 'public' || (site.source_dir || 'source') !== 'source') {
      throw failure('这个面板需要项目使用 public/ 和 source/ 标准目录。');
    }
    for (const directory of [publicDir, path.join(root, 'source')]) {
      if (fs.existsSync(directory) && fs.realpathSync(directory) !== directory) throw failure('输出和文章目录不能重定向到其他位置。');
    }
    const state = appearance.fromConfig(site, theme);
    return { state, revision: crypto.createHash('sha256').update(siteRaw + '\0' + themeRaw).digest('hex'), siteRaw, themeRaw, theme, site };
  }
  async function locked(task) {
    try { fs.mkdirSync(lock); }
    catch (error) { if (error.code === 'EEXIST') throw failure('部署或其他编辑器正在构建，请稍后重试。', 409); throw error; }
    try { return await task(); } finally { fs.rmdirSync(lock); }
  }
  function begin(action) {
    if (operation.busy) throw failure('当前操作尚未结束，请稍后重试。', 409);
    operation = { busy: true, action, log: '', error: null };
  }
  function json(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  }
  async function save(payload) {
    const before = read();
    if (payload.revision !== before.revision) throw failure('配置已在其他地方修改。请重新读取已保存设置后再编辑。', 409);
    let state;
    try { state = appearance.normalize(payload.state); }
    catch (error) { throw failure(error.message); }
    if (state.theme !== before.state.theme) throw failure('主题已改变，请重新读取配置。', 409);
    const siteRaw = updateSite(before.siteRaw, Object.fromEntries(
      ['title', 'subtitle', 'author', 'description'].map(key => [key, state[key]])), yaml);
    let updatedTheme;
    if (state.theme === 'kira') {
      const accent = state.visual.accent.slice(1);
      updatedTheme = { ...before.theme, avatar: state.avatar,
        background: { ...before.theme.background, path: state.banner },
        menu: Object.fromEntries(state.menu.map(item => [item.label,
          [item.url, before.theme.menu?.[item.label]?.[1] || 'icon-unordered-list']])),
        color: { ...before.theme.color, first: { r: parseInt(accent.slice(0,2),16), g: parseInt(accent.slice(2,4),16), b: parseInt(accent.slice(4,6),16) } },
        visual_sidebar: state.sidebar, visual: state.visual };
    } else if (state.theme === 'landscape') {
      updatedTheme = { ...before.theme, menu: Object.fromEntries(state.menu.map(item => [item.label, item.url])),
        sidebar: state.sidebar === 'none' ? false : state.sidebar, banner: state.banner, subtitle: '', visual: state.visual };
    }
    const themeRaw = updatedTheme ? yaml.dump(updatedTheme, { lineWidth: -1 }) : before.themeRaw;
    const themeChanged = themeRaw !== before.themeRaw;
    await locked(async () => {
      try {
        atomic(siteFile, siteRaw);
        if (themeChanged) atomic(themeFile, themeRaw);
        await build();
        if (!fs.statSync(path.join(publicDir, 'index.html')).size) throw failure('首页生成失败。', 500);
      } catch (error) {
        atomic(siteFile, before.siteRaw);
        if (themeChanged) atomic(themeFile, before.themeRaw);
        log('\n保存失败，已恢复原配置。正在恢复预览…\n');
        try { await build(); } catch { log('\n预览恢复失败，请查看日志并重新启动面板。\n'); }
        throw error;
      }
    });
    return read();
  }
  function serveFile(res, base, pathname) {
    let file = path.resolve(base, `.${pathname}`);
    if (file !== base && !contained(base, file)) throw failure('找不到页面。', 404);
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file) || !contained(fs.realpathSync(base), fs.realpathSync(file)) || !fs.statSync(file).isFile()) {
      throw failure('找不到页面。', 404);
    }
    const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.cjs': 'text/javascript',
      '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
      '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2', '.xml': 'application/xml' };
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  }
  read();
  operation = { busy: true, action: '准备预览', log: '', error: null };
  try { await locked(build); }
  catch (error) {
    if (operation.log) error.message += `\n${operation.log}`;
    throw error;
  }
  operation.busy = false;
  const server = http.createServer(async (req, res) => {
    try {
      if (req.headers.host !== new URL(address).host) throw failure('仅允许通过本地编辑器地址访问。', 403);
      const url = new URL(req.url, address);
      const pathname = decodeURIComponent(url.pathname);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'same-origin');
      if (pathname.startsWith(`${prefix}/api/`)) {
        if (req.headers['x-editor-token'] !== token || (req.headers.origin && req.headers.origin !== address)) {
          throw failure('编辑器会话已失效，请刷新页面。', 403);
        }
        const endpoint = pathname.slice(`${prefix}/api/`.length);
        if (endpoint === 'status' && req.method === 'GET') return json(res, 200, operation);
        if (endpoint === 'state' && req.method === 'GET') {
          if (operation.busy) throw failure('当前正在更新，请稍后重试。', 409);
          const { state, revision } = read(); return json(res, 200, { state, revision });
        }
        if (operation.busy) throw failure('当前操作尚未结束，请稍后重试。', 409);
        if (req.method === 'GET' && endpoint === 'articles') {
          return json(res, 200, { articles: articles.list() });
        }
        if (req.method === 'GET' && endpoint === 'article') {
          return json(res, 200, articles.get(url.searchParams.get('id')));
        }
        if (req.method === 'POST' && (endpoint === 'article/save' || endpoint === 'article/submit')) {
          const payload = JSON.parse((await body(req, 4 * 1024 * 1024, '文章请求内容过大，最多 4 MB。')).toString('utf8'));
          const submit = endpoint === 'article/submit';
          begin(submit ? '提交文章' : '保存文章');
          try {
            const result = await locked(() => articles.save(payload, submit, read().site));
            return json(res, 200, result);
          } catch (error) {
            operation.error = error.message;
            throw error;
          } finally { operation.busy = false; }
        }
        if (endpoint === 'upload' && req.method === 'POST') {
          const buffer = await body(req, 8 * 1024 * 1024, '背景图片最多 8 MB。');
          const extension = imageExtension(buffer);
          const name = `banner-${crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 24)}.${extension}`;
          for (const directory of [path.dirname(assetDir), assetDir]) {
            if (!fs.existsSync(directory)) fs.mkdirSync(directory);
            if (!contained(root, fs.realpathSync(directory))) throw failure('图片目录不能指向项目外。');
          }
          try { fs.writeFileSync(path.join(assetDir, name), buffer, { flag: 'wx' }); }
          catch (error) { if (error.code !== 'EEXIST') throw error; }
          return json(res, 200, { url: `/images/editor/${name}` });
        }
        if (endpoint === 'save' && req.method === 'POST') {
          const payload = JSON.parse((await body(req, 64000)).toString('utf8'));
          begin('保存并构建');
          try {
            const { state, revision } = await save(payload);
            operation.busy = false; return json(res, 200, { state, revision });
          } catch (error) { operation.busy = false; operation.error = error.message; throw error; }
        }
        if (endpoint === 'deploy' && req.method === 'POST') {
          const payload = JSON.parse((await body(req, 64000)).toString('utf8'));
          if (payload.revision !== read().revision) throw failure('配置已经改变，请先保存或重新读取。', 409);
          if (fs.existsSync(lock)) throw failure('已有部署正在运行，请稍后重试。', 409);
          begin('备份源码并发布');
          Promise.resolve().then(publish).catch(error => { operation.error = error.message; })
            .finally(() => { operation.busy = false; });
          return json(res, 202, { started: true });
        }
        throw failure('接口不存在。', 404);
      }
      if (!['GET', 'HEAD'].includes(req.method)) throw failure('不支持的请求方法。', 405);
      if (pathname === prefix || pathname === `${prefix}/`) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; frame-src 'self'; object-src 'none'; frame-ancestors 'self'" });
        return res.end(fs.readFileSync(path.join(__dirname, 'ui', 'index.html'), 'utf8').replace('EDITOR_TOKEN', token));
      }
      if (pathname === `${prefix}/model.js`) return serveFile(res, __dirname, '/model.cjs');
      if ([`${prefix}/app.js`, `${prefix}/style.css`].includes(pathname)) return serveFile(res, path.join(__dirname, 'ui'), pathname.slice(prefix.length));
      if (pathname.startsWith(prefix)) throw failure('找不到页面。', 404);
      if (pathname.startsWith('/images/editor/') && fs.existsSync(assetDir)) return serveFile(res, assetDir, pathname.slice('/images/editor'.length));
      return serveFile(res, publicDir, pathname);
    } catch (error) {
      if (!res.headersSent) json(res, error.status || (error instanceof SyntaxError ? 400 : 500), { error: error.message });
      else res.end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 4567, '127.0.0.1', resolve);
  });
  address = `http://127.0.0.1:${server.address().port}`;
  return { server, url: `${address}${prefix}/`, close: () => {
    if (child) child.kill();
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  } };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const portIndex = args.indexOf('--port');
  const port = portIndex < 0 ? 4567 : Number(args[portIndex + 1]);
  if (!Number.isInteger(port) || port < 0 || port > 65535) { console.error('端口不正确。'); process.exit(1); }
  startEditor({ port }).then(editor => {
    console.log(`\n博客工作台：${editor.url}\n保持此窗口运行；按 Ctrl+C 关闭。\n`);
    if (args.includes('--open') && process.platform === 'win32') {
      const browser = spawn('explorer.exe', [editor.url], { windowsHide: true, stdio: 'ignore' });
      browser.on('error', () => console.log('请在浏览器中打开上面的地址。'));
    }
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { editor.close().finally(() => process.exit()); });
  }).catch(error => { console.error(`启动失败：${error.message}`); process.exitCode = 1; });
}
module.exports = { startEditor, updateSite, imageExtension };
