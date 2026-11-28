'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { parseArgs } = require('node:util');
const { buildSync } = require('esbuild');
const YAML = require('yaml');
const { diffLines } = require('diff');
const { documentLimit, fail, readText, safePath, stat } = require('./files.cjs');
const { fields } = require('./frontmatter.cjs');
const { renderer } = require('./preview.cjs');
const { createStudioService, contentTypes, secure, listen, serve } = require('./service.cjs');
const { control } = require('./mcp/control.cjs');
const { tools, catalog } = require('./mcp/tools.cjs');

const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; " +
  "img-src 'self' data: blob:; media-src 'self'; font-src 'self'; frame-src 'self' about:; " +
  "frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";

async function payload(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw fail('请求超出大小限制。', 413);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function startStudio({ directory = path.resolve(__dirname, '../..'), port = 4573 } = {}) {
  const service = createStudioService(directory);
  const { root, config, docs, media, operations } = service;
  const guard = control(service);
  const mcpCatalog = catalog(tools(service, guard));
  const themeFile = safePath(root, '_config.shokax.yml');
  const theme = stat(themeFile) ? YAML.parse(readText(themeFile).text) : {};
  const render = await renderer(root, theme, config.author);
  const token = randomBytes(32).toString('base64url');
  const ui = path.join(__dirname, 'ui');
  const index = fs.readFileSync(path.join(ui, 'index.html'), 'utf8').replace('__STUDIO_SESSION__', token);
  const script = buildSync({ entryPoints: [path.join(ui, 'app.js')], bundle: true, write: false,
    format: 'esm', target: 'es2022', minify: true }).outputFiles[0].contents;
  const katex = path.dirname(require.resolve('katex/dist/katex.min.css'));
  await service.startPreview();
  let origin;
  const getRoutes = {
    '/api/info': () => ({ avatar: media.avatar(), fields, groups: media.groups,
      project: config.title, author: config.author, templates: docs.templates() }),
    '/api/content': query => docs.index(Object.fromEntries(query)),
    '/api/document': query => docs.get(query.get('id')),
    '/api/versions': query => {
      const id = query.get('id');
      const version = query.get('version');
      if (!version) return docs.versions(id);
      const entry = docs.versions(id, version);
      const changes = diffLines(docs.read(id).text, entry.text, { maxEditLength: 6000 });
      return { ...entry, changes: changes || [{ value: entry.text }] };
    },
    '/api/media': () => media.list(),
    '/api/references': query => media.references(query.get('id')),
    '/api/operations': () => operations.status(),
    '/api/mcp': () => ({ ...guard.state(), tools: mcpCatalog }),
    '/api/mcp/diff': query => service.compare(query.get('id'), query.get('from'), query.get('to'))
  };
  const audited = {
    '/api/save': 'update_post', '/api/create': 'create_document', '/api/transfer': 'move_document',
    '/api/restore': 'restore_version', '/api/templates': 'update_templates', '/api/media/update': 'update_asset',
    '/api/build': 'build_site', '/api/deploy': 'publish_site'
  };
  const postRoutes = {
    '/api/save': docs.save, '/api/create': docs.create, '/api/transfer': docs.transfer,
    '/api/restore': docs.restoreVersion, '/api/templates': docs.setTemplates,
    '/api/media/update': media.update,
    '/api/render': ({ markdown, title }) => {
      if (typeof markdown !== 'string' || typeof title !== 'string' || markdown.length > 500000 || title.length > 500) {
        throw fail('实时预览支持最多 50 万字符，长文章可使用整站预览。', 413);
      }
      return render(markdown, title);
    },
    '/api/build': operations.build, '/api/review': operations.preflight, '/api/deploy': operations.deploy
  };
  function json(res, status, value) {
    const body = JSON.stringify(value);
    res.writeHead(status, { ...secure, 'Content-Type': contentTypes.json, 'Content-Security-Policy': csp });
    res.end(body);
  }
  const server = http.createServer(async (req, res) => {
    try {
      if (req.headers.host !== new URL(origin).host ||
          (req.headers.origin && req.headers.origin !== origin) ||
          (req.headers['sec-fetch-site'] === 'cross-site')) throw fail('只允许 Studio 本机会话访问。', 403);
      const url = new URL(req.url, origin);
      const route = decodeURIComponent(url.pathname);
      if (route.startsWith('/api/')) {
        if (req.headers['x-studio-session'] !== token) throw fail('请通过 Studio 页面打开本机会话。', 403);
        if (req.method === 'GET' && Object.hasOwn(getRoutes, route)) return json(res, 200, await getRoutes[route](url.searchParams));
        if (req.method !== 'POST') throw fail('接口不存在。', 404);
        if (route === '/api/document/import' && req.headers['content-type'] === 'application/octet-stream') {
          const bytes = await payload(req, documentLimit);
          return json(res, 201, await guard.run('human', 'import_markdown', {}, () =>
            docs.importMarkdown(url.searchParams.get('name'), bytes), true));
        }
        if (route === '/api/media/upload' && req.headers['content-type'] === 'application/octet-stream') {
          const bytes = await payload(req, 20 * 1024 * 1024);
          return json(res, 200, await guard.run('human', 'import_asset', {}, () => {
            const result = media.upload({ bytes, category: url.searchParams.get('category'), name: url.searchParams.get('name') || '' });
            return { ...result, files: result.duplicate ? [] : [result.item.id] };
          }, true));
        }
        const approval = route === '/api/mcp/decision';
        if ((!approval && !Object.hasOwn(postRoutes, route)) || req.headers['content-type'] !== 'application/json') throw fail('请求格式无效。', 415);
        let body;
        const bytes = await payload(req, 26 * 1024 * 1024);
        try { body = JSON.parse(bytes.toString('utf8')); } catch { throw fail('请求无法解析。'); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail('请求格式无效。');
        if (approval) {
          if (req.headers.origin !== origin || req.headers['sec-fetch-site'] !== 'same-origin') {
            throw fail('请在 Studio 浏览器会话中处理审批。', 403);
          }
          return json(res, 200, await guard.decide(body));
        }
        if (audited[route]) return json(res, 200, await guard.run('human', audited[route], body, async () => {
          const result = await postRoutes[route](body);
          if (route === '/api/build' || route === '/api/deploy') {
            // The existing UI polls progress; record the eventual outcome independently.
            const completion = operations.wait();
            return { ...result, deferred: completion };
          }
          return result;
        }, true));
        return json(res, 200, await postRoutes[route](body));
      }
      if (req.method !== 'GET') throw fail('页面不存在。', 404);
      const headers = { ...secure, 'Content-Security-Policy': csp };
      if (route === '/') return res.writeHead(200, { ...headers, 'Content-Type': contentTypes.html }).end(index);
      if (route === '/app.js') return res.writeHead(200, { ...headers, 'Content-Type': contentTypes.js }).end(script);
      if (route === '/studio.css') return serve(res, path.join(ui, 'style.css'), contentTypes.css, headers);
      if (route === '/ether/theme.css') return serve(res, safePath(root, docs.source + '/ether/theme.css'), contentTypes.css, headers);
      if (route === '/math/katex.min.css') return serve(res, path.join(katex, 'katex.min.css'), contentTypes.css, headers);
      if (/^\/math\/fonts\/[\w-]+\.woff2?$/.test(route)) {
        return serve(res, safePath(katex, route.slice(6)), contentTypes[path.extname(route).slice(1)], headers);
      }
      if (route.startsWith('/media/')) {
        const item = media.entry(route.slice(7));
        return serve(res, item.file, item.type, { ...headers, 'Content-Security-Policy': "default-src 'none'; sandbox",
          ...(item.type === 'application/pdf' && { 'Content-Disposition': 'attachment' }) });
      }
      throw fail('页面不存在。', 404);
    } catch (error) {
      if (!error.status) console.error(error);
      if (!res.headersSent) json(res, error.status || 500, { error: error.status ? error.message : 'Studio 操作失败，请查看终端日志。' });
    }
  });
  try { origin = await listen(server, port); }
  catch (error) { await service.closePreview(); throw error; }
  return { url: origin, buildPreview: operations.buildPreview,
    close: () => Promise.all([new Promise(resolve => server.close(resolve)), service.closePreview()]) };
}

function openBrowser(url) {
  const command = { win32: 'explorer.exe', darwin: 'open' }[process.platform] || 'xdg-open';
  const browser = spawn(command, [url], { windowsHide: true, stdio: 'ignore' });
  browser.once('error', () => console.log('请在浏览器中打开 ' + url));
}

async function main() {
  const { values } = parseArgs({ options: { open: { type: 'boolean' }, port: { type: 'string', default: '4573' } } });
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('端口不正确。用法：npm run studio -- [--open] [--port 4573]');
  }
  const studio = await startStudio({ port });
  let stopping = false;
  const stop = () => { stopping = true; void studio.close(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  console.log('ÉTHER Studio · 以太书写室\n' + studio.url);
  if (!values.open) return;

  console.log('正在构建本地博客预览…');
  try {
    const blog = await studio.buildPreview();
    if (stopping) return;
    console.log('本地博客首页\n' + blog);
    openBrowser(blog);
  } catch (error) {
    if (stopping) return;
    console.error('本地博客预览构建失败，可在 Studio 中重试。\n' + error.message);
  }
  openBrowser(studio.url);
}

if (require.main === module) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { startStudio };
