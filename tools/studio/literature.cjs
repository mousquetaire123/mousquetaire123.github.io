'use strict';

const { randomUUID } = require('node:crypto');
const { decodeText, digest, documentLimit, exists, fail, readText, safePath, withLock, writeAtomic } = require('./files.cjs');
const { split } = require('./frontmatter.cjs');

const stages = ['formal', 'draft', 'discarded'];
const normalizeTitle = value => value.normalize('NFKC').trim().toLowerCase();

function literatureStore(root, docs, readImport) {
  const indexPath = docs.source + '/_data/ether.json';
  function readIndex() {
    const location = safePath(root, indexPath);
    if (!exists(location)) throw fail('ÉTHER 文学书架索引缺失。', 404);
    const raw = readText(location);
    const data = JSON.parse(raw.text);
    if (!Array.isArray(data.works)) throw fail('文学书架索引缺少 works 数组。', 422);
    return { ...raw, data, location };
  }
  const index = () => readIndex().data.works;
  const localWorks = () => docs.readJson('literature-works.json', []);
  const works = () => [...index(), ...localWorks()];
  function allChapters() {
    return ['posts', 'drafts', 'archive'].flatMap(kind => docs.ids(kind)).map(id => docs.get(id))
      .filter(doc => doc.data.ether_work)
      .map(doc => ({ id: doc.id, title: doc.title, number: doc.data.chapter, workId: doc.data.ether_work,
        location: doc.kind, revision: doc.revision,
        stage: doc.data.ether_stage || (doc.kind === 'posts' ? 'formal' : doc.kind === 'archive' ? 'discarded' : 'draft'),
        epigraph: doc.data.epigraph ?? '' }))
      .sort((a, b) => (Number(a.number) || 0) - (Number(b.number) || 0) || String(a.stage).localeCompare(String(b.stage)));
  }
  const chapters = id => allChapters().filter(chapter => chapter.workId === id);
  function work(id) {
    const item = works().find(value => value.id === id);
    if (!item) throw fail('作品不存在：' + id, 404);
    return item;
  }
  function conflict(list, chapter) {
    const previous = list.find(item => item.stage === chapter.stage && (item.number === chapter.number ||
      normalizeTitle(item.title) === normalizeTitle(chapter.title)));
    if (previous) throw fail('同阶段章号或章名冲突：' + chapter.title + ' / ' + previous.title, 409);
  }
  function entries(workId, batch) {
    const seen = chapters(workId);
    return batch.map(chapter => {
      conflict(seen, chapter);
      seen.push(chapter);
      const body = chapter.file !== undefined ? readImport(chapter.file, documentLimit, true) : Buffer.from(chapter.markdown, 'utf8');
      const original = decodeText(body);
      if (original.includes('\0')) throw fail('章节包含无效字符。', 422);
      if (digest(body) !== chapter.sha256) throw fail('章节原文 SHA-256 不符：' + chapter.title, 422);
      const header = { title: chapter.title, ether_work: workId, chapter: chapter.number, ether_stage: chapter.stage };
      if (chapter.epigraph !== undefined) header.epigraph = chapter.epigraph;
      const yaml = Object.entries(header).map(([key, value]) => key + ': ' + JSON.stringify(value)).join('\n');
      const bytes = Buffer.concat([Buffer.from('---\n' + yaml + '\n---\n'), body]);
      if (!Buffer.from(split(decodeText(bytes)).body, 'utf8').equals(body)) throw fail('章节正文无法无损写入。', 422);
      return { id: 'drafts/literature/' + workId + '/' + chapter.number + '-' + chapter.stage + '.md', bytes };
    });
  }
  const imported = (documents, batch) => documents.map((doc, i) =>
    ({ id: doc.id, revision: doc.revision, bodySha256: batch[i].sha256 }));
  function importNovel({ id, title, alternate, startChapter, chapters: batch }) {
    const documents = docs.createDraftSet(() => {
      const staged = localWorks();
      const names = [title, alternate].filter(Boolean).map(normalizeTitle);
      if (works().some(item => item.id === id || [item.title, item.alternate].filter(Boolean)
        .some(value => names.includes(normalizeTitle(value))))) throw fail('作品编号或名称已存在：' + title, 409);
      return { entries: entries(id, batch), commit: () => {
        docs.writeJson('mcp/work-history/' + Date.now() + '-' + randomUUID() + '.json', staged);
        docs.writeJson('literature-works.json', [...staged,
          { id, title, ...(alternate ? { alternate } : {}), startChapter, staged: true }]);
      } };
    });
    return { workId: id, title, files: ['.ether-studio/literature-works.json', ...documents.map(doc => doc.id)],
      chapters: imported(documents, batch) };
  }
  function importChapters({ workId, chapters: batch }) {
    const results = docs.createDraftSet(() => {
      work(workId);
      return { entries: entries(workId, batch) };
    });
    return { workId, files: results.map(doc => doc.id), chapters: imported(results, batch) };
  }
  function readChapter({ workId, number, stage }) {
    work(workId);
    const selected = chapters(workId).filter(item => item.number === number && (!stage || item.stage === stage));
    if (!selected.length) throw fail('未找到章节。', 404);
    if (selected.length !== 1) throw fail('存在多个稿件版本，请指定阶段。', 409);
    const raw = docs.read(selected[0].id);
    const markdown = split(raw.text).body;
    return { ...selected[0], revision: raw.revision, markdown, bodySha256: digest(markdown) };
  }
  function updateChapter({ id, revision, title, number, stage, epigraph }) {
    const doc = docs.get(id);
    const workId = doc.data.ether_work;
    work(workId);
    const fields = Object.fromEntries(Object.entries({ title, chapter: number, ether_stage: stage, epigraph })
      .filter(([, value]) => value !== undefined));
    return docs.save({ id, revision, fields }, false, data => {
      if (id.startsWith('posts/') && data.ether_stage === 'discarded') throw fail('请先归档已公开章节再标记废弃。', 409);
      conflict(chapters(workId).filter(item => item.id !== id), {
        title: data.title ?? doc.title, number: data.chapter, stage: data.ether_stage || (doc.kind === 'posts' ? 'formal' : 'draft')
      });
    });
  }
  function order({ workId, stage = 'formal' }) {
    const item = work(workId);
    const sequence = chapters(workId).filter(chapter => chapter.stage === stage);
    const duplicates = [];
    const gaps = [];
    const invalid = [];
    let next = item.startChapter ?? (sequence.some(chapter => chapter.number === 0) ? 0 : 1);
    for (const chapter of sequence) {
      if (!Number.isInteger(chapter.number) || chapter.number < 0) { invalid.push(chapter.id); continue; }
      if (chapter.number < next) { duplicates.push(chapter.number); continue; }
      if (chapter.number > next) gaps.push({ from: next, to: chapter.number - 1 });
      next = chapter.number + 1;
    }
    return { workId, stage, valid: sequence.length > 0 && !duplicates.length && !gaps.length && !invalid.length,
      duplicates, gaps, invalid, chapters: sequence };
  }
  function stageReadingPages({ works: selections }) {
    const created = docs.createLiteraturePages(() => {
      const entries = [];
      const selected = new Set();
      for (const selection of selections) {
        const { workId, revisions } = selection;
        if (selected.has(workId)) throw fail('作品重复：' + workId, 409);
        selected.add(workId);
        const item = work(workId);
        const sequence = order({ workId });
        if (!index().some(value => value.id === workId) || !sequence.valid ||
            sequence.chapters.length !== revisions.length) throw fail('请先核对书架作品及完整章序：' + workId, 409);
        function page(slug, title, role, number, body) {
          const fields = { title, layout: 'page', comments: false, ether_work: workId, ether_reading: role };
          if (number !== undefined) fields.chapter = number;
          const header = Object.entries(fields).map(([key, value]) => key + ': ' + JSON.stringify(value)).join('\n');
          const bytes = Buffer.concat([Buffer.from('---\n' + header + '\n---\n'), Buffer.from(body)]);
          const id = 'pages/literature/' + workId + (slug ? '/' + slug : '') + '/index.md';
          entries.push({ id, bytes });
        }
        page('', item.title, 'contents', undefined, '');
        for (const [i, chapter] of sequence.chapters.entries()) {
          const raw = docs.read(chapter.id);
          if (chapter.location !== 'drafts' || revisions[i].id !== chapter.id || revisions[i].revision !== raw.revision) {
            throw fail('章节修订有变化：' + chapter.title, 409);
          }
          if (workId === 'fletri' && i === 0) {
            if (!chapter.epigraph) throw fail('缺少卷首题记。', 422);
            page('opening', '卷首题记', 'opening', chapter.number - 1, chapter.epigraph + '\n');
          }
          page(String(chapter.number).padStart(2, '0'), chapter.title, 'chapter', chapter.number, split(raw.text).body);
          if (workId === 'fletri' && i === sequence.chapters.length - 1) {
            if (!chapter.epigraph) throw fail('缺少卷末题记。', 422);
            page('closing', '卷末题记', 'closing', chapter.number + 1, chapter.epigraph + '\n');
          }
        }
      }
      return { entries };
    });
    return { files: created.map(doc => doc.id), count: created.length };
  }
  function list(publicWorks = index()) {
    const list = allChapters();
    return [...publicWorks, ...localWorks()].map(item => ({
      ...item, chapters: list.filter(chapter => chapter.workId === item.id)
    }));
  }
  function setCovers({ revision, covers }, validateAsset) {
    return withLock(root, () => {
      const current = readIndex();
      if (current.revision !== revision) throw fail('书架已修改，请重新读取。', 409);
      const selected = new Set();
      let changed = false;
      for (const cover of covers) {
        const item = current.data.works.find(entry => entry.id === cover.workId);
        if (!item) throw fail('书架作品不存在：' + cover.workId, 404);
        if (selected.has(item.id)) throw fail('作品重复：' + item.title, 409);
        selected.add(item.id);
        validateAsset(cover);
        changed ||= item.coverAsset !== cover.assetId;
        item.coverAsset = cover.assetId;
      }
      const files = [];
      if (changed) {
        const eol = current.text.includes('\r\n') ? '\r\n' : '\n';
        const next = JSON.stringify(current.data, null, 2).replace(/\n/g, eol) + eol;
        docs.writeJson('mcp/work-history/' + Date.now() + '-' + randomUUID() + '.json',
          { id: indexPath, revision, text: current.text });
        writeAtomic(current.location, next, () => {
          if (readText(current.location).revision !== revision) throw fail('书架已修改，请重新读取。', 409);
          covers.forEach(validateAsset);
        });
        files.push(indexPath);
      }
      return { id: indexPath, revision: readText(current.location).revision, covers, files };
    });
  }
  return { importNovel, importChapters, readChapter, updateChapter, order, stageReadingPages, list, setCovers,
    shelf() {
      const { data, revision } = readIndex();
      return { revision, items: list(data.works) };
    },
    generateIndex({ workId, stage }) {
      const item = work(workId);
      const sequence = order({ workId, stage });
      const markdown = ['# ' + item.title, '', ...sequence.chapters.map(chapter =>
        chapter.number + '. ' + chapter.title + ' (' + chapter.id + ')')].join('\n');
      return { ...sequence, markdown };
    } };
}

module.exports = { literatureStore, stages };
