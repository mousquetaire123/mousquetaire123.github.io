'use strict';

function drawer($, id, title) {
  const dialog = $('<dialog class="ether-drawer"><form method="dialog"><button aria-label="关闭">×</button></form><h2></h2><nav></nav></dialog>')
    .attr({id, 'aria-labelledby': id + '-title'}).appendTo('body');
  dialog.find('h2').attr('id', id + '-title').text(title);
  return dialog.find('nav');
}

function readingLink($, label, href) {
  return $('<a class="reading-control"/>').attr('href', href).text(label);
}

function bookActions($, title, first, directory) {
  return $('<div class="book-actions"/>').append(
    readingLink($, '开始阅读', first).addClass('reading-primary')
      .attr('aria-label', '开始阅读《' + title + '》'),
    readingLink($, '查看目录', directory).addClass('reading-link')
      .attr('aria-label', '查看《' + title + '》的作品目录')
  );
}

function chapterList($, entries, current) {
  const list = $('<ol class="work-chapters"/>');
  for (const entry of entries) {
    const link = readingLink($, entry.title, entry.url);
    if (entry.url === current) link.attr('aria-current', 'page');
    $('<li/>').append(link).appendTo(list);
  }
  return list;
}

function chapterNavigation($, entries, index, directory) {
  const nav = $('<nav class="chapter-links" aria-label="作品章节"/>');
  for (const [label, entry, rel] of [
    ['上一章', entries[index - 1], 'prev'], ['目录', directory], ['下一章', entries[index + 1], 'next']
  ]) {
    if (!entry) {
      nav.append($('<span class="reading-control" aria-disabled="true"/>').text(label));
      continue;
    }
    const link = readingLink($, label, entry.url).attr('title', entry.title);
    if (rel) link.attr('rel', rel);
    nav.append(link);
  }
  return nav;
}

function workContents($, entries, current) {
  const contents = $('#sidebar .contents').empty();
  $('body').addClass('work-reading');
  $('<nav class="work-sidebar" aria-labelledby="work-sidebar-title"/>')
    .append('<h2 id="work-sidebar-title">作品目录</h2>', chapterList($, entries, current)).insertAfter(contents);
  drawer($, 'ether-work-toc', '作品目录').append(chapterList($, entries, current));
  return $('<button class="article-toc reading-control" type="button" aria-controls="ether-work-toc" aria-expanded="false">作品目录</button>');
}

module.exports = { drawer, readingLink, bookActions, chapterList, chapterNavigation, workContents };
