'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { once } = require('node:events');
const YAML = require('yaml');
const { diffLines } = require('diff');
const { fail, readText, safePath, stat } = require('./files.cjs');
const { contentStore } = require('./content.cjs');
const { mediaStore, types } = require('./media.cjs');
const { buildManager } = require('./build.cjs');

const contentTypes = { ...types, html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8',
  xml: 'application/xml; charset=utf-8', woff2: 'font/woff2', woff: 'font/woff', ico: 'image/x-icon' };
const secure = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };

function listen(server, port) {
  server.listen(port, '127.0.0.1');
  return once(server, 'listening').then(() => 'http://127.0.0.1:' + server.address().port);
}

function serve(res, file, type, headers = {}) {
  const info = stat(file);
  if (!info?.isFile()) throw fail('文件不存在。', 404);
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': info.size, ...headers });
  const stream = fs.createReadStream(file);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

function createStudioService(directory = path.resolve(__dirname, '../..')) {
  const root = fs.realpathSync.native(directory);
  const config = YAML.parse(readText(safePath(root, '_config.yml')).text);
  const docs = contentStore(root, config);
  const media = mediaStore(root, docs);
  let preview;
  let previewOrigin;
  let opening;
  const operations = buildManager(root, () => previewOrigin ?? null);
  function startPreview() {
    if (opening) return opening;
    preview = http.createServer((req, res) => {
      try {
        if (req.headers.host !== new URL(previewOrigin).host || req.method !== 'GET') throw fail('请求无效。', 403);
        const base = operations.output();
        if (!base) throw fail('请先构建本站。', 404);
        const pathname = decodeURIComponent(new URL(req.url, previewOrigin).pathname).slice(1);
        let file = safePath(base, pathname.endsWith('/') || !pathname ? pathname + 'index.html' : pathname);
        if (stat(file)?.isDirectory()) file = safePath(base, pathname + '/index.html');
        serve(res, file, contentTypes[path.extname(file).slice(1)] || 'application/octet-stream', {
          ...secure, 'X-Frame-Options': 'DENY',
          'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' data:; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; connect-src 'self'"
        });
      } catch (error) { res.writeHead(error.status || 404, secure).end(error.status ? error.message : '预览文件不可用。'); }
    });
    opening = listen(preview, 0).then(url => (previewOrigin = url)).catch(error => {
      opening = null;
      throw error;
    });
    return opening;
  }
  async function closePreview() {
    await opening?.catch(() => {});
    if (preview?.listening) await new Promise(resolve => preview.close(resolve));
    opening = preview = previewOrigin = null;
  }
  function compare(id, from, to) {
    const current = docs.read(id);
    const snapshots = docs.versions(id);
    const lookup = value => {
      if (!value || value === 'current' || value === current.revision) return current;
      const version = snapshots.find(item => item.version === value || item.revision === value);
      if (!version) throw fail('指定版本不可用。', 404);
      return docs.versions(id, version.version);
    };
    const left = lookup(from), right = lookup(to);
    const changes = diffLines(left.text, right.text, { maxEditLength: 6000 });
    return { fromRevision: left.revision, toRevision: right.revision, changes: changes ?? [], truncated: !changes };
  }
  return { root, config, docs, media, operations, startPreview, closePreview, compare };
}

module.exports = { createStudioService, contentTypes, secure, listen, serve };
