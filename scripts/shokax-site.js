'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { load } = require('node:module').createRequire(require.resolve('hexo-kira-toc/package.json'))('cheerio');
const { escapeHTML, stripHTML } = require('hexo-util');
const createEtherTheme = require('../tools/ether-theme.cjs');

hexo.extend.tag.register('ether_author', () => escapeHTML(hexo.config.author || ''));

if (hexo.config.theme === 'shokax') {
  // Add a site credit to the installed generators' feeds, leaving their entries intact.
  const feedAuthor = {
    rss: (xml, author) => xml.replace('<channel>', () =>
      '<channel xmlns:dc="http://purl.org/dc/elements/1.1/">\n        <dc:creator>' + escapeHTML(author) + '</dc:creator>'),
    atom: (xml, author) => xml.replace(/(<feed[^>]*>)/, tag =>
      tag + '\n    <author><name>' + escapeHTML(author) + '</name></author>'),
    jsonFeed(data, author) {
      const feed = JSON.parse(data);
      feed.author ??= {name: author};
      return JSON.stringify(feed, null, 4);
    }
  };
  for (const [name, addAuthor] of Object.entries(feedAuthor)) {
    const generate = hexo.extend.generator.get(name);
    if (!generate) continue;
    hexo.extend.generator.register(name, async locals => {
      const feeds = await generate.call(hexo, locals);
      return hexo.config.author
        ? feeds.map(feed => ({...feed, data: addAuthor(feed.data, hexo.config.author)}))
        : feeds;
    });
  }

  const url = file => hexo.config.root + file.replace(/^\/+/, '');
  const library = () => hexo.locals.get('data').ether;
  const visuals = () => hexo.locals.get('data').visuals;
  const clockPost = () => hexo.locals.get('posts').findOne({slug: 'My-New-Post'});
  function published(id) {
    const item = visuals().items.find(entry => entry.id === id);
    if (!item || item.status !== 'site-approved' || !item.file) return null;
    if (!item.file.startsWith('assets/ether/') || item.file.split('/').includes('..') || item.file.includes('\\')) return null;
    if (item.group === 'lena' && !(item.author && item.sourceUrl && item.terms && item.permissionRecord)) return null;
    return fs.existsSync(path.join(hexo.source_dir, item.file)) ? url(item.file) : null;
  }
  hexo.extend.generator.register('ether-public-art', () => visuals().items
    .filter(item => published(item.id))
    .map(item => ({path: item.file, data: () => fs.createReadStream(path.join(hexo.source_dir, item.file))})));
  function heroPool(mode, fallback, phone, home) {
    const groups = [];
    if (home) for (const [group, weight] of Object.entries(visuals().weights)) {
      const items = visuals().items.filter(i => i.group === group && i.scene === 'hero' && i.mode === mode &&
        Number.isFinite(i.weight ?? 1) && (i.weight ?? 1) > 0 && published(i.id));
      if (Number.isFinite(weight) && weight > 0 && items.length) groups.push({weight, items: items.map(i => ({
        weight: i.weight ?? 1, desktop: published(i.id), mobile: published(i.mobile) || published(i.id)
      }))});
    }
    return groups.length ? groups : [{weight: 1, items: [{weight: 1, desktop: fallback, mobile: phone || fallback}]}];
  }
  function routeHero(mode, currentPath, home) {
    const { defaults, routes = {} } = library().headers || {};
    const route = '/' + currentPath.slice(hexo.config.root.length);
    const matching = Object.keys(routes).filter(key =>
      key === route || (key !== '/' && key.endsWith('/') && route.startsWith(key))
    ).sort((a, b) => b.length - a.length);
    const choices = matching.map(key => routes[key]?.[mode]);
    if (!home) choices.push(defaults?.[mode]);
    for (const id of choices) {
      const desktop = published(id);
      if (!desktop) continue;
      const entry = visuals().items.find(item => item.id === id);
      return {weight: 1, items: [{weight: 1, desktop, mobile: published(entry.mobile) || desktop}]};
    }
    return null;
  }
  // Embedded in the head so preload, initial paint and later theme changes share one draw.
  function selectHero(pools) {
    function draw(entries) {
      let roll = Math.random() * entries.reduce((sum, entry) => sum + entry.weight, 0);
      return entries.find(entry => (roll -= entry.weight) < 0) || entries[entries.length - 1];
    }
    const day = draw(draw(pools.day).items), night = draw(draw(pools.night).items);
    const dark = window.etherTheme.apply();
    if (pools.intro === 'home') {
      const reloaded = performance.getEntriesByType('navigation')[0]?.type === 'reload';
      let firstVisit = false;
      try {
        const key = 'ether-awakening-v1';
        if (!sessionStorage.getItem(key)) {
          sessionStorage.setItem(key, 'seen');
          firstVisit = true;
        }
      } catch {}
      if (reloaded || firstVisit) {
        document.documentElement.dataset.etherIntro = 'full';
        addEventListener('pageshow', event => {
          if (event.persisted) delete document.documentElement.dataset.etherIntro;
        });
      }
    } else if (pools.intro === 'short') {
      document.documentElement.dataset.etherIntro = 'short';
    }
    window.etherHero = (isDark = dark) => {
      if (matchMedia('(max-width:640px)').matches) {
        return (isDark ? pools.phoneNight || night.mobile : pools.phoneDay || day.mobile);
      }
      return (isDark ? night : day).desktop;
    };
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'image';
    link.href = window.etherHero();
    document.head.append(link);
  }
  function art(file, fallback) {
    const selected = fs.existsSync(path.join(hexo.source_dir, 'ether', file)) ? file : fallback;
    return selected ? url('ether/' + selected) : null;
  }
  function asset(key) {
    const { file, fallback } = library().assets[key];
    return art(file, fallback);
  }
  hexo.extend.filter.register('before_generate', () => {
    const local = ['s', 'server'].includes(hexo.env.cmd) || process.env.MYBLOG_LOCAL_PREVIEW === '1';
    if (local) hexo.theme.config.experiments.antiFakeWebsite = false;
    hexo.theme.config.homeConfig.fixedCover = asset('day');
    hexo.theme.config.image_list = [asset('cover')];
  }, 50);

  hexo.extend.generator.register('ether-search', locals => ({
    path: 'ether/articles.json',
    data: JSON.stringify(locals.posts.sort('date', -1).toArray().map(post => ({
      title: post.title, url: url(post.path), text: stripHTML(post.content)
    })))
  }));

  hexo.extend.filter.register('after_post_render', post => {
    if (!post.ether_title_anchor) return;
    const $ = load(post.content, {}, false);
    const heading = $('h1,h2,h3,h4,h5,h6').first();
    const lead = heading.next('p');
    if (heading.attr('id') !== post.ether_title_anchor || !lead.length) return;
    lead.attr('id', post.ether_title_anchor);
    heading.remove();
    post.content = $.html();
    post.excerpt = escapeHTML(lead.text());
    post.more = post.content;
  });

  function renderArchive($) {
    const archive = $('.collapse.wrap');
    archive.children('.section').remove();
    const months = new Map();
    for (const post of hexo.locals.get('posts').sort('date', -1).toArray()) {
      const year = post.date.format('YYYY');
      const month = post.date.format('MM');
      const key = year + '/' + month;
      if (!months.has(key)) {
        const group = $('<section/>').appendTo(archive);
        const heading = $('<h3 class="item section"/>').appendTo(group);
        heading.append(
          $('<a/>').attr('href', url('archives/' + year + '/')).text(year + ' 年'),
          $('<small aria-hidden="true">/</small>'),
          $('<a/>').attr('href', url('archives/' + key + '/')).text(month + ' 月')
        );
        months.set(key, group);
      }
      const entry = $('<article class="item normal"/>').appendTo(months.get(key));
      $('<div class="meta"/>').append($('<time/>').attr('datetime', post.date.format('YYYY-MM-DD'))
        .text(post.date.format('MM-DD'))).appendTo(entry);
      $('<div class="title"/>').append($('<a/>').attr('href', url(post.path)).text(post.title)).appendTo(entry);
    }
  }

  function drawer($, id, title) {
    const dialog = $('<dialog class="ether-drawer"><form method="dialog"><button aria-label="关闭">×</button></form><h2></h2><nav></nav></dialog>')
      .attr({id, 'aria-labelledby': id + '-title'}).appendTo('body');
    dialog.find('h2').attr('id', id + '-title').text(title);
    return dialog.find('nav');
  }

  function renderLibrary($, currentPath) {
    const shelf = currentPath === url('literature/')
      ? $('<div class="ether-library" aria-label="文学作品集"/>').appendTo('.post .body')
      : $();
    const posts = hexo.locals.get('posts').toArray();
    const readingPages = hexo.locals.get('pages').toArray().filter(page => page.ether_reading);
    const readingUrl = page => url(page.path.replace(/index\.html$/, ''));
    const readingPath = currentPath.replace(/index\.html$/, '');
    const publicEntry = clockPost();
    if (shelf.length && publicEntry) {
      $('<p class="library-public"/>').append('已公开文章 · ',
        $('<a/>').attr('href', url(publicEntry.path)).text(publicEntry.title)).insertBefore(shelf);
    }
    for (const work of library().works) {
      const pages = readingPages.filter(page => page.ether_work === work.id);
      const directory = pages.find(page => page.ether_reading === 'contents');
      const reading = pages.filter(page => Number.isInteger(page.chapter)).sort((a, b) => a.chapter - b.chapter);
      const chapters = posts.filter(p => p.ether_work === work.id)
        .sort((a, b) => (a.chapter || 0) - (b.chapter || 0) || a.date - b.date);
      if (shelf.length) {
        const card = $('<section class="book"/>').attr('data-work', work.id).appendTo(shelf);
        const cover = art(work.cover, work.fallback);
        if (cover) $('<img loading="lazy" alt=""/>').attr('src', cover).appendTo(card);
        else $('<div class="bookplate" aria-hidden="true">✧</div>').appendTo(card);
        const info = $('<div/>').appendTo(card);
        $('<h2/>').text(work.title).appendTo(info);
        if (work.alternate) $('<em/>').text(work.alternate).appendTo(info);
        if (work.description) $('<p/>').text(work.description).appendTo(info);
        let status = work.status || (chapters.length ? chapters.length + ' 个公开章节' : '暂无公开章节');
        if (directory && reading.length) {
          const count = reading.filter(page => page.ether_reading === 'chapter').length;
          const epigraphs = reading.length - count;
          status = count + ' 章' + (epigraphs ? '及 ' + epigraphs + ' 篇题记' : '');
        }
        $('<small class="book-status"/>').text(status).appendTo(info);
        if (directory && reading.length) {
          $('<a class="reading-link">查看目录</a>').attr({
            href: readingUrl(directory), 'aria-label': '查看《' + work.title + '》的作品目录'
          }).appendTo(info);
        } else if (chapters.length) {
          $('<a>开始阅读</a>').attr('href', url(chapters[0].path)).appendTo(info);
          const list = $('<ol/>').appendTo(info);
          chapters.forEach(p => $('<li/>').append($('<a/>').attr('href', url(p.path)).text(p.title)).appendTo(list));
        }
      }
      const index = reading.findIndex(page => readingUrl(page) === readingPath);
      const isDirectory = directory && readingUrl(directory) === readingPath;
      if (isDirectory || (directory && index >= 0)) {
        $('body').addClass('literary');
        const body = $('.post .body');
        const heading = body.children('h1,h2').first();
        const headingText = heading.clone().find('.anchor').remove().end().text().trim();
        if (headingText === work.title || headingText === '《' + work.title + '》') heading.remove();
        const byline = $('<p class="reading-byline"/>').text(hexo.config.author).prependTo(body);
        $('<a class="reading-link">返回文学书架</a>').attr('href', url('literature/'))
          .appendTo($('<p/>').insertBefore(byline));
        if (isDirectory) {
          $('<h2>作品目录</h2>').appendTo(body);
          const list = $('<ol class="work-chapters"/>').appendTo(body);
          reading.forEach(page => $('<li/>').append($('<a/>').attr('href', readingUrl(page)).text(page.title)).appendTo(list));
        } else {
          const page = reading[index];
          $('#brand h1').text(work.title);
          const title = body.children('h1,h2').first().clone().find('.anchor').remove().end().text().trim();
          if (title !== page.title) $('<h2/>').text(page.title).insertAfter(byline);
          const nav = $('<nav class="chapter-links" aria-label="作品章节"/>').appendTo(body);
          for (const [label, target, rel] of [
            ['上一章', reading[index - 1], 'prev'], ['目录', directory], ['下一章', reading[index + 1], 'next']
          ]) {
            const link = target
              ? $('<a/>').attr({href: readingUrl(target), title: target.title})
              : $('<span aria-disabled="true"/>');
            if (target && rel) link.attr('rel', rel);
            nav.append(link.text(label));
          }
        }
      }
      const i = chapters.findIndex(p => url(p.path) === currentPath);
      if (i >= 0) {
        $('body').addClass('literary');
        const nav = $('<nav class="chapter-links" aria-label="作品章节"/>').insertAfter('.post .body');
        for (const [label, p] of [['上一章', chapters[i-1]], ['下一章', chapters[i+1]]]) {
          if (p) nav.append($('<a/>').attr('href', url(p.path)).text(label + ' · ' + p.title));
        }
      }
    }
  }

  hexo.extend.filter.register('after_render:html', html => {
    if (!html.includes('id="rightNav"')) return html;
    const $ = load(html);
    const canonical = new URL($('link[rel=canonical]').attr('href') || hexo.config.url).pathname;
    const currentPath = canonical === url('404') ? url('404.html') : canonical;
    const home = $('.index.wrap').length > 0;
    const about = currentPath === url('about/');
    $('body').toggleClass('ether-home', home);
    $('body').toggleClass('ether-about', about);
    $('meta[name=description]').slice(1).remove();
    $('head').append($('<meta name="author"/>').attr('content', hexo.config.author));
    if (currentPath === url('')) {
      const website = {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: hexo.config.title,
        url: hexo.config.url,
        author: {'@type': 'Person', name: hexo.config.author}
      };
      $('head').append($('<script type="application/ld+json"/>').text(JSON.stringify(website).replace(/</g, '\\u003c')));
    }
    $('meta[name=viewport]').attr('content', 'width=device-width, initial-scale=1, viewport-fit=cover');
    $('link[rel=icon]').after($('<link rel="icon" type="image/svg+xml"/>').attr('href', url('ether/brand/favicon.svg')));
    $('head').append($('<link rel="stylesheet"/>').attr('href', url('ether/theme.css')));
    $('head').append($('<link rel="stylesheet"/>').attr('href', url('ether/icons.css')));
    $('body').append($('<script defer></script>').attr('src', url('ether/site.js')));
    const image = $('#imgs img');
    const day = asset('day'), nuit = asset('night'), mobile = asset('mobile');
    if (image.length) {
      const dayHeader = routeHero('day', currentPath, home);
      const nightHeader = routeHero('night', currentPath, home);
      const data = JSON.stringify({
        day: dayHeader ? [dayHeader] : heroPool('day', day, mobile, home),
        night: nightHeader ? [nightHeader] : heroPool('night', nuit, null, home),
        phoneDay: currentPath === url('') ? published('M09') : null,
        phoneNight: currentPath === url('') ? published('M10') : null,
        intro: currentPath === url('') ? 'home' :
          [url('literature/'), url('archives/'), url('about/')].includes(currentPath) ? 'short' : null
      }).replace(/</g, '\\u003c');
      if (dayHeader || nightHeader) $('#imgs').addClass('ether-route-cover');
      $('link[rel=preload][as=image]').remove();
      $('head').prepend($('<script/>').text(`(${selectHero.toString()})(${data})`));
      image.before($('<noscript/>').html($('<img alt="">').attr('src', dayHeader?.items[0].desktop || day)));
      image.removeAttr('src').attr('alt', '');
      image.after($('<script/>').text('document.currentScript.previousElementSibling.src = window.etherHero()'));
    }
    $('head').prepend($('<script/>').text(`window.etherTheme = (${createEtherTheme.toString()})(); window.etherTheme.apply();`));
    const avatar = published('M01') || asset('avatar');
    $('.author img').attr({src: avatar, alt: '美緒', loading: 'lazy'});
    $('[itemprop=author] meta[itemprop=image]').attr('content', avatar);
    for (const [route, id, alt] of [
      ['literature/', 'M05', '美緒坐在图书馆窗前阅读'],
      ['404.html', 'M11', '美緒在走廊里查看地图']
    ]) {
      if (currentPath === url(route) && published(id)) {
        const [width, height] = visuals().items.find(item => item.id === id).size;
        $('<img class="ether-illustration" loading="lazy" decoding="async"/>')
          .attr({src: published(id), alt, width, height}).insertBefore('.post .body');
      }
    }
    if (currentPath === url('404.html')) $('.post .body').append($('<a/>').attr('href',url('')).text('返回首页'));
    if (published('M12')) {
      $('#loading').empty().addClass('ether-loader').attr('aria-hidden', 'true')
        .append($('<img width="52" height="52" alt=""/>').attr('src',published('M12')))
        .append('<span>✧</span>');
    }
    const defaultMascot = published(visuals().mascot);
    const mascot = defaultMascot || published('M12-mascot') || published('M13');
    if (mascot) {
      const dock = $(`
        <div id="ether-mascot" class="ether-mascot" hidden>
          <button class="mascot-trigger" type="button" aria-label="和美緒互动" aria-expanded="false" aria-controls="ether-mascot-panel">
            <img alt="" decoding="async">
          </button>
          <section id="ether-mascot-panel" class="mascot-panel" aria-label="美緒的阅读助手" hidden>
            <div class="mascot-heading">
              <a class="mascot-profile">美緒</a>
              <button class="mascot-close" type="button" aria-label="收起对话框">×</button>
            </div>
            <p class="mascot-line">今天想读点什么？</p>
            <div class="mascot-actions">
              <button class="mascot-search" type="button">搜索文章</button>
              <a class="mascot-literature">文学书架</a>
              <button class="mascot-top" type="button">回到顶部</button>
            </div>
          </section>
        </div>`).attr('data-default', defaultMascot ? 'on' : 'off');
      dock.find('img').attr('data-src', mascot);
      dock.find('.mascot-profile').attr('href', url('about/mio/'));
      dock.find('.mascot-literature').attr('href', url('literature/'));
      $('body').append(dock);
    }
    const titleLink = $('#nav .title a');
    titleLink.html('<img alt="" width="36" height="36"/><span>ÉTHER</span>').find('img').attr('src', url('ether/brand/icon.svg'));
    const labels = { '/':'HOME','/literature/':'LITERATURE','/archives/':'ARCHIVE','/about/':'ABOUT' };
    $('.overview .menu a').each((_, el) => {
      const a = $(el), en = labels[a.attr('href')];
      if (en) a.append($('<small lang="en"/>').text(en));
    });
    $('.overview .social a.github').attr('aria-label', 'GitHub');
    if (home) {
      $('#brand .pjax').html('<div class="sigil" aria-hidden="true"></div><h1 class="wordmark">ÉTHER<span class="awakening-shine" aria-hidden="true">ÉTHER</span></h1><p class="han">以 太</p><span class="rule" aria-hidden="true">✧</span><p class="verse" lang="ja">言葉は、世界の余白に。</p><p class="translation">文字，留在世界的空白处。</p>');
      $('#brand').append('<div class="awakening-particles" aria-hidden="true"><i></i><i></i><i></i></div>');
      const heroFoot = $('<div class="hero-foot"><span></span><a href="#main">向下阅读 <i aria-hidden="true">↓</i></a><span lang="en">ÉTHER · JOURNAL</span></div>');
      heroFoot.children('span').first().text(hexo.config.author);
      $('#brand').after(heroFoot);
    }
    $('main').attr('id','content');
    $('#main').attr('tabindex', '-1');
    $('body').prepend('<a class="skip" href="#main">跳至正文</a>');
    const toggle = $('#nav .toggle');
    toggle.replaceWith($('<button class="toggle" type="button" aria-label="主导航" aria-controls="ether-menu" aria-expanded="false"/>').append(toggle.contents()));
    $('#nav .toggle .lines').removeAttr('aria-label').attr('aria-hidden', 'true');
    const menu = drawer($, 'ether-menu', '主导航');
    $('.overview .menu a').each((_, link) => {
      const copy = $(link).clone();
      if (copy.attr('href') === currentPath) copy.attr('aria-current', 'page');
      menu.append(copy);
    });
    const articleBody = $('.article .post .body');
    const lead = articleBody.children().first().filter('p[id]');
    if (lead.length) {
      const contents = $('#sidebar .contents');
      let toc = contents.children('.toc');
      if (!toc.length) toc = $('<ol class="toc"/>').appendTo(contents);
      const entry = $('<li class="toc-item"><a class="toc-link"><span class="toc-text"></span></a></li>');
      entry.find('a').attr('href', '#' + encodeURIComponent(lead.attr('id'))).find('span').text('正文 · ' + $('#brand h1').text());
      toc.prepend(entry);
    }
    const tocLinks = $('#sidebar .contents a.toc-link');
    if (articleBody.length && tocLinks.length) {
      $('<button class="article-toc" type="button" aria-controls="ether-toc" aria-expanded="false">目录</button>').insertBefore(articleBody);
      const list = $('<ol/>').appendTo(drawer($, 'ether-toc', '文章目录'));
      tocLinks.each((_, link) => {
        const label = $(link).find('.toc-text').text().trim();
        if (label) $('<li/>').append($('<a/>').attr('href', $(link).attr('href')).text(label)).appendTo(list);
      });
    }
    $('#rightNav .theme').html(`
      <button type="button" class="theme-trigger" aria-label="外观设置" aria-expanded="false" aria-controls="ether-theme-options">
        <i class="ic i-sun" aria-hidden="true"></i>
      </button>
      <div id="ether-theme-options" class="theme-options" role="group" aria-label="外观设置" hidden>
        <button type="button" data-theme-choice="light">日间</button>
        <button type="button" data-theme-choice="dark">夜间</button>
        <button type="button" data-theme-choice="system">跟随系统</button>
        <button type="button" data-theme-choice="solar">按日出日落</button>
        <p class="theme-status" role="status"></p>
        ${mascot ? '<div class="mascot-option"><button type="button" class="mascot-toggle" aria-controls="ether-mascot" aria-pressed="false">美緒阅读助手 <span aria-hidden="true">关</span></button></div>' : ''}
      </div>`);
    if (!hexo.theme.config.pagefind.enable && !hexo.config.algolia) {
      $('#nav').addClass('ether-centered-search');
      $('#rightNav .search').html('<button type="button" class="open-search" aria-label="搜索文章" aria-haspopup="dialog" aria-controls="ether-search-dialog"><i class="ic i-search" aria-hidden="true"></i><span class="search-label">搜索文章</span></button>');
      $('body').append($('<dialog class="ether-search" id="ether-search-dialog" aria-labelledby="search-title"><form method="dialog"><button aria-label="关闭搜索">×</button></form><h2 id="search-title">搜索文章</h2><input type="search" aria-label="标题或正文" placeholder="输入文章标题或正文" autofocus/><p role="status"></p><ul></ul></dialog>').attr('data-index',url('ether/articles.json')));
    }
    $('.cover img[alt="article cover"]').attr('alt','');
    $('.segments .info > .btn').text('阅读全文');
    if (currentPath === url('archives/')) renderArchive($);
    renderLibrary($, currentPath);
    if (about) {
      $('#brand h1').before('<div class="sigil about-mark" aria-hidden="true"></div>');
      const body = $('.post .body');
      const contents = $('<nav class="about-jump" aria-label="关于页目录"/>');
      for (const id of ['ether', 'design', 'mio']) {
        const heading = body.find('#' + id);
        const label = heading.clone().find('.anchor').remove().end().text().trim();
        if (label) contents.append($('<a/>').attr('href', '#' + id).text(label));
      }
      body.prepend(contents);
      body.find('#ether').next('blockquote').addClass('about-motto');
      body.find('#design').nextAll('ul').first().addClass('about-principles');
      const mio = body.find('#mio');
      if (mio.length) {
        $('<section class="body about-mio" aria-labelledby="mio"/>').insertAfter(body)
          .append(mio, mio.nextAll());
      }
      const portrait = published('M15');
      if (portrait && mio.length) {
        const [width, height] = visuals().items.find(item => item.id === 'M15').size;
        const figure = $('<figure class="about-mio-portrait"/>').insertAfter(mio);
        $('<img loading="lazy" decoding="async" alt="美緒的全身立绘"/>')
          .attr({src: portrait, width, height}).appendTo(figure);
        $('<figcaption/>').text('美緒 · Mio').appendTo(figure);
      }
    }
    if (currentPath === url('about/mio/')) {
      const body = $('.post .body');
      if (mascot) body.append('<p class="mascot-profile-setting"><button type="button" class="mascot-toggle" aria-controls="ether-mascot" aria-pressed="false">美緒阅读助手 <span aria-hidden="true">关</span></button> <span>悬浮助手仅在宽度超过 991 像素时显示。</span></p>');
      const portrait = published('M15') || asset('mio');
      let galleryAnchor = body;
      if (portrait) {
        const name = library().assets.mio.name;
        const figure = $('<figure class="character-portrait"/>').insertAfter(body);
        $('<img loading="lazy" decoding="async">').attr({src: portrait, alt: name + '立绘'}).appendTo(figure);
        $('<figcaption/>').text(name + ' · 全身立绘').appendTo(figure);
        galleryAnchor = figure;
      }
      const expressions = $('<ul class="mio-expressions"/>');
      for (const [key, label] of [
        ['smile', '微笑'], ['thoughtful', '思索'], ['puzzled', '疑惑'], ['delighted', '欣喜']
      ]) {
        const id = 'M14-' + key;
        const src = published(id);
        if (!src) continue;
        const [width, height] = visuals().items.find(item => item.id === id).size;
        const figure = $('<figure/>').appendTo($('<li/>').appendTo(expressions));
        $('<img loading="lazy" decoding="async" alt=""/>').attr({src, width, height}).appendTo(figure);
        $('<figcaption/>').text(label).appendTo(figure);
      }
      if (expressions.children().length) {
        $('<section class="mio-gallery" aria-labelledby="mio-expressions-title"/>')
          .append('<h2 id="mio-expressions-title">美緒的表情</h2>', expressions).insertAfter(galleryAnchor);
      }
    }
    const track = library().music;
    if (track && track.file && art(track.file)) {
      const player = $('<details class="ether-player"><summary>音乐</summary></details>').appendTo('body');
      $('<p/>').text(track.title).appendTo(player);
      $('<audio controls preload="none"/>').attr('src', art(track.file)).appendTo(player);
    }
    if (!$('.katex').length && !html.includes('katex: true')) $('link[href*="/KaTeX/"]').remove();
    return $.html();
  }, 95);
}

