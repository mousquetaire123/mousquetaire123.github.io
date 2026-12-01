'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { decodeText, digest, documentLimit, exists, fail, readText, safePath, stat, walk, withLock, writeAtomic } = require('./files.cjs');
const { fields: knownFields, metadata, normalize, patchFields, serialize, split } = require('./frontmatter.cjs');

const markdownFile = /\.(?:md|markdown|mkd|mkdn|mdwn|mdtxt|mdtext|mdown)$/i;
const sheet = name => !/^[_.]/.test(name);
const templates = {
  技术文章: '## 背景\n\n## 实现\n\n## 验证\n',
  文学作品: '## 第一章\n\n',
  随笔: '',
  摄影游记: '## 行程\n\n## 照片\n\n'
};
const starter = title => '---\ntitle: ' + JSON.stringify(title) + '\n---\n';
const slug = title => Array.from(title.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '-')
  .replace(/^-+|-+$/g, '')).slice(0, 48).join('') || 'article';

function importContent(bytes, title) {
  const text = decodeText(bytes);
  if (text.includes('\0')) throw fail('Markdown 文件含有无效字符。', 422);
  const parts = split(text);
  if (parts.leading) return bytes;
  // A Markdown horizontal rule can also match Hexo's unprefixed front matter syntax.
  try {
    if (parts.mode !== 'none' && Object.keys(metadata(parts.heading, parts.mode)).length) return bytes;
  } catch {}
  const header = starter(title).replace(/\n/g, parts.newline);
  const content = Buffer.concat([Buffer.from(parts.bom + header), bytes.subarray(Buffer.byteLength(parts.bom))]);
  if (content.length > documentLimit) throw fail('添加标题后文章超过 4 MiB。', 413);
  return content;
}

function fieldValue(value, depth = 0, budget = { items: 1000 }) {
  if (--budget.items < 0) return { source: 'raw' };
  if (value instanceof Date) return value.toISOString();
  if (value == null || ['string', 'boolean', 'number'].includes(typeof value)) return value;
  if (Array.isArray(value) && depth < 8 && value.length <= budget.items) {
    return value.map(item => fieldValue(item, depth + 1, budget));
  }
  return { source: 'raw' };
}

function contentStore(root, config) {
  const source = String(config.source_dir || 'source').replace(/\\/g, '/').replace(/\/$/, '');
  if (!/^[\w-]+(?:\/[\w-]+)*$/.test(source)) throw fail('Hexo source_dir 必须位于项目内。');
  safePath(root, source);
  const directories = {
    posts: source + '/_posts', drafts: source + '/_drafts', pages: source,
    archive: '.ether-studio/archive', trash: '.ether-studio/trash',
  };
  const privateLiterature = '.ether-studio/literature';
  function locate(id, create = false) {
    const [kind, ...parts] = typeof id === 'string' ? id.split('/') : [];
    if (!Object.hasOwn(directories, kind) || !parts.length || !markdownFile.test(parts.at(-1)) ||
        parts.some(name => !sheet(name)) || (kind === 'pages' && ['assets', 'images', 'ether'].includes(parts[0]))) {
      throw fail('文章路径无效。');
    }
    let location = [directories[kind], ...parts].join('/');
    if (kind === 'drafts' && parts[0] === 'literature' && parts.length >= 3) {
      const staged = [privateLiterature, ...parts.slice(1)].join('/');
      if (exists(safePath(root, staged)) || !exists(safePath(root, location))) location = staged;
    }
    return { file: safePath(root, location, create), kind, parts };
  }
  const privateFile = (name, create = false) => safePath(root, '.ether-studio/' + name, create);
  function readJson(name, fallback) {
    const file = privateFile(name);
    return exists(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;
  }
  function writeJson(name, value) {
    writeAtomic(privateFile(name, true), JSON.stringify(value, null, 2) + '\n');
  }
  function read(id) {
    const location = locate(id);
    return { ...location, ...readText(location.file) };
  }
  function get(id, raw = read(id)) {
    const parts = split(raw.text);
    let data = {};
    let warning = '';
    try { data = metadata(parts.heading, parts.mode); }
    catch (error) { warning = error.message; }
    const title = typeof data.title === 'string' ? data.title : path.basename(raw.parts.at(-1), path.extname(raw.parts.at(-1)));
    const visible = Object.fromEntries(Object.keys(knownFields).filter(key => Object.hasOwn(data, key))
      .map(key => [key, fieldValue(data[key])]));
    return { id, kind: raw.kind, title, revision: raw.revision, modified: raw.modified, created: raw.created,
      heading: normalize(parts.heading), mode: parts.mode, markdown: normalize(parts.body),
      newline: parts.newline === '\r\n' ? 'CRLF' : 'LF', bom: Boolean(parts.bom), data: visible, warning };
  }
  function ids(kind) {
    if (!Object.hasOwn(directories, kind)) throw fail('内容类别无效。');
    const dir = directories[kind];
    const document = name => markdownFile.test(name) && sheet(name.split('/').at(-1));
    const ids = walk(root, dir, document,
      name => sheet(name) && (kind !== 'pages' || !['assets', 'images', 'ether'].includes(name)))
      .map(name => kind + name.slice(dir.length));
    if (kind !== 'drafts') return ids;
    const literature = walk(root, privateLiterature, document, sheet)
      .map(name => 'drafts/literature' + name.slice(privateLiterature.length));
    return [...new Set([...ids, ...literature])];
  }
  function index({ query = '', kind, sort, category, tag } = {}) {
    const results = (kind ? [kind] : ['posts', 'drafts', 'pages', 'archive', 'trash']).flatMap(ids);
    const term = query.toLocaleLowerCase();
    const list = [];
    for (const id of results) {
      try {
        const { markdown, heading, ...item } = get(id);
        item.categories = [item.data.categories ?? []].flat(Infinity).filter(value => typeof value === 'string');
        item.tags = [item.data.tags ?? []].flat(Infinity).filter(value => typeof value === 'string');
        item.date = item.data.date;
        delete item.data;
        if (term && ![item.title, id, heading, markdown].some(value => value.toLocaleLowerCase().includes(term))) continue;
        if (category && !item.categories.includes(category)) continue;
        if (tag && !item.tags.includes(tag)) continue;
        list.push(item);
      } catch (error) {
        if (!error.status) throw error;
        list.push({ id, kind: id.split('/')[0], title: id.split('/').at(-1), warning: error.message,
          categories: [], tags: [], created: 0, modified: 0 });
      }
    }
    const created = item => Date.parse(item.date) || item.created;
    return list.sort(sort === 'created' ? (a, b) => created(b) - created(a) : (a, b) => b.modified - a.modified);
  }
  function expected(id, revision) {
    let current;
    try { current = read(id); }
    catch (error) {
      if (error.status === 404) throw fail('文件已在外部移动或删除，本次内容仍保留在编辑区。', 409);
      throw error;
    }
    if (current.revision !== revision) throw fail('文件已在其他编辑器中变更。请比较内容后再保存。', 409);
    return current;
  }
  function snapshot(id, raw, reason) {
    const folder = 'history/' + digest(id);
    const entry = { version: Date.now() + '-' + randomUUID(), date: new Date().toISOString(),
      id, reason, revision: raw.revision, text: raw.text };
    writeAtomic(privateFile(folder + '/' + entry.version + '.json', true), JSON.stringify(entry));
  }
  function versions(id, version) {
    locate(id);
    if (version && !/^\d{13}-[a-f0-9-]{36}$/.test(version)) throw fail('版本编号无效。');
    const lineage = readJson('lineage.json', {});
    const folders = [id, ...(lineage[id] || [])].map(key => '.ether-studio/history/' + digest(key));
    const files = folders.flatMap(folder => walk(root, folder, name => name.endsWith('.json')));
    if (version) {
      const file = files.find(name => name.endsWith('/' + version + '.json'));
      if (!file) throw fail('找不到此版本。', 404);
      return JSON.parse(readText(safePath(root, file), 26 * 1024 * 1024).text);
    }
    return files.sort((a, b) => b.split('/').at(-1).localeCompare(a.split('/').at(-1))).map(file => {
      const { text, ...entry } = JSON.parse(readText(safePath(root, file), 26 * 1024 * 1024).text);
      return entry;
    });
  }
  function save({ id, revision, heading, markdown, fields, reason }, allowPrivate = false, validate = null) {
    return withLock(root, () => {
      const raw = expected(id, revision);
      if (!allowPrivate && ['archive', 'trash'].includes(raw.kind)) throw fail('请先恢复该文件。', 409);
      const parts = split(raw.text);
      heading = heading ?? normalize(parts.heading);
      markdown = markdown ?? normalize(parts.body);
      if (typeof heading !== 'string' || typeof markdown !== 'string' || heading.includes('\0') || markdown.includes('\0')) {
        throw fail('文章内容格式无效。');
      }
      heading = normalize(heading);
      if (fields) heading = patchFields(heading, parts.mode, fields);
      const next = serialize(parts, heading, normalize(markdown));
      const nextParts = split(next);
      if ((nextParts.mode !== parts.mode && parts.mode !== 'none') ||
          normalize(nextParts.heading) !== heading || normalize(nextParts.body) !== normalize(markdown)) {
        throw fail('Front Matter 分隔符与正文发生冲突。', 422);
      }
      if (heading !== normalize(parts.heading)) metadata(heading, parts.mode);
      if (Buffer.byteLength(next) > documentLimit) throw fail('文章超过 4 MiB。', 413);
      if (validate) validate(metadata(nextParts.heading, nextParts.mode));
      if (next !== raw.text) {
        snapshot(id, raw, reason === 'auto' ? '自动保存前' : '手动保存前');
        writeAtomic(raw.file, next, () => expected(id, revision));
      }
      return get(id);
    });
  }
  function createDocumentSet(plan, accepts) {
    return withLock(root, () => {
      const { entries, commit } = plan();
      const targets = entries.map(({ id, bytes }) => {
        if (!accepts(id) || bytes.length > documentLimit) throw fail('文学文件路径无效或超过大小限制。');
        const file = locate(id, true).file;
        if (exists(file) || (id.startsWith('drafts/') && exists(locate('posts/' + id.slice(7)).file))) {
          throw fail('章节路径已存在：' + id, 409);
        }
        return { id, file, bytes };
      });
      const written = [];
      try {
        for (const target of targets) {
          writeAtomic(target.file, target.bytes, undefined, true);
          written.push(target);
          if (!fs.readFileSync(target.file).equals(target.bytes)) throw fail('章节写入后的校验失败。', 409);
        }
        const results = targets.map(target => get(target.id));
        commit?.();
        return results;
      } catch (error) {
        for (const item of written.reverse()) {
          const file = locate(item.id).file;
          if (exists(file) && fs.readFileSync(file).equals(item.bytes)) fs.unlinkSync(file);
        }
        throw error;
      }
    });
  }
  const createDraftSet = plan => createDocumentSet(plan, id => id.startsWith('drafts/'));
  const createLiteraturePages = plan => createDocumentSet(plan,
    id => /^pages\/literature\/[a-z0-9-]+(?:\/(?:\d+|opening|closing))?\/index\.md$/.test(id));
  function create({ title, kind = 'drafts', id, template, page, markdown }) {
    return withLock(root, () => {
      const original = id ? read(id) : null;
      if (typeof title !== 'string' || !title.trim() || title.length > 200 || /[\r\n]/.test(title)) throw fail('请输入有效的标题。');
      if (!['drafts', 'pages'].includes(kind)) throw fail('新文章请先存为草稿。');
      const name = slug(title) + '-' + randomUUID().slice(0, 8);
      const destination = kind + '/' + (kind === 'pages' ? (page || name) + '/index.md' : name + '.md');
      const file = locate(destination, true).file;
      const custom = readJson('templates.json', templates);
      const body = markdown ?? (Object.hasOwn(custom, template) ? custom[template] : '');
      if (typeof body !== 'string' || body.includes('\0')) throw fail('草稿正文格式无效。');
      const text = original ? original.text : starter(title.trim()) + body;
      if (Buffer.byteLength(text) > documentLimit) throw fail('文章超过 4 MiB。', 413);
      writeAtomic(file, text, undefined, true);
      return get(destination);
    });
  }
  function importMarkdown(name, bytes) {
    if (typeof name !== 'string' || !sheet(name) || !markdownFile.test(name) || /[\\/:*?"<>|\x00-\x1f]/.test(name)) {
      throw fail('请选择文件名有效的 Markdown 文章。');
    }
    if (bytes.length > documentLimit) throw fail('文章超过 4 MiB。', 413);
    const extension = path.extname(name);
    const base = path.basename(name, extension);
    const content = importContent(bytes, base);
    return withLock(root, () => {
      const occupied = new Set();
      for (const kind of ['drafts', 'posts']) {
        const dir = safePath(root, directories[kind]);
        if (exists(dir)) {
          for (const entry of fs.readdirSync(dir)) occupied.add(entry.toLowerCase());
        }
      }
      let candidate = name;
      while (occupied.has(candidate.toLowerCase())) candidate = base + '-' + randomUUID().slice(0, 8) + extension;
      const id = 'drafts/' + candidate;
      const file = locate(id, true).file;
      writeAtomic(file, content, undefined, true);
      return get(id);
    });
  }
  function transfer({ id, revision, action, confirm }) {
    return withLock(root, () => {
      const before = expected(id, revision);
      if (confirm !== action) throw fail('请确认这项文件操作。', 428);
      const entries = readJson('locations.json', {});
      let destination;
      let text = before.text;
      if (action === 'publish' && before.kind === 'drafts') {
        const parts = split(text);
        const data = metadata(parts.heading, parts.mode);
        if (data.ether_stage === 'discarded') throw fail('废弃稿须先调整稿件状态才能发布。', 409);
        if (!normalize(parts.body).trim()) throw fail('发布前请填写正文。');
        const changes = {};
        if (!data.date) changes.date = new Intl.DateTimeFormat('sv-SE', { timeZone: config.timezone || 'Asia/Shanghai',
          dateStyle: 'short', timeStyle: 'medium' }).format(new Date()).replace(',', '');
        if (data.published === false) changes.published = true;
        if (Object.keys(changes).length) {
          if (parts.mode === 'json') throw fail('请先在原始 JSON 中填写 date 并设为公开，再发布草稿。', 422);
          text = serialize(parts, patchFields(normalize(parts.heading), parts.mode, changes), normalize(parts.body));
        }
        destination = ['posts', ...before.parts].join('/');
      } else if (action === 'restore' && ['archive', 'trash'].includes(before.kind)) {
        destination = entries[id];
        if (!destination) throw fail('找不到可恢复的原始路径。', 409);
      } else if (['archive', 'trash'].includes(action) && !['archive', 'trash'].includes(before.kind)) {
        destination = action + '/' + randomUUID() + '/' + before.parts.at(-1);
        entries[destination] = id;
        writeJson('locations.json', entries);
      } else throw fail('当前文件不支持此操作。', 409);
      const file = locate(destination, true).file;
      snapshot(id, before, { publish: '发布前', restore: '恢复位置前', archive: '归档前', trash: '移入回收站前' }[action]);
      const lineage = readJson('lineage.json', {});
      lineage[destination] = [...new Set([id, ...(lineage[id] || []), ...(lineage[destination] || [])])].filter(value => value !== destination);
      writeJson('lineage.json', lineage);
      writeAtomic(file, text, () => expected(id, revision), true);
      // If the source changes during the move, keep both copies available.
      expected(id, revision);
      fs.unlinkSync(before.file);
      return get(destination);
    });
  }
  function restoreVersion({ id, revision, version, confirm }) {
    return withLock(root, () => {
      const current = expected(id, revision);
      if (confirm !== version) throw fail('请确认要恢复的版本。', 428);
      const entry = versions(id, version);
      snapshot(id, current, '恢复历史前');
      writeAtomic(current.file, entry.text, () => expected(id, revision));
      return get(id);
    });
  }
  function setTemplates(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 20 ||
        Object.keys(value).some(key => !key.trim() || key.length > 40 || ['__proto__', 'constructor', 'prototype'].includes(key)) ||
        Object.values(value).some(text => typeof text !== 'string' || text.length > 100000)) throw fail('模板格式无效。');
    withLock(root, () => writeJson('templates.json', value));
    return value;
  }
  return { source, get, index, ids, read, save, create, createDraftSet, createLiteraturePages, importMarkdown, transfer, versions, restoreVersion, readJson, writeJson,
    templates: () => readJson('templates.json', templates), setTemplates };
}

module.exports = { contentStore };
