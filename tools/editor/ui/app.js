'use strict';

const model = window.BlogAppearance;
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const form = $('#settings');
const articleForm = $('#articles');
const articleList = $('#article-list');
const articleTitle = $('#article-title');
const articleBody = $('#article-body');
const preview = $('#preview');
let saved;
let revision;
let banner;
let avatar;
let activeTheme = 'landscape';
let busy = true;
let activeOperation = false;
let baseline = '';
let activeTab = 'site';
let articles = [];
let article = null;

async function api(endpoint, data, raw = false) {
  const response = await fetch(`/__editor/api/${endpoint}`, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { 'X-Editor-Token': $('meta[name=editor-token]').content,
      ...(data === undefined || raw ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : raw ? data : JSON.stringify(data)
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || '操作失败，请重试。');
  return value;
}
function notice(message, kind = '') { $('#notice').textContent = message; $('#notice').className = kind; }
function controls(disabled) {
  busy = disabled;
  for (const element of [...form.elements, $('#save'), $('#deploy'), $('#discard'), $('#add-menu'), $('#banner-upload'), $('#avatar-upload'), $('#reset-banner'), $('#reset-visual')]) {
    element.disabled = disabled;
  }
  $$('[data-preset]').forEach(button => { button.disabled = disabled; });
  for (const element of [...articleForm.elements, ...$$('[data-tab]')]) element.disabled = disabled;
  $('#save-article').disabled = disabled || !article;
  $('#submit-article').disabled = disabled || !article;
}
function state() {
  const value = { theme: activeTheme };
  for (const key of ['title', 'subtitle', 'author', 'description']) value[key] = form.elements.namedItem(key).value;
  if (activeTheme === 'shokax') return value;
  value.sidebar = form.elements.namedItem('sidebar').value;
  value.banner = banner;
  value.avatar = avatar;
  value.visual = {};
  for (const key of Object.keys(model.defaults)) {
    const input = form.elements.namedItem(key);
    value.visual[key] = input.type === 'range' ? Number(input.value) : input.value;
  }
  value.menu = $$('.menu-row').map(row => ({ label: row.querySelector('[data-field=label]').value, url: row.querySelector('[data-field=url]').value }));
  return value;
}
function changed() { return saved && JSON.stringify(state()) !== baseline; }
function articleChanged() {
  return article && (article.title !== articleTitle.value || article.markdown !== articleBody.value);
}
function updateBadge() {
  const dirty = activeTab === 'articles' ? articleChanged() : changed();
  $('#dirty-badge').textContent = dirty ? '未保存' : '已保存';
  $('#dirty-badge').classList.toggle('dirty', Boolean(dirty));
}
function menuRow(item) {
  const row = $('#menu-template').content.firstElementChild.cloneNode(true);
  row.querySelector('[data-field=label]').value = item.label;
  row.querySelector('[data-field=url]').value = item.url;
  row.querySelector('button').addEventListener('click', () => {
    if ($$('.menu-row').length === 1) return notice('至少保留一个导航入口。', 'error');
    row.remove(); update();
  });
  $('#menu-items').append(row);
}
function fill(value) {
  saved = structuredClone(value.state); revision = value.revision; banner = saved.banner; avatar = saved.avatar; activeTheme = saved.theme;
  $('#theme-name').textContent = `HEXO STUDIO · ${activeTheme.toUpperCase()}`;
  const shokax = activeTheme === 'shokax';
  $('#shokax-settings').hidden = !shokax;
  for (const tab of $$('[data-tab="appearance"], [data-tab="navigation"]')) tab.hidden = shokax;
  if (shokax && ['appearance', 'navigation'].includes(activeTab)) showTab('site');
  $$('[data-kira]').forEach(element => { element.hidden = activeTheme !== 'kira'; });
  $('#banner-label').textContent = activeTheme === 'kira' ? '页面背景及默认文章封面' : '顶部背景';
  for (const key of ['title', 'subtitle', 'author', 'description']) form.elements.namedItem(key).value = saved[key];
  if (!shokax) {
    form.elements.namedItem('sidebar').value = saved.sidebar;
    for (const [key, content] of Object.entries(saved.visual)) form.elements.namedItem(key).value = content;
    $('#menu-items').replaceChildren();
    saved.menu.forEach(menuRow);
  }
  baseline = JSON.stringify(state()); update();
}
function update() {
  const value = state();
  if (value.visual) {
    $$('.menu-index').forEach((element, i) => { element.textContent = String(i + 1).padStart(2, '0'); });
    $$('[data-output]').forEach(output => {
      const key = output.dataset.output;
      output.value = value.visual[key] + (key === 'lineHeight' ? ' 倍' : ' px');
    });
    $('#cover-preview').style.backgroundImage = `url(${JSON.stringify(banner)})`;
    $('#avatar-preview').src = avatar;
  }
  updateBadge();
  try { paint(model.normalize(value)); }
  catch { /* Incomplete navigation fields are valid while typing; saving will explain the error. */ }
}
function paint(value) {
  let doc;
  try { doc = preview.contentDocument; if (!doc || !doc.body) return; }
  catch { return; }
  if (value.theme === 'shokax') {
    const title = doc.querySelector('#brand .logo .title');
    if (title) {
      title.textContent = value.title;
      const brand = title.closest('.logo').parentElement;
      let subtitle = brand.querySelector('.meta');
      if (!subtitle && value.subtitle) {
        subtitle = doc.createElement('p');
        subtitle.className = 'meta';
        brand.append(subtitle);
      }
      if (subtitle) subtitle.textContent = value.subtitle ? `= ${value.subtitle} =` : '';
    }
    const author = doc.querySelector('#sidebar .author .name');
    if (author) author.textContent = value.author;
    const description = doc.querySelector('#sidebar .author .description');
    if (description) description.textContent = value.description;
    return;
  }
  let style = doc.getElementById('blog-appearance');
  if (!style) { style = doc.createElement('style'); style.id = 'blog-appearance'; doc.head.append(style); }
  style.textContent = model.css(value);
  if (value.theme === 'kira') {
    if (!doc.querySelector('.kira-body')) return;
    doc.querySelector('.kira-site-title').textContent = value.title;
    for (const [selector, text] of [['.kira-site-subtitle', value.subtitle], ['.kira-site-description', value.description]]) {
      const element = doc.querySelector(selector); element.textContent = text; element.hidden = !text;
    }
    doc.querySelectorAll('.kira-avatar img,.kira-header img').forEach(img => { img.src = value.avatar; });
    doc.querySelector('.kira-avatar a').href = value.avatar;
    doc.querySelectorAll('img[data-editor-default-cover]').forEach(img => { img.src = value.banner; img.dataset.src = value.banner; });
    const nav = doc.querySelector('.kira-sidebar .kira-list');
    const icons = new Map([...nav.querySelectorAll('a')].map(link => [link.title, link.querySelector('i')?.className]));
    nav.replaceChildren();
    for (const item of value.menu) {
      const link = doc.createElement('a'); link.className = 'kira-list-item mdui-ripple'; link.href = item.url; link.title = item.label;
      link.classList.toggle('true', new URL(link.href).pathname === doc.location.pathname);
      const icon = doc.createElement('i'); icon.className = icons.get(item.label) || 'kirafont icon-unordered-list';
      const label = doc.createElement('div'); label.className = 'kira-list-item-content'; label.textContent = item.label;
      link.append(icon, label); nav.append(link);
    }
    const author = doc.querySelector('.kira-copyright a'); if (author) author.textContent = value.author || value.title;
    return;
  }
  if (!doc.querySelector('#logo')) return;
  doc.querySelector('#logo').textContent = value.title;
  let subtitleWrap = doc.querySelector('#subtitle-wrap');
  if (!subtitleWrap) {
    subtitleWrap = doc.createElement('h2'); subtitleWrap.id = 'subtitle-wrap';
    const link = doc.createElement('a'); link.id = 'subtitle'; link.href = '/'; subtitleWrap.append(link);
    doc.querySelector('#header-title').append(subtitleWrap);
  }
  subtitleWrap.hidden = !value.subtitle;
  subtitleWrap.querySelector('#subtitle').textContent = value.subtitle;
  for (const [selector, className] of [['#main-nav', 'main-nav-link'], ['#mobile-nav', 'mobile-nav-link']]) {
    const nav = doc.querySelector(selector);
    if (!nav) continue;
    nav.querySelectorAll(`.${className}`).forEach(link => link.remove());
    for (const item of value.menu) {
      const link = doc.createElement('a'); link.className = className; link.href = item.url; link.textContent = item.label;
      if (/^https?:/.test(item.url)) { link.target = '_blank'; link.rel = 'noopener'; }
      nav.append(link);
    }
  }
  const footer = doc.querySelector('#footer-info');
  if (footer) for (const node of footer.childNodes) {
    if (node.nodeType === 3 && node.textContent.includes('©')) node.textContent = node.textContent.replace(/©\s*\d{4}[^\n]*/, `© ${new Date().getFullYear()} ${value.author}`);
  }
}
preview.addEventListener('load', () => {
  if (saved) update();
  // Keep external navigation out of the embedded preview.
  try { preview.contentDocument.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (link && new URL(link.href).origin !== location.origin) { event.preventDefault(); window.open(link.href, '_blank', 'noopener'); }
  }); } catch {}
});
form.addEventListener('input', () => { if (saved && !busy) update(); });
form.addEventListener('submit', event => event.preventDefault());
function showTab(name) {
  activeTab = name;
  const showingArticles = name === 'articles';
  for (const tab of $$('[data-tab]')) {
    const selected = tab.dataset.tab === name;
    tab.classList.toggle('selected', selected);
    tab.setAttribute('aria-pressed', String(selected));
  }
  $$('[data-section]').forEach(section => { section.hidden = section.dataset.section !== name; });
  $('#panel-title').textContent = { site: '站点设置', appearance: '外观设置', navigation: '导航设置', articles: '文章管理' }[name];
  form.hidden = $('#settings-actions').hidden = showingArticles;
  articleForm.hidden = !showingArticles;
  $('#article-actions').hidden = !showingArticles || !article;
  form.scrollTop = 0;
  updateBadge();
}
$$('[data-tab]').forEach(button => button.addEventListener('click', () => {
  if (button.dataset.tab === activeTab) return;
  showTab(button.dataset.tab);
  if (activeTab === 'articles' && !article) refreshArticles();
  else notice('');
}));

function renderArticles() {
  articleList.replaceChildren(new Option(articles.length ? '选择文章' : '暂无文章', ''));
  for (const item of articles) {
    const label = item.kind === 'drafts' ? '草稿' : item.published ? '已提交' : '未公开';
    articleList.add(new Option(`[${label}] ${item.title}`, item.id));
  }
  articleList.value = article?.id || '';
}
function editArticle(value) {
  article = value;
  renderArticles();
  $('#article-fields').hidden = !value;
  $('#article-actions').hidden = !value || activeTab !== 'articles';
  articleTitle.value = value?.title || '';
  articleBody.value = value?.markdown || '';
  $('#submit-article').hidden = Boolean(value?.published);
  $('#save-article').textContent = value?.kind === 'posts' ? '保存修改' : '保存草稿';
  $('#save-article').classList.toggle('primary', Boolean(value?.published));
  updateBadge();
}
function canReplaceArticle() {
  return !articleChanged() || window.confirm('当前文章有未保存的修改。要放弃这些修改吗？');
}
async function refreshArticles() {
  controls(true);
  notice('正在读取文章…');
  try {
    articles = (await api('articles')).articles;
    const selected = articles.find(item => item.id === article?.id) || articles[0];
    editArticle(selected ? await api(`article?id=${encodeURIComponent(selected.id)}`) : null);
    notice(selected ? '' : '点击「新建文章」开始写作。');
  } catch (error) { renderArticles(); notice(error.message, 'error'); }
  finally { controls(false); }
}
$('#refresh-articles').addEventListener('click', () => { if (canReplaceArticle()) refreshArticles(); });
$('#new-article').addEventListener('click', () => {
  if (!canReplaceArticle()) return;
  editArticle({ title: '', markdown: '' });
  controls(false);
  notice('草稿只保存在本机。提交后可在右侧预览。');
  articleTitle.focus();
});
articleList.addEventListener('change', async () => {
  const id = articleList.value;
  articleList.value = article?.id || '';
  if (!id || !canReplaceArticle()) return;
  controls(true);
  try { editArticle(await api(`article?id=${encodeURIComponent(id)}`)); notice(''); }
  catch (error) { notice(error.message, 'error'); }
  finally { controls(false); }
});
articleForm.addEventListener('submit', event => event.preventDefault());
articleForm.addEventListener('input', updateBadge);
async function writeArticle(submit) {
  const { id, revision } = article;
  const title = articleTitle.value.trim();
  const markdown = articleBody.value;
  if (!title) { notice('请填写文章标题。', 'error'); articleTitle.focus(); return; }
  if (submit && !markdown.trim()) { notice('提交前请填写文章正文。', 'error'); articleBody.focus(); return; }
  controls(true);
  notice(submit ? '正在提交文章并构建预览…' : '正在保存文章…');
  $('#operation-label').textContent = submit ? '提交中' : '保存中';
  try {
    const result = await api(submit ? 'article/submit' : 'article/save', { id, revision, title, markdown });
    articles = [result, ...articles.filter(item => item.id !== id)];
    editArticle(result);
    if (result.kind === 'posts') reloadPreview();
    $('#operation-label').textContent = '完成';
    notice(submit ? '文章已提交，本地预览已更新。' :
      result.kind === 'posts' ? '修改已保存，本地预览已更新。' : '草稿已保存到本机。', 'success');
  } catch (error) {
    notice(error.message, 'error');
    $('#operation-label').textContent = '操作失败';
  } finally {
    const status = await api('status').catch(() => null);
    if (status) $('#log').textContent = status.log || '暂无构建输出。';
    controls(false);
  }
}
$('#save-article').addEventListener('click', () => writeArticle(false));
$('#submit-article').addEventListener('click', () => writeArticle(true));
$$('[data-device]').forEach(button => button.addEventListener('click', () => {
  $$('[data-device]').forEach(item => { item.classList.toggle('selected', item === button); item.setAttribute('aria-pressed', String(item === button)); });
  $('#preview-stage').classList.toggle('mobile', button.dataset.device === 'mobile');
  $('#preview-label').textContent = button.dataset.device === 'mobile' ? '手机视图 · 390 px' : '桌面视图';
}));
$('#add-menu').addEventListener('click', () => {
  if ($$('.menu-row').length >= 8) return notice('导航最多添加 8 项。', 'error');
  menuRow({ label: '', url: '/' }); update();
});
$('#reset-banner').addEventListener('click', () => { banner = model.defaultBanner(activeTheme); update(); });
$('#reset-visual').addEventListener('click', () => {
  for (const [key, value] of Object.entries(model.defaultsFor(activeTheme))) form.elements.namedItem(key).value = value;
  update();
});
const presets = {
  classic: { accent: '#258fb8', background: '#eeeeee', text: '#555555', card: '#ffffff' },
  paper: { accent: '#a56e43', background: '#f2eee5', text: '#534b43', card: '#fffdf8' },
  garden: { accent: '#4b8061', background: '#edf1eb', text: '#3f5045', card: '#ffffff' },
  lavender: { accent: '#7864ad', background: '#f0edf6', text: '#514b60', card: '#ffffff' }
};
$$('[data-preset]').forEach(button => button.addEventListener('click', () => {
  const colors = button.dataset.preset === 'classic' ? model.defaultsFor(activeTheme) : presets[button.dataset.preset];
  for (const key of ['accent', 'background', 'text', 'card']) form.elements.namedItem(key).value = colors[key];
  update();
}));
$('#banner-upload').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return;
  controls(true); notice('正在上传背景图片…');
  try { const result = await api('upload', file, true); banner = result.url; update(); notice('背景已加入预览，保存后生效。', 'success'); }
  catch (error) { notice(error.message, 'error'); }
  finally { controls(false); event.target.value = ''; }
});
$('#avatar-upload').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return;
  controls(true); notice('正在上传头像…');
  try { avatar = (await api('upload', file, true)).url; update(); notice('头像已加入预览，保存后生效。', 'success'); }
  catch (error) { notice(error.message, 'error'); }
  finally { controls(false); event.target.value = ''; }
});
function reloadPreview() { preview.src = `/?preview=${Date.now()}`; }
$('#refresh-preview').addEventListener('click', reloadPreview);
$('#discard').addEventListener('click', async () => {
  controls(true);
  try { fill(await api('state')); reloadPreview(); notice('已重新读取保存的设置。'); }
  catch (error) { notice(error.message, 'error'); }
  finally { controls(false); }
});
async function save() {
  const value = model.normalize(state());
  controls(true); notice('正在保存设置并构建预览…'); $('#operation-label').textContent = '保存中';
  const result = await api('save', { revision, state: value });
  fill(result); reloadPreview();
  $('#operation-label').textContent = '已保存';
  notice('已保存到项目，部署时会使用这些设置。', 'success');
  return result;
}
$('#save').addEventListener('click', async () => {
  try { await save(); }
  catch (error) { notice(error.message, 'error'); $('#operation-label').textContent = '保存失败'; }
  finally { controls(false); const status = await api('status').catch(() => null); if (status) $('#log').textContent = status.log || '设置已保存。'; }
});
async function watch() {
  try {
    const status = await api('status');
    $('#log').textContent = status.log || `${status.action}…`;
    $('#operation-label').textContent = status.busy ? status.action : status.error ? '操作失败' : '完成';
    if (status.busy) { controls(true); setTimeout(watch, 1000); return; }
    if (activeOperation) {
      activeOperation = false;
      fill(await api('state')); reloadPreview();
      const completed = status.action === '备份源码并发布'
        ? '已推送到 GitHub，Pages 更新后即可查看。' : '操作已完成，可继续编辑。';
      notice(status.error || completed, status.error ? 'error' : 'success');
    }
    controls(false);
  } catch (error) { controls(false); notice(`无法连接工作台：${error.message}`, 'error'); }
}
$('#deploy').addEventListener('click', async () => {
  if (articleChanged()) {
    showTab('articles');
    notice('请先保存或提交当前文章，再发布到 GitHub。', 'error');
    return;
  }
  try {
    controls(true);
    if (changed()) await save();
    await api('deploy', { revision });
    activeOperation = true; $('.logs').open = true;
    notice('正在备份源码并发布，请保持工作台运行。'); watch();
  } catch (error) { controls(false); notice(error.message, 'error'); }
});
window.addEventListener('beforeunload', event => {
  if (changed() || articleChanged() || activeOperation) { event.preventDefault(); event.returnValue = ''; }
});
(async () => {
  controls(true);
  try {
    const status = await api('status');
    if (status.busy) { activeOperation = true; watch(); return; }
    fill(await api('state')); controls(false); notice('调整设置，右侧即可预览。');
  } catch (error) { notice(error.message, 'error'); }
})();
