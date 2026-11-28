'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');

const digest = value => createHash('sha256').update(value).digest('hex');
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const exists = file => Boolean(stat(file));
const documentLimit = 4 * 1024 * 1024;

function safePath(root, name, createParents = false) {
  const parts = typeof name === 'string' ? name.split('/') : [];
  if (!parts.length || parts.some(part => !part || /^[.]{1,2}$/.test(part) ||
      /[\\/:*?"<>|\x00-\x1f]|[. ]$/.test(part) ||
      /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) {
    throw fail('路径包含无效的文件名。');
  }
  let next = root;
  for (const [i, part] of parts.entries()) {
    next = path.join(next, part);
    let info = stat(next);
    const parent = i < parts.length - 1;
    if (!info && parent && createParents) {
      fs.mkdirSync(next);
      info = stat(next);
    }
    if (!info) continue;
    if (info.isSymbolicLink() || (parent && !info.isDirectory()) ||
        (info.isFile() && info.nlink > 1) || fs.realpathSync.native(next) !== next) {
      throw fail('无法访问链接或重定向路径。', 403);
    }
  }
  return next;
}

function walk(root, folder, accept, descend = () => true) {
  const directory = safePath(root, folder);
  if (!exists(directory)) return [];
  const found = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const relative = folder + '/' + entry.name;
    if (entry.isDirectory() && descend(entry.name)) found.push(...walk(root, relative, accept, descend));
    if (entry.isFile() && accept(relative)) found.push(relative);
  }
  return found;
}

function writeAtomic(file, value, before = () => {}, exclusive = false) {
  const temporary = path.join(path.dirname(file), '.ether-tmp-' + randomUUID());
  const original = stat(file);
  try {
    const fd = fs.openSync(temporary, 'wx', original ? original.mode & 0o777 : 0o600);
    try {
      fs.writeFileSync(fd, value);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    before();
    if (exclusive) {
      try { fs.linkSync(temporary, file); }
      catch (error) {
        if (error.code === 'EEXIST') throw fail('目标文件已存在。', 409);
        throw error;
      }
      fs.unlinkSync(temporary);
    } else {
      fs.renameSync(temporary, file);
    }
    if (process.platform !== 'win32') {
      const directory = fs.openSync(path.dirname(file), 'r');
      try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
    }
  } finally {
    if (exists(temporary)) fs.unlinkSync(temporary);
  }
}

function decodeText(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw fail('文件需要使用 UTF-8 编码。', 422); }
}

function readText(file, limit = documentLimit) {
  const info = stat(file);
  if (!info?.isFile()) throw fail('文件已移动或不存在。', 404);
  if (info.size > limit) throw fail('文件超过 Studio 的编辑大小限制。', 413);
  const bytes = fs.readFileSync(file);
  return { text: decodeText(bytes), revision: digest(bytes), modified: info.mtimeMs, created: info.birthtimeMs };
}

function withLock(root, task) {
  const lock = safePath(root, '.deploy-lock');
  try { fs.mkdirSync(lock); }
  catch (error) {
    if (error.code === 'EEXIST') throw fail('旧编辑器、Studio 或部署正在写入，请稍后重试。', 409);
    throw error;
  }
  try { return task(); } finally { fs.rmdirSync(lock); }
}

module.exports = { decodeText, digest, documentLimit, exists, fail, readText, safePath, stat, walk, withLock, writeAtomic };
