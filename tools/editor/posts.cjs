'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const markdown = /\.(?:md|markdown|mkd|mkdn|mdwn|mdown)$/i;
const folders = { drafts: '_drafts', posts: '_posts' };

function articleStore({ root, failure, frontMatter, yaml, build, log, lock }) {
  const source = path.join(root, 'source');
  function entriesPath(kind, parts = [], create = false) {
    if (create && !fs.existsSync(source)) fs.mkdirSync(source);
    if (!fs.lstatSync(source, { throwIfNoEntry: false })) return null;
    let directory = source;
    for (const part of [folders[kind], ...parts]) {
      if (fs.realpathSync(directory) !== directory) throw failure('文章目录不能使用链接。');
      directory = path.join(directory, part);
      if (create && !fs.existsSync(directory)) fs.mkdirSync(directory);
      const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
      if (!stat) return null;
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw failure('文章目录不能使用链接。');
    }
    return directory;
  }
  function location(id) {
    if (typeof id !== 'string') throw failure('文章路径无效。');
    const [kind, ...parts] = id.split('/');
    if (!Object.hasOwn(folders, kind) || !markdown.test(parts.at(-1) || '') || parts.some(part =>
      !part || part === '.' || part === '..' || /[\\:*?"<>|\x00-\x1f]|[. ]$/.test(part))) {
      throw failure('文章路径无效。');
    }
    return { kind, parts };
  }
  function load(id) {
    const { kind, parts } = location(id);
    const directory = entriesPath(kind, parts.slice(0, -1));
    const file = directory && path.join(directory, parts.at(-1));
    const stat = file && fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile()) throw failure('找不到这篇文章。请刷新文章列表。', 404);
    const raw = fs.readFileSync(file);
    const bom = raw.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]));
    const text = raw.toString('utf8').replace(/^\uFEFF/, '');
    const newline = text.includes('\r\n') ? '\r\n' : '\n';
    const split = frontMatter.split(text.replace(/\r\n/g, '\n'));
    let metadata;
    try {
      metadata = split.data === undefined ? {} : split.separator.startsWith(';')
        ? JSON.parse(`{${split.data}}`) : yaml.load(frontMatter.escape(split.data)) || {};
      if (typeof metadata !== 'object' || Array.isArray(metadata)) throw new Error('Invalid article metadata');
    } catch {
      throw failure(`文章 ${parts.join('/')} 的头部信息无法读取，请检查 YAML 或 JSON 格式。`);
    }
    const title = typeof metadata.title === 'string' ? metadata.title : path.basename(file, path.extname(file));
    const published = kind === 'posts' && metadata.published !== false;
    const article = { id, title, kind, published, markdown: split.content,
      revision: crypto.createHash('sha256').update(raw).digest('hex') };
    return { article, file, stat, metadata, split, newline, bom };
  }
  function list() {
    const articles = [];
    function scan(kind, directory, parts) {
      for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
        if (/^[_.]/.test(item.name)) continue;
        const nested = [...parts, item.name];
        if (item.isDirectory()) scan(kind, path.join(directory, item.name), nested);
        if (item.isFile() && markdown.test(item.name)) {
          const id = [kind, ...nested].join('/');
          try {
            const { article, stat } = load(id);
            articles.push({ id, title: article.title, kind, published: article.published, modified: stat.mtimeMs });
          } catch (error) {
            if (!error.status) throw error;
            articles.push({ id, title: item.name, kind, published: kind === 'posts', modified: 0 });
          }
        }
      }
    }
    for (const kind of Object.keys(folders)) {
      const directory = entriesPath(kind);
      if (directory) scan(kind, directory, []);
    }
    return articles.sort((a, b) => b.modified - a.modified);
  }
  function dateAt(date, timeZone) {
    return new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(date);
  }
  function newName(title) {
    const slug = title.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^-+|-+$/g, '');
    return `${Array.from(slug).slice(0, 55).join('') || 'article'}-${crypto.randomBytes(5).toString('hex')}.md`;
  }
  function contents(previous, title, content, added) {
    const { split, metadata, newline = '\n', bom } = previous || {};
    let text;
    if (split?.data !== undefined && title === previous.article.title && !Object.keys(added).length) {
      const header = split.prefixSeparator ? `${split.separator}\n` : '';
      text = `${header}${split.data}\n${split.separator}\n${content}`;
    } else {
      const data = { ...metadata, title, ...added };
      text = split?.separator?.startsWith(';')
        ? frontMatter.stringify({ ...data, _content: content }, { prefixSeparator: true, mode: 'json' })
        : `---\n${yaml.dump(data, { lineWidth: -1 })}---\n${content}`;
    }
    return (bom ? '\uFEFF' : '') + text.replace(/\n/g, newline);
  }
  async function save(payload, submit, site) {
    const { id, revision, title, markdown: content } = payload || {};
    if (typeof title !== 'string' || !title.trim() || /[\r\n]/.test(title) || typeof content !== 'string') {
      throw failure('请填写文章标题和 Markdown 正文。');
    }
    if (submit && !content.trim()) throw failure('提交前请填写文章正文。');
    const previous = id == null ? null : load(id);
    if (previous && revision !== previous.article.revision) throw failure('文章已在别处修改。请重新打开文章后再编辑。', 409);
    if (title.length > 200 && title !== previous?.article.title) throw failure('文章标题最多 200 字。');
    const kind = submit ? 'posts' : previous?.article.kind || 'drafts';
    const moved = previous && previous.article.kind !== kind;
    const parts = previous ? location(id).parts : [newName(title)];
    const directory = entriesPath(kind, parts.slice(0, -1), true);
    const file = path.join(directory, parts.at(-1));
    const nextId = [kind, ...parts].join('/');
    if ((!previous || moved) && fs.lstatSync(file, { throwIfNoEntry: false })) {
      throw failure('已有同名文章。请先在项目中为草稿文件换一个名字。', 409);
    }
    const added = {};
    if (kind === 'posts' && !previous?.metadata.date && (!previous || moved || (site.new_post_name || ':title.md') === ':title.md')) {
      added.date = dateAt(moved || !previous ? new Date() : previous.stat.birthtime, site.timezone);
    }
    if (submit && previous?.metadata.published === false) added.published = true;
    const next = contents(previous, title.trim(), content.replace(/\r\n/g, '\n'), added);
    const staged = path.join(lock, 'article-new');
    const backup = path.join(lock, 'article-original');
    let replaced = false;
    let written = false;
    try {
      fs.writeFileSync(staged, next, { flag: 'wx' });
      if (previous && !moved) {
        fs.renameSync(file, backup);
        replaced = true;
      }
      fs.renameSync(staged, file);
      written = true;
      if (kind === 'posts') await build();
      const result = load(nextId).article;
      if (moved) {
        if (load(id).article.revision !== revision) throw failure('构建期间草稿已改变，请重新打开草稿。', 409);
        fs.unlinkSync(previous.file);
      }
      if (replaced) fs.unlinkSync(backup);
      return result;
    } catch (error) {
      if (replaced) fs.renameSync(backup, file);
      else if (written) fs.unlinkSync(file);
      if (written && kind === 'posts') {
        log('\n文章未保存，正在恢复原预览…\n');
        try { await build(); } catch { log('\n预览恢复失败，请检查操作日志。\n'); }
      }
      throw error;
    } finally {
      if (fs.existsSync(staged)) fs.unlinkSync(staged);
    }
  }
  return { list, get: id => load(id).article, save };
}

module.exports = { articleStore };
