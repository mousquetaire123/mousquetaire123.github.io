'use strict';

const { createHash } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createRequire } = require('node:module');
const { load } = createRequire(require.resolve('hexo-kira-toc/package.json'))('cheerio');
const serveStatic = createRequire(require.resolve('hexo-server/package.json'))('serve-static');
const YAML = require('yaml');
const { renderer } = require('./studio/preview.cjs');
const { contentStore } = require('./studio/content.cjs');
const { split } = require('./studio/frontmatter.cjs');
const { literatureStore } = require('./studio/literature.cjs');
const { works } = require('../source/_data/ether.json');

const root = path.resolve(__dirname, '..');
const handoff = path.join(root, '.ether-literature/handoff');
const origin = 'http://localhost:4000';
const readingPath = '/__reading/';

function readHandoff() {
  const checksums = new Map(fs.readFileSync(path.join(handoff, 'SHA256SUMS.txt'), 'utf8')
    .trim().split(/\r?\n/).map(line => {
      const [hash, name] = line.split('  ', 2);
      return [name, hash];
    }));
  function read(file) {
    const buffer = fs.readFileSync(path.join(handoff, file));
    if (createHash('sha256').update(buffer).digest('hex') !== checksums.get(file)) {
      throw new Error('交接包文件校验失败：' + file);
    }
    return buffer.toString('utf8');
  }
  function numberedFiles(folder, start, count) {
    const dir = 'works/' + folder;
    const names = fs.readdirSync(path.join(handoff, dir));
    return Array.from({length: count}, (_, index) => {
      const slug = String(start + index).padStart(2, '0');
      const matches = names.filter(name => name.startsWith(slug + ' ') && name.endsWith('.md'));
      if (matches.length !== 1) throw new Error(dir + ' 缺少唯一的第 ' + slug + ' 号文件');
      const name = matches[0];
      return { slug, name: name.slice(3, -3), markdown: read(dir + '/' + name) };
    });
  }
  const notes = read('references/枯萎_卷首卷末题记与编排.md').split(/^## /m);
  function epigraph(slug, title) {
    const section = notes.find(text => text.startsWith(title + '（'));
    if (!section) throw new Error('卷首卷末题记校验失败：' + title);
    return { slug, title, epigraph: section.slice(section.indexOf('\n') + 1).trim() };
  }
  const fletri = numberedFiles('fletri', 0, 35).map(({ slug, markdown }) => {
    const heading = /^## (第[^\r\n]+)\r?$/m.exec(markdown);
    if (!heading) throw new Error('《枯萎》缺少章标题：' + slug);
    return { slug, title: heading[1], markdown: markdown.slice(heading.index), heading: true };
  });
  const sins = read('works/seven-deadly-sins/七原罪_正式定稿.md');
  const headings = [...sins.matchAll(/^## (第[^\r\n]+)\r?$/gm)];
  if (headings.length !== 8) throw new Error('《七原罪》章数应为八章');
  const permit = numberedFiles('emotion-permit', 1, 5).map(({ slug, name, markdown }, index) => ({
    slug, title: '第' + '一二三四五'[index] + '章　' + name, markdown,
    heading: /^# 第[^\r\n]+/m.test(markdown)
  }));
  return {
    fletri: [epigraph('opening', '卷首题记'), ...fletri, epigraph('closing', '卷末题记')],
    sins: headings.map((heading, index) => ({
      slug: '0' + (index + 1), title: heading[1], heading: true,
      markdown: sins.slice(heading.index, headings[index + 1]?.index)
    })),
    permit
  };
}

function readWorks(config) {
  const docs = contentStore(root, config);
  const staged = literatureStore(root, docs).list();
  const expected = { fletri: [0, 35], sins: [1, 8], permit: [1, 5] };
  let handoffWorks;
  return Object.fromEntries(works.map(work => {
    const rows = staged.find(item => item.id === work.id)?.chapters.filter(chapter =>
      chapter.location === 'drafts' && chapter.stage === 'formal' && chapter.id.startsWith('drafts/literature/')) ?? [];
    if (!rows.length) {
      handoffWorks ??= readHandoff();
      return [work.id, handoffWorks[work.id]];
    }
    const [start, count] = expected[work.id];
    if (rows.length !== count || rows.some((row, index) => row.number !== start + index)) {
      throw new Error('Studio 本地稿件的章序与交接包不符：' + work.title);
    }
    const sequence = rows.map(({ id, number, title }) => {
      const original = split(docs.read(id).text).body;
      const heading = /^#{1,2} 第[^\r\n]+/m.exec(original);
      return { slug: String(number).padStart(2, '0'), title, heading: Boolean(heading),
        markdown: work.id !== 'permit' && heading ? original.slice(heading.index) : original };
    });
    if (work.id === 'fletri') {
      if (!rows[0].epigraph || !rows.at(-1).epigraph) throw new Error('Studio 本地稿件缺少《枯萎》的卷首或卷末题记。');
      sequence.unshift({ slug: 'opening', title: '卷首题记', epigraph: rows[0].epigraph });
      sequence.push({ slug: 'closing', title: '卷末题记', epigraph: rows.at(-1).epigraph });
    }
    return [work.id, sequence];
  }));
}

async function start() {
  const config = YAML.parse(fs.readFileSync(path.join(root, '_config.yml'), 'utf8'));
  const publicDir = path.resolve(root, config.public_dir);
  const shelf = fs.readFileSync(path.join(publicDir, 'literature/index.html'), 'utf8');
  const chapters = readWorks(config);
  const render = await renderer(root, {}, config.author);
  const pages = new Map();
  const workPath = work => readingPath + work.id + '/';
  const chapterPath = (work, chapter) => workPath(work) + chapter.slug + '/';

  const $shelf = load(shelf);
  for (const work of works) {
    const card = $shelf('.book[data-work="' + work.id + '"] > div').last();
    if (!card.length) throw new Error('文学书架缺少书位：' + work.id);
    const sequence = chapters[work.id];
    const epigraphs = sequence.filter(chapter => chapter.epigraph).length;
    card.find('.reading-link').remove();
    card.find('.book-status').text((sequence.length - epigraphs) + ' 章' +
      (epigraphs ? '及 ' + epigraphs + ' 篇题记' : ''));
    $shelf('<a class="local-reading-link">查看目录</a>')
      .attr({href: workPath(work), 'aria-label': '查看《' + work.title + '》的本地预览目录'}).appendTo(card);
  }
  $shelf('.ether-library').before('<p class="local-reading-label">本地阅读预览</p>');
  pages.set('/literature/', $shelf.html());

  function readingPage(work, chapter) {
    const $ = load(shelf);
    $('body').addClass('literary local-reading');
    $('#brand h1').text(work.title);
    $('title').text([chapter?.title, work.title, config.title].filter(Boolean).join(' · '));
    $('link[rel=canonical],[itemprop=mainEntityOfPage],meta[property^="og:"],meta[name^="twitter:"],meta[name=description]').remove();
    $('.ether-illustration').remove();
    const body = $('.post .body').empty()
      .append($('<p class="local-reading-label"/>').text('本地阅读预览 · ' + config.author));
    $('<meta name="robots" content="noindex, nofollow"/>').appendTo('head');
    $('<p/>').append($('<a href="/literature/">返回文学书架</a>')).prependTo(body);
    return { $, body };
  }
  for (const work of works) {
    const sequence = chapters[work.id];
    const { $, body } = readingPage(work);
    $('<h2>作品目录</h2>').appendTo(body);
    const list = $('<ol class="work-chapters"/>').appendTo(body);
    sequence.forEach(chapter => $('<li/>').append($('<a/>').attr('href', chapterPath(work, chapter)).text(chapter.title)).appendTo(list));
    pages.set(workPath(work), $.html());
    for (const [index, chapter] of sequence.entries()) {
      const { $, body } = readingPage(work, chapter);
      if (!chapter.heading) $('<h2/>').text(chapter.title).appendTo(body);
      if (chapter.epigraph) {
        $('<p class="local-epigraph"/>').text(chapter.epigraph).appendTo(body);
      } else {
        const rendered = await render(chapter.markdown);
        const fragment = load(rendered.html, {}, false);
        body.append(fragment('.body').html());
      }
      const nav = $('<nav class="chapter-links" aria-label="作品章节"/>').appendTo(body);
      for (const [text, target, rel] of [
        ['上一章', sequence[index - 1], 'prev'],
        ['目录', { url: workPath(work), title: work.title }],
        ['下一章', sequence[index + 1], 'next']
      ]) {
        const item = target
          ? $('<a/>').attr({href: target.url || chapterPath(work, target), title: target.title})
          : $('<span aria-disabled="true"/>');
        if (target && rel) item.attr('rel', rel);
        nav.append(item.text(text));
      }
      pages.set(chapterPath(work, chapter), $.html());
    }
  }

  const staticFiles = serveStatic(publicDir, { dotfiles: 'deny' });
  const server = http.createServer((req, res) => {
    if (req.headers.host !== new URL(origin).host || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(403).end();
      return;
    }
    if (!req.url.startsWith('/') || req.url.startsWith('//')) {
      res.writeHead(400).end();
      return;
    }
    const pathname = new URL(req.url, origin).pathname.replace(/\/index\.html$/, '/');
    const page = pages.get(pathname.endsWith('/') ? pathname : pathname + '/');
    if (page) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
        'Referrer-Policy': 'no-referrer'
      }).end(page);
      return;
    }
    staticFiles(req, res, () => res.writeHead(404).end('Not found'));
  });
  server.on('error', error => { console.error(error.message); process.exitCode = 1; });
  server.listen(4000, '127.0.0.1', () => console.log('文学本地预览 · ' + origin + '/literature/'));
}

start().catch(error => {
  console.error('无法启动文学本地预览。请先运行 npm run deploy:preview，并解压交接包到 .ether-literature/handoff。');
  console.error(error.message);
  process.exitCode = 1;
});
