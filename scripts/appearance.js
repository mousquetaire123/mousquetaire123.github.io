'use strict';

// Project-level overrides survive npm ci and are included in every normal build.
const appearance = require('../tools/editor/model.cjs');
hexo.extend.filter.register('before_generate', () => {
  if (hexo.config.theme !== 'landscape') return;
  const overrides = hexo.config.theme_config || {};
  if (overrides.menu) hexo.theme.config.menu = overrides.menu;
  // Keep sidebar markup available so the editor can preview left/right/hidden instantly.
  hexo.theme.config.sidebar = 'right';
});
hexo.extend.filter.register('after_render:html', html => {
  if (!['landscape', 'kira'].includes(hexo.config.theme)) return html;
  const theme = hexo.config.theme_config || {};
  const state = appearance.fromConfig(hexo.config, theme);
  if (state.theme === 'kira') {
    const { createRequire } = require('node:module');
    const { load } = createRequire(require.resolve('hexo-kira-toc/package.json'))('cheerio');
    const $ = load(html);
    const info = $('<div class="kira-site-info"></div>');
    info.append($('<h1 class="kira-site-title"></h1>').text(state.title));
    info.append($('<p class="kira-site-subtitle"></p>').text(state.subtitle).attr('hidden', state.subtitle ? null : ''));
    info.append($('<p class="kira-site-description"></p>').text(state.description).attr('hidden', state.description ? null : ''));
    $('.kira-avatar').after(info);
    $('.kira-post-cover img').each((_, image) => {
      if ($(image).attr('data-src') === state.banner) $(image).attr('data-editor-default-cover', 'true');
    });
    $('head').append($('<meta name="description">').attr('content', state.description));
    $('head').append($('<style id="blog-appearance"></style>').text(appearance.css(state)));
    return $.html();
  }
  return html.replace('</head>', `<style id="blog-appearance">${appearance.css(state)}</style></head>`);
});
