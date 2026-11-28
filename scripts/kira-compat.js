'use strict';

// Kira 1.4.9's image helper hardcodes the author's CDN for relative image paths.
// Keep the blog's own URLs and image attributes when enabling lazy loading.
hexo.extend.filter.register('before_generate', () => {
  if (hexo.config.theme !== 'kira') return;
  const fs = require('node:fs');
  const path = require('node:path');
  // The upstream theme names its archive view "archives", whereas Hexo's
  // generators request archive/category/tag and otherwise fall back to index.
  const archive = fs.readFileSync(path.join(__dirname, '../tools/kira/archive.ejs'), 'utf8');
  for (const layout of ['archive', 'category', 'tag']) hexo.theme.setView(`${layout}.ejs`, archive);
  const { createRequire } = require('node:module');
  const { load } = createRequire(require.resolve('hexo-kira-toc/package.json'))('cheerio');
  hexo.extend.helper.register('image_auto_lazyload', content => {
    const $ = load(content, null, false);
    $('img[src]').each((_, image) => {
      const img = $(image);
      const src = img.attr('src').replace(/^images\//, '/images/');
      img.attr('data-src', src).attr('data-sizes', 'auto').addClass('lazyload').removeAttr('src');
    });
    return $.html();
  });
});
