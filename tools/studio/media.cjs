'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { digest, exists, fail, safePath, stat, walk, withLock, writeAtomic } = require('./files.cjs');

const groups = ['Covers', 'Photography', 'Illustrations', 'Music', 'Documents', 'Mio'];
const types = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  svg: 'image/svg+xml', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', pdf: 'application/pdf'
};

function signature(bytes) {
  const ascii = (start, end) => bytes.toString('ascii', start, end);
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png';
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpg';
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return 'gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'wav';
  if (ascii(0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return 'mp3';
  if (ascii(0, 4) === 'OggS') return 'ogg';
  if (ascii(0, 5) === '%PDF-') return 'pdf';
  throw fail('素材文件类型不受支持。', 415);
}

function mediaStore(root, store) {
  const { source } = store;
  const prefix = source + '/images/studio/';
  const visualsFile = safePath(root, source + '/_data/visuals.json');
  function visualIndex() {
    if (!exists(visualsFile)) return [];
    return JSON.parse(fs.readFileSync(visualsFile, 'utf8')).items.filter(item => item.status === 'site-approved');
  }
  function entry(name) {
    const relative = name.startsWith('/') ? name.slice(1) : name;
    const item = visualIndex().find(asset => asset.file === relative);
    const extension = path.extname(relative).slice(1).toLowerCase();
    if (!Object.hasOwn(types, extension) || !/^(?:images|ether)\//.test(relative) && !item) throw fail('素材不存在。', 404);
    const file = safePath(root, source + '/' + relative);
    const info = stat(file);
    if (!info?.isFile()) throw fail('素材不存在。', 404);
    const segments = relative.split('/');
    const category = item?.character === 'Mio' ? 'Mio' : relative.startsWith('images/studio/') ? segments[2] : 'Documents';
    return { id: relative, name: segments.at(-1), file, category, type: types[extension], size: info.size,
      dimensions: item?.size, managed: relative.startsWith('images/studio/'),
      url: '/' + relative.split('/').map(encodeURIComponent).join('/') };
  }
  function list() {
    const alt = store.readJson('media.json', {});
    const items = ['images', 'ether'].flatMap(folder => walk(root, source + '/' + folder,
      name => Object.hasOwn(types, path.extname(name).slice(1).toLowerCase()), name => !/^[_.]/.test(name)))
      .map(name => name.slice(source.length + 1));
    items.push(...visualIndex().map(item => item.file));
    return [...new Set(items)].flatMap(id => {
      try {
        const { file, ...item } = entry(id);
        return [{ ...item, alt: Object.hasOwn(alt, id) ? alt[id] : '' }];
      } catch (error) {
        if (!error.status) throw error;
        return [];
      }
    }).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  }
  function references(id) {
    const item = entry(id);
    const patterns = [...new Set([id, item.url, item.name, encodeURIComponent(item.name)])];
    const matches = [];
    for (const kind of ['posts', 'drafts', 'pages', 'archive', 'trash']) {
      for (const key of store.ids(kind)) {
        const doc = store.read(key);
        if (patterns.some(value => doc.text.includes(value))) matches.push(key);
      }
    }
    for (const relative of walk(root, source + '/_data', name => /\.(?:json|ya?ml)$/i.test(name))) {
      const text = fs.readFileSync(safePath(root, relative), 'utf8');
      if (patterns.some(value => text.includes(value))) matches.push(relative);
    }
    return matches;
  }
  function filename(name) {
    const stem = name.replace(/\.[^.]+$/, '').normalize('NFC').trim();
    if (!stem || stem.length > 100 || /^[._]/.test(stem) || /[\x00-\x1f\\/:*?"<>|]/.test(stem) || /[. ]$/.test(stem)) {
      throw fail('请填写有效的素材文件名。');
    }
    return stem;
  }
  function upload({ category, name, bytes }) {
    return withLock(root, () => {
      if (!groups.includes(category) || category === 'Mio') throw fail('请选择可上传的分类。');
      const extension = signature(bytes);
      const fingerprint = digest(bytes);
      for (const item of list()) {
        if (item.size !== bytes.length) continue;
        if (digest(fs.readFileSync(entry(item.id).file)) === fingerprint) return { item, duplicate: true };
      }
      const file = safePath(root, prefix + category + '/' + filename(name) + '.' + extension, true);
      writeAtomic(file, bytes, undefined, true);
      const id = path.relative(path.join(root, source), file).split(path.sep).join('/');
      return { item: list().find(item => item.id === id), duplicate: false };
    });
  }
  function update({ id, alt, name, action, confirm, activeReferences = [], revision, expectedAlt }) {
    return withLock(root, () => {
      const item = entry(id);
      const records = store.readJson('media.json', {});
      if (revision && (item.size > 20 * 1024 * 1024 || digest(fs.readFileSync(item.file)) !== revision)) {
        throw fail('素材已在外部修改，请重新读取。', 409);
      }
      const previousAlt = records[id] ?? '';
      if (expectedAlt !== undefined && expectedAlt !== previousAlt) throw fail('素材 Alt 已变化，请重新读取。', 409);
      if (action === 'alt') {
        if (typeof alt !== 'string' || alt.length > 500 || /[\r\n]/.test(alt)) throw fail('Alt 文本最多 500 字。');
        if (alt !== previousAlt) store.writeJson('asset-history/' + Date.now() + '-' + randomUUID() + '.json',
          { id, alt: previousAlt });
        records[id] = alt;
        store.writeJson('media.json', records);
        return { id };
      }
      if (!item.managed) throw fail('此文件由 ÉTHER 前台资源流程管理。', 403);
      if (!['rename', 'trash'].includes(action) || confirm !== id) throw fail('请确认要操作的素材。', 428);
      const used = references(id);
      if (!Array.isArray(activeReferences) || activeReferences.some(text => typeof text !== 'string')) throw fail('引用信息无效。');
      if (activeReferences.some(text => text.includes(id) || text.includes(item.url) || text.includes(item.name))) {
        used.push('当前编辑区');
      }
      if (used.length) throw fail('素材仍被引用，请先更新相关内容：' + used.join('、'), 409);
      const nextId = action === 'rename' ? id.slice(0, id.lastIndexOf('/') + 1) + filename(name) + path.extname(id) : null;
      const target = safePath(root, nextId ? source + '/' + nextId : '.ether-studio/media-trash/' + Date.now() + '/' + item.name, true);
      const bytes = fs.readFileSync(item.file);
      if (revision && digest(bytes) !== revision) throw fail('素材已在外部修改，请重新读取。', 409);
      writeAtomic(target, bytes, undefined, true);
      if (digest(fs.readFileSync(item.file)) !== digest(bytes)) throw fail('素材在外部发生变化，已保留两个文件。', 409);
      fs.unlinkSync(item.file);
      if (nextId && Object.hasOwn(records, id)) records[nextId] = records[id];
      delete records[id];
      store.writeJson('media.json', records);
      return { id: nextId };
    });
  }
  return { entry, list, references, upload, update, groups, avatar: () => visualIndex().find(item => item.id === 'M01')?.file };
}

module.exports = { mediaStore, types };
