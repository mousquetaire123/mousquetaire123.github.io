'use strict';

const { createRequire } = require('node:module');
const Hexo = require('hexo');
const { escapeHTML } = require('hexo-util');
const { load } = createRequire(require.resolve('hexo-kira-toc/package.json'))('cheerio');

const tags = new Set(('a abbr audio b blockquote br caption code col colgroup dd del details div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img input ins kbd li mark ol p picture pre rp rt ruby s samp small source span strong sub summary sup table tbody td th thead tr ul var math semantics annotation mrow mi mn mo mfrac msqrt mroot msub msup msubsup mtable mtr mtd mtext mstyle mover munder munderover mpadded mspace svg path line g').split(' '));
const attributes = new Set(('id class title alt role aria-hidden aria-label rowspan colspan width height open start type checked disabled controls xmlns encoding display viewbox d fill stroke x1 x2 y1 y2 preserveaspectratio focusable').split(' '));
const properties = /^--shiki-(?:light|dark)(?:-bg|-font-style|-font-weight|-text-decoration)?$|^(?:color|background-color|font-style|font-weight|text-decoration|text-align|width|min-width|height|top|left|margin-left|margin-right|vertical-align|padding-left|border-bottom-width)$/;

function safeStyle(raw) {
  return raw.split(';').map(item => item.trim()).filter(item => {
    const [property, value, extra] = item.split(':');
    return !extra && properties.test(property?.trim()) && /^[#\da-zA-Z.%(), -]+$/.test(value?.trim() || '') &&
      !/[a-z]\(/i.test(value.replace(/(?:rgb|rgba)\(/gi, '('));
  }).join(';');
}

function safeMedia(url) {
  return /^\/?(?:images|ether|assets\/ether)\//.test(url) && !/[\x00-\x20\\]/.test(url) &&
    !decodeURIComponent(url).split('/').some(part => part === '.' || part === '..');
}

function sanitized(html, title) {
  const $ = load(html, {}, false);
  $('script,style,iframe,object,embed,form,textarea,link,meta,base,foreignObject').remove();
  for (const element of $('*').toArray()) {
    const name = element.tagName.toLowerCase();
    const node = $(element);
    if (!tags.has(name)) {
      node.replaceWith(node.contents());
      continue;
    }
    for (const [key, value] of Object.entries(element.attribs)) {
      if (attributes.has(key.toLowerCase())) continue;
      if (key === 'href' && name === 'a' && /^#[^\x00-\x20]*$/.test(value)) continue;
      if (key === 'src' && ['img', 'audio', 'source'].includes(name) && validMedia(value)) {
        node.attr(key, '/media/' + value.replace(/^\//, ''));
        continue;
      }
      if (key === 'style') {
        const style = safeStyle(value);
        if (style) { node.attr(key, style); continue; }
      }
      node.removeAttr(key);
    }
    if (name === 'input') {
      if (node.attr('type') !== 'checkbox') node.remove();
      else node.attr('disabled', '');
    }
  }
  const seen = new Set();
  const toc = $('h1,h2,h3,h4,h5,h6').toArray().map((element, index) => {
    const node = $(element);
    let id = node.attr('id');
    if (!id || seen.has(id)) id = 'studio-heading-' + index;
    node.attr('id', id);
    seen.add(id);
    return { id, label: node.text(), level: Number(element.tagName[1]) };
  });
  const article = $('<article class="post"><h1 class="preview-title"></h1><div class="body"></div></article>');
  article.find('.preview-title').text(title);
  article.find('.body').append($.root().contents());
  return { html: article.toString(), toc };
}

function validMedia(value) {
  try { return safeMedia(value); } catch { return false; }
}

async function renderer(root, theme = {}, author = '') {
  const hexo = new Hexo(root, { silent: true });
  hexo.theme.config.aether = theme.aether;
  await hexo.loadPlugin(require.resolve('hexo-renderer-aether'));
  return async (markdown, title = '') => {
    const html = await hexo.render.render({ text: markdown, engine: 'md' });
    return sanitized(html.replaceAll('{% ether_author %}', () => escapeHTML(author)), title);
  };
}

module.exports = { renderer, sanitized };
