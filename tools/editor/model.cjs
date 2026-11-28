(function (scope, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else scope.BlogAppearance = factory();
})(globalThis, function () {
  'use strict';
  const defaults = Object.freeze({
    background: '#eeeeee', accent: '#258fb8', text: '#555555', card: '#ffffff',
    fontSize: 14, lineHeight: 1.6, width: 1220, headerHeight: 300, radius: 3, font: 'system'
  });
  const kiraDefaults = Object.freeze({ ...defaults, background: '#ffffff', accent: '#31aeff', text: '#444444',
    fontSize: 16, lineHeight: 1.8, width: 1180, radius: 13 });
  function defaultsFor(theme) { return theme === 'kira' ? kiraDefaults : defaults; }
  function defaultBanner(theme) { return theme === 'kira' ? '/images/kira/banner.jpg' : '/css/images/banner.jpg'; }
  function fromConfig(site, theme) {
    const kira = site.theme === 'kira';
    const info = { theme: site.theme,
      title: String(site.title || 'My Blog'), subtitle: String(site.subtitle || ''),
      author: String(site.author || ''), description: String(site.description || '') };
    if (site.theme === 'shokax') return normalize(info);
    return normalize({ ...info,
      avatar: theme.avatar || '/images/kira/avatar.svg',
      banner: kira ? theme.background?.path || defaultBanner('kira')
        : theme.banner ? (theme.banner.startsWith('/') ? theme.banner : `/css/${theme.banner}`) : defaultBanner(),
      sidebar: kira ? (theme.visual_sidebar || 'left') : theme.sidebar === false ? 'none' : (theme.sidebar || 'right'),
      visual: theme.visual || {}, menu: Object.entries(theme.menu || { Home: '/', Archives: '/archives' })
        .map(([label, url]) => ({ label, url: Array.isArray(url) ? url[0] : url }))
    });
  }
  const fonts = {
    system: '-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif',
    serif: 'Georgia,"Noto Serif SC","Songti SC",SimSun,serif',
    rounded: '"Microsoft YaHei","PingFang SC",sans-serif'
  };
  function text(value, name, max, required = false) {
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
      throw new Error(`${name}需${required ? '填写，且' : ''}不超过 ${max} 个字符。`);
    }
    return value.trim();
  }
  function link(value) {
    const url = text(value, '链接', 500, true);
    if (/[\s<>"'\\]/.test(url) || url.startsWith('//')) throw new Error('链接格式不正确。');
    if (url.startsWith('/')) return url;
    try {
      if (['http:', 'https:'].includes(new URL(url).protocol)) return url;
    } catch {}
    throw new Error('链接须以 /、http:// 或 https:// 开头。');
  }
  function normalize(data) {
    if (!data || typeof data !== 'object') throw new Error('设置内容不正确。');
    const state = {
      theme: data.theme || 'landscape',
      title: text(data.title, '站点名称', 100, true), subtitle: text(data.subtitle, '副标题', 200),
      author: text(data.author, '作者', 100), description: text(data.description, '简介', 1000)
    };
    if (state.theme === 'shokax') {
      if ([state.title, state.subtitle, state.author, state.description].some(value => /[<>]/.test(value))) {
        throw new Error('ShokaX 的站点信息请使用纯文本。');
      }
      return state;
    }
    if (!['landscape', 'kira'].includes(state.theme)) throw new Error('当前主题暂不支持可视化设置。');
    Object.assign(state, {
      banner: text(data.banner, '背景图片', 500, true),
      avatar: text(data.avatar || '/images/kira/avatar.svg', '头像', 500, true),
      sidebar: data.sidebar, visual: {}, menu: []
    });
    if (!/^\/(?!\/)[\w\-./%]+$/.test(state.banner)) throw new Error('请选择本地背景图片。');
    if (!/^\/(?!\/)[\w\-./%]+$/.test(state.avatar)) throw new Error('请选择本地头像图片。');
    if (!['left', 'right', 'none'].includes(state.sidebar)) throw new Error('侧栏位置不正确。');
    const visual = { ...defaultsFor(state.theme), ...data.visual };
    for (const key of ['background', 'accent', 'text', 'card']) {
      if (!/^#[\da-f]{6}$/i.test(visual[key])) throw new Error('颜色须为六位十六进制格式。');
      state.visual[key] = visual[key].toLowerCase();
    }
    const ranges = { fontSize: [12, 24], lineHeight: [1.3, 2.4], width: [800, 1600], headerHeight: [180, 500], radius: [0, 28] };
    for (const [key, [min, max]] of Object.entries(ranges)) {
      const n = visual[key];
      if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || (key !== 'lineHeight' && !Number.isInteger(n))) {
        throw new Error(`${key} 超出允许范围。`);
      }
      state.visual[key] = n;
    }
    if (!Object.hasOwn(fonts, visual.font)) throw new Error('字体选项不正确。');
    state.visual.font = visual.font;
    if (!Array.isArray(data.menu) || data.menu.length < 1 || data.menu.length > 8) throw new Error('导航需包含 1 至 8 项。');
    const names = new Set();
    state.menu = data.menu.map(item => {
      const label = text(item.label, '导航名称', 30, true);
      if (names.has(label) || ['__proto__', 'constructor', 'prototype'].includes(label)) throw new Error('导航名称不能重复或使用保留名称。');
      names.add(label);
      return { label, url: link(item.url) };
    });
    return state;
  }
  function css(state) {
    if (state.theme === 'kira') return kiraCss(state);
    const v = { ...defaults, ...state.visual };
    const sidebar = state.sidebar !== 'none';
    return `
body,#wrap{background:${v.background};color:${v.text};font-family:${fonts[v.font]};font-size:${v.fontSize}px}
.outer{max-width:${v.width}px;box-sizing:border-box}.inner{width:100%;box-sizing:border-box;margin-left:0;margin-right:0}
#header{height:${v.headerHeight}px}#banner{background-image:url(${JSON.stringify(state.banner)})}
.article-inner{background:${v.card};border-radius:${v.radius}px}.article-entry,.article-title{color:${v.text}}
.article-entry p,.article-entry li,.article-entry table{line-height:${v.lineHeight}}
a,.article-entry a,.article-title:hover{color:${v.accent}}.article-more-link a{background:${v.accent};color:#fff}
#logo,#subtitle,.main-nav-link,.nav-icon,#footer a{color:#fff}
#sidebar{display:${sidebar ? 'block' : 'none'}}
@media screen and (min-width:768px){
#wrap>.outer{display:flex;gap:24px;align-items:flex-start}
#main{float:none!important;width:auto!important;flex:1;min-width:0;margin:0!important}
#sidebar{float:none!important;width:23%!important;flex:none;margin:0!important;order:${state.sidebar === 'left' ? '-1' : '1'}}
}
@media screen and (max-width:767px){#main{width:auto!important;float:none!important}#sidebar{width:auto!important;float:none!important}.outer{padding-left:16px;padding-right:16px}}
`;
  }
  function kiraCss(state) {
    const v = { ...kiraDefaults, ...state.visual };
    return `
body{background-color:${v.background};color:${v.text};font-family:${fonts[v.font]};font-size:${v.fontSize}px}
.kira-background{background-image:url(${JSON.stringify(state.banner)})!important}
.kira-main-content article{color:${v.text};font-family:${fonts[v.font]};font-size:${v.fontSize}px}
.kira-main-content article p,.kira-main-content article li{line-height:${v.lineHeight}em}
.kira-body{max-width:${v.width}px;margin:auto}.kira-content{min-width:0;max-width:${v.width - 320}px;border-radius:${v.radius}px;overflow:hidden}
.kira-content .kira-main-content{background:${v.card}}
.kira-post-cover{padding-bottom:0!important;height:${v.headerHeight}px;border-radius:${v.radius}px}
.kira-main-content .kira-posts .kira-post,.kira-widget-wrap{border-radius:${v.radius}px}
.kira-main-content article a,.kira-copyright a,.kira-widget-title{color:${v.accent}}
.kira-sidebar .kira-list-item.true{background:${v.accent};box-shadow:0 2px 12px ${v.accent}66}
.kira-post-meta a:first-child{color:${v.accent};background:${v.accent}26}
.kira-site-info{padding:0 20px 16px;text-align:center;overflow-wrap:anywhere}
.kira-site-info h1{font-size:1.25em;margin:0 0 8px;color:${v.text}}
.kira-site-info p{font-size:.85em;margin:0;line-height:1.7;color:${v.text};opacity:.7}
@media(min-width:1001px){.kira-sidebar#sidebar{display:${state.sidebar === 'none' ? 'none' : 'block'};order:${state.sidebar === 'right' ? '1' : '-1'}}.kira-right-column{order:2}}
@media(max-width:1000px){.kira-body .kira-content{max-width:100%;margin-left:auto;margin-right:auto;flex:1}.kira-post-cover{height:clamp(180px,40vw,${v.headerHeight}px)}}
@media(max-width:480px){.kira-content .kira-main-content{padding:16px}.kira-post-cover h1{font-size:1.8em;padding:16px}}
`;
  }
  return { defaults, defaultsFor, defaultBanner, fromConfig, normalize, css };
});
