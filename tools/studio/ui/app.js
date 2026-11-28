import { minimalSetup } from 'codemirror';
import { markdown, insertNewlineContinueMarkup } from '@codemirror/lang-markdown';
import { defaultKeymap, undo, redo, indentMore, indentLess } from '@codemirror/commands';
import { searchKeymap, openSearchPanel } from '@codemirror/search';
import { Compartment, EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { diffLines } from 'diff';
import { $, $$, api, button, closeDialog, dialog, el, icon, labeled, mediaUrl, notice, query, run, select } from './common.js';
import { showManager, chooseCode, showMarkdownMenu, showNew, writingSettings } from './manager.js';

const tabs = new Map();
const grid = $('#studio-grid');
const frame = $('#preview-frame');
const previewBox = $('#preview-scroller');
const gutter = new Compartment();
const readOnly = new Compartment();
const names = { posts: '已发布文章', drafts: '本地草稿', pages: '独立页面', archive: '已归档', trash: '回收站' };
const darkMode = matchMedia('(prefers-color-scheme: dark)');
const mobile = matchMedia('(max-width:760px)');
const defaults = { theme: darkMode.matches ? 'dark' : 'light', previewTheme: 'same', lines: true, mio: true,
  autosave: true, sync: true, size: 14, leading: 1.85, width: 820, left: 236, right: 43, device: 'desktop' };
function stored(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
const prefs = { ...defaults, ...stored('ether-studio-settings', {}) };
let writerId = crypto.randomUUID();
try {
  writerId = sessionStorage.getItem('ether-studio-writer') || writerId;
  sessionStorage.setItem('ether-studio-writer', writerId);
} catch {}
let info;
let all = [];
let active = null;
let section = 'write';
let screen = 0;
let renderTimer;
let renderSequence = 0;
let renderResult;
let syncFromEditor = 0;
let recoveryBroken = false;
let conflictPoll = false;

const highlight = HighlightStyle.define([
  { tag: [tags.heading, tags.strong], color: 'var(--hero-ink)', fontWeight: '700' },
  { tag: [tags.processingInstruction, tags.list, tags.quote, tags.meta], color: 'var(--muted)' },
  { tag: [tags.emphasis], fontStyle: 'italic' },
  { tag: [tags.link, tags.url], color: 'var(--hero-ink)', textDecoration: 'underline' },
  { tag: [tags.monospace], color: 'var(--hero-ink)', backgroundColor: 'var(--soft)' },
  { tag: [tags.strikethrough], textDecoration: 'line-through' }
]);

const view = new EditorView({ parent: $('#editor') });
function editorState(doc, text) {
  return EditorState.create({ doc: text, extensions: [
    minimalSetup, markdown(), EditorView.lineWrapping, highlightActiveLine(), highlightActiveLineGutter(),
    syntaxHighlighting(highlight), gutter.of(prefs.lines ? lineNumbers() : []),
    readOnly.of(EditorState.readOnly.of(!writable(doc))),
    EditorView.contentAttributes.of({ 'aria-label': 'Markdown 正文', spellcheck: 'false' }),
    keymap.of([
      { key: 'Enter', run: insertNewlineContinueMarkup },
      { key: 'Mod-]', run: indentMore }, { key: 'Mod-[', run: indentLess },
      { key: 'Mod-b', run: () => { insert('bold'); return true; } },
      { key: 'Mod-i', run: () => { insert('italic'); return true; } },
      ...searchKeymap, ...defaultKeymap
    ]),
    EditorView.updateListener.of(update => {
      if (!active) return;
      active.state = update.state;
      if (update.docChanged) changed(active);
    })
  ] });
}

const textOf = tab => tab.state.doc.toString();
const writable = doc => !['archive', 'trash'].includes(doc.kind);
const dirty = tab => textOf(tab) !== tab.doc.markdown;
const isWriter = () => section === 'write' && active;
const recoveryPrefix = id => 'ether-recovery:' + encodeURIComponent(id) + ':';
const recoveryKey = id => recoveryPrefix(id) + writerId;

function newestRecovery(doc) {
  try {
    return Object.keys(localStorage).filter(key => key.startsWith(recoveryPrefix(doc.id)))
      .map(key => ({ key, ...stored(key, null) })).filter(item => typeof item.markdown === 'string' && item.markdown !== doc.markdown)
      .sort((a, b) => (b.key === recoveryKey(doc.id)) - (a.key === recoveryKey(doc.id)) || b.date - a.date)[0];
  } catch { return null; }
}

function recovery(tab) {
  try {
    if (dirty(tab) && writable(tab.doc)) {
      localStorage.setItem(recoveryKey(tab.doc.id), JSON.stringify({
        revision: tab.doc.revision, markdown: textOf(tab), date: Date.now()
      }));
    } else {
      localStorage.removeItem(recoveryKey(tab.doc.id));
      const adopted = tab.adopted;
      if (adopted && tab.doc.markdown === adopted.markdown && stored(adopted.key, null)?.date === adopted.date) {
        localStorage.removeItem(adopted.key);
        tab.adopted = null;
      }
    }
    recoveryBroken = false;
  } catch {
    if (!recoveryBroken) notice('浏览器恢复存储已满，请手动保存。');
    recoveryBroken = true;
  }
}
function queueSave(tab) {
  clearTimeout(tab.timer);
  if (prefs.autosave && dirty(tab) && !tab.conflict && writable(tab.doc)) {
    tab.timer = setTimeout(run(() => save(tab, { quiet: true })), 1400);
  }
}
function changed(tab) {
  recovery(tab);
  queueSave(tab);
  updateStats();
  drawTabs();
  requestPreview();
}

async function refresh() {
  all = await api('content');
  const recent = all.filter(doc => writable(doc)).slice(0, 5);
  $('#recent').replaceChildren(...recent.map(doc => {
    const result = button(el('span', {}, doc.title), run(() => open(doc.id)), {
      icon: doc.kind === 'drafts' ? 'draft' : 'article', class: 'recent-doc'
    });
    result.title = doc.id;
    if (doc.id === active?.doc.id) result.setAttribute('aria-current', 'true');
    return result;
  }));
  return all;
}

function drawTabs() {
  $('#tabs').replaceChildren(...[...tabs.values()].map(tab => {
    const id = tab.doc.id;
    const openButton = button((dirty(tab) ? '• ' : '') + tab.doc.title, () => activate(tab));
    openButton.setAttribute('role', 'tab');
    openButton.setAttribute('aria-selected', tab === active);
    openButton.title = id;
    const closeButton = button('×', run(() => closeTab(tab)));
    closeButton.setAttribute('aria-label', '关闭 ' + tab.doc.title);
    return el('div', { class: 'tab' + (tab === active ? ' current' : '') }, openButton, closeButton);
  }));
}
function updateStats() {
  const tab = active;
  let status = '本地工作区';
  let count = 0, minutes = 0;
  if (tab) {
    const text = textOf(tab);
    const cjk = (text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) || []).length;
    const other = text.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, ' ');
    count = cjk + (other.match(/[\p{L}\p{N}]+/gu) || []).length;
    minutes = count ? Math.max(1, Math.ceil(count / (cjk > count / 2 ? 400 : 220))) : 0;
    status = tab.conflict ? '文件冲突' : tab.error ? tab.error : tab.pending ? '正在保存' :
      dirty(tab) ? '有未保存修改' : writable(tab.doc) ? '已保存到本机' : '只读';
  }
  $('#save-state').replaceChildren(el('i'), status);
  $('#word-count').textContent = tab ? count.toLocaleString('zh-CN') + ' 字' : '';
  $('#reading-time').textContent = tab ? '约 ' + minutes + ' 分钟' : '';
  $('#encoding').textContent = ['UTF-8', tab?.doc.bom && 'BOM', tab?.doc.newline].filter(Boolean).join(' · ');
  $('#conflict').hidden = !tab?.conflict;
  $('#conflict-text').textContent = tab?.conflict || '';
}

function updateHeader() {
  if (!active) return;
  const { doc } = active;
  $('#doc-title').textContent = doc.title;
  $('#doc-type').textContent = names[doc.kind];
  $('#publish').hidden = doc.kind !== 'drafts';
  $('#save').disabled = !writable(doc) || Boolean(active.pending) || Boolean(active.conflict);
  $('[data-action=properties]').disabled = !writable(doc);
  drawTabs();
  updateStats();
}
function applyPreferences() {
  const theme = prefs.theme === 'dark' ? 'Nuit' : 'Light';
  document.documentElement.dataset.theme = prefs.theme;
  $('#theme').textContent = theme;
  icon($('#theme'), prefs.theme === 'dark' ? 'moon' : 'sun');
  $('#theme-state').textContent = theme;
  const previewTheme = prefs.previewTheme === 'same' ? prefs.theme : prefs.previewTheme;
  icon($('#preview-theme'), previewTheme === 'dark' ? 'moon' : 'sun');
  $('#preview-theme').setAttribute('aria-pressed', String(previewTheme === 'dark'));
  if (frame.contentDocument?.documentElement) frame.contentDocument.documentElement.dataset.theme = previewTheme;
  $('#mio-card').hidden = !prefs.mio || !info?.avatar;
  grid.style.setProperty('--left', prefs.left + 'px');
  grid.style.setProperty('--right', prefs.right + '%');
  grid.style.setProperty('--writing-size', prefs.size + 'px');
  grid.style.setProperty('--writing-leading', prefs.leading);
  grid.style.setProperty('--writing-width', prefs.width + 'px');
  layoutPreview();
  if (!prefs.autosave) for (const tab of tabs.values()) clearTimeout(tab.timer);
  for (const control of $$('[data-size]')) control.setAttribute('aria-pressed', String(control.dataset.size === prefs.device));
  if (active) view.dispatch({ effects: gutter.reconfigure(prefs.lines ? lineNumbers() : []) });
  try { localStorage.setItem('ether-studio-settings', JSON.stringify(prefs)); } catch {}
}
function activate(tab, focus = false) {
  active = tab;
  section = 'write';
  screen++;
  $('#active-editor').hidden = false;
  $('#manager').hidden = true;
  grid.classList.toggle('no-preview', !prefs.showPreview && prefs.showPreview !== undefined);
  grid.classList.remove('mobile-preview');
  grid.classList.toggle('no-sidebar', mobile.matches || Boolean(prefs.hideSidebar));
  if (mobile.matches) grid.classList.remove('no-preview');
  view.setState(tab.state);
  applyPreferences();
  updateHeader();
  for (const item of $$('#recent button')) {
    if (item.title === tab.doc.id) item.setAttribute('aria-current', 'true');
    else item.removeAttribute('aria-current');
  }
  selectSection(tab.doc.kind);
  requestPreview(true);
  if (focus) view.focus();
  try { localStorage.setItem('ether-studio-last', JSON.stringify(tab.doc.id)); } catch {}
}
async function open(id) {
  if (tabs.has(id)) return activate(tabs.get(id));
  const doc = await api(query('document', { id }));
  const tab = { doc, state: editorState(doc, doc.markdown) };
  tabs.set(id, tab);
  const backup = newestRecovery(doc);
  if (backup && writable(doc)) {
    const same = backup.revision === doc.revision;
    dialog('恢复未保存的写作', el('p', {}, same ? '浏览器中有上次留下的修改。' : '浏览器留有写作记录，同时磁盘文件已有更新。'),
      el('div', { class: 'dialog-actions' },
        button('保留记录，继续查看磁盘', closeDialog),
        button('删除这份恢复记录', () => {
          if (!window.confirm('删除浏览器里的这份未保存记录？')) return;
          if (stored(backup.key, null)?.date === backup.date) localStorage.removeItem(backup.key);
          closeDialog();
        }),
        button('打开恢复内容', () => {
          tab.adopted = backup;
          tab.state = editorState(doc, backup.markdown);
          if (!same) tab.conflict = '恢复内容的基线与磁盘不同。';
          activate(tab, true);
          recovery(tab);
          if (same) queueSave(tab);
          closeDialog();
        }, { class: 'button primary' })));
  }
  activate(tab);
  if (doc.warning) notice(doc.warning);
}
async function closeTab(tab) {
  if (tab.pending) await tab.pending.catch(() => {});
  if (dirty(tab) && !window.confirm('关闭「' + tab.doc.title + '」？未保存文字将保留在浏览器恢复记录中。')) return;
  clearTimeout(tab.timer);
  tabs.delete(tab.doc.id);
  if (tab === active) {
    active = [...tabs.values()].at(-1) || null;
    if (active) activate(active);
    else await navigate('workbench');
  } else drawTabs();
}

async function save(tab = active, { quiet = false, heading, fields } = {}) {
  if (!tab || !writable(tab.doc) || tab.conflict) return;
  if (tab.paused) return;
  if (tab.pending) {
    await tab.pending;
    return save(tab, { quiet, heading, fields });
  }
  clearTimeout(tab.timer);
  tab.error = '';
  const id = tab.doc.id;
  if (!dirty(tab) && heading === undefined && fields === undefined) {
    if (!quiet) notice('当前文档已保存。');
    return tab.doc;
  }
  const promise = api('save', { id, revision: tab.doc.revision, markdown: textOf(tab), heading, fields, reason: quiet ? 'auto' : 'manual' });
  tab.pending = promise;
  updateHeader();
  try {
    tab.doc = await promise;
    recovery(tab);
    if (!quiet) {
      notice(tab.doc.kind === 'drafts' ? '草稿已保存' : '文件已保存');
      $('#mio-note').textContent = '写好了。文稿已保存到本机。';
    }
    refresh().catch(() => {});
    if (tab === active) requestPreview(true);
    return tab.doc;
  } catch (error) {
    if (!quiet) $('#mio-note').textContent = '这次没有保存成功。';
    if (error.status === 409) {
      const current = await api(query('document', { id })).catch(() => null);
      if (!current || current.revision !== tab.doc.revision) tab.conflict = error.message;
    }
    tab.error = quiet ? '自动保存待重试' : '';
    throw error;
  } finally {
    tab.pending = null;
    if (quiet && tab.error && !tab.conflict) tab.timer = setTimeout(run(() => save(tab, { quiet: true })), 8000);
    else queueSave(tab);
    updateHeader();
  }
}
function changeDocument(doc, previousId = doc.id) {
  const tab = tabs.get(previousId);
  if (!tab) return open(doc.id);
  clearTimeout(tab.timer);
  try { localStorage.removeItem(recoveryKey(previousId)); } catch {}
  tabs.delete(previousId);
  tab.doc = doc;
  tab.conflict = '';
  tab.state = editorState(doc, doc.markdown);
  tabs.set(doc.id, tab);
  activate(tab);
}
async function transfer(doc, action, asked = false) {
  const labels = { publish: '将草稿发布到文章目录', archive: '归档这个文档', trash: '将文档移入回收站', restore: '恢复到原始路径' };
  if (!asked && !window.confirm(labels[action] + '？\n' + doc.title)) return;
  const tab = tabs.get(doc.id);
  if (tab?.conflict) throw new Error('请先处理文件冲突。');
  if (tab && dirty(tab)) {
    await save(tab, { quiet: true });
    doc = tab.doc;
    if (dirty(tab)) throw new Error('请保存最新编辑后重试。');
  }
  const result = await api('transfer', { id: doc.id, revision: doc.revision, action, confirm: action });
  if (result && tab) changeDocument(result, doc.id);
  await refresh();
  if (!asked) notice(action === 'publish' ? '文章已写入文章目录。线上内容将在正式部署后更新。' : '文件操作完成。');
  return result;
}
async function pollConflict() {
  if (conflictPoll || !tabs.size) return;
  conflictPoll = true;
  try {
    for (const tab of tabs.values()) {
      if (tab.pending || tab.conflict || tab.paused) continue;
      const seen = tab.doc.revision;
      try {
        const current = await api(query('document', { id: tab.doc.id }));
        if (tab.doc.revision === seen && current.revision !== seen && !tab.pending) tab.conflict = '检测到外部文件变更。';
      } catch (error) {
        if (error.status === 404) tab.conflict = '文件已在外部移动或删除。';
      }
      if (tab.conflict) clearTimeout(tab.timer);
    }
  } finally {
    conflictPoll = false;
    updateHeader();
  }
}

function diffView(changes) {
  return el('div', { class: 'diff' }, changes.map(part => el(part.added ? 'ins' : part.removed ? 'del' : 'span', {}, part.value)));
}
async function compare() {
  const tab = active;
  const local = textOf(tab);
  const current = await api(query('document', { id: tab.doc.id })).catch(error => {
    if (error.status === 404) return null;
    throw error;
  });
  const difference = diffLines(current?.markdown || '', local, { maxEditLength: 6000 }) || [{ value: local, added: true }];
  dialog('磁盘与编辑区', el('p', {}, '移除行来自磁盘，新增行来自编辑区。'),
    ...(current && current.heading !== tab.doc.heading ? [el('p', { class: 'warning' }, '磁盘 Front Matter 也有修改。采用编辑区正文时会保留磁盘头部。')] : []),
    diffView(difference), el('div', { class: 'dialog-actions' },
      button('将编辑区另存为草稿', run(async () => {
        const doc = await api('create', { title: tab.doc.title + '（恢复）' });
        await api('save', { id: doc.id, revision: doc.revision, markdown: local });
        closeDialog();
        await open(doc.id);
        await refresh();
      })),
      current && button('重新读取磁盘', () => {
        if (dirty(tab) && !window.confirm('放弃编辑区未保存的改动？')) return;
        changeDocument(current);
        closeDialog();
      }),
      current && button('采用编辑区正文', run(async () => {
        if (!window.confirm('确认覆盖比较所示的磁盘正文？旧版会先进入历史。')) return;
        const result = await api('save', { id: current.id, revision: current.revision, markdown: local });
        changeDocument(result);
        closeDialog();
        notice('已保存比较后的正文。');
      }), { class: 'button primary' })));
}

const fieldLabels = {
  title: '标题', date: '创建日期', updated: '更新日期', categories: '分类，每行一项', tags: '标签，每行一项',
  description: '摘要描述', excerpt: '文章摘要', cover: '封面路径', permalink: '永久链接', layout: '版式',
  sticky: '置顶', comments: '允许评论', ether_work: '作品编号', chapter: '章节', published: '公开状态', type: '页面类型',
  ether_stage: '稿件阶段', epigraph: '题记'
};
function properties() {
  const tab = active;
  const raw = el('textarea', { class: 'raw', rows: 13, 'aria-label': '原始 Front Matter' });
  raw.value = tab.doc.heading;
  const fields = el('div', { class: 'fields-grid' });
  const originals = {};
  const controls = {};
  for (const [name, type] of Object.entries(info.fields)) {
    const value = tab.doc.data[name];
    const structured = Array.isArray(value) && value.some(item => typeof item !== 'string') || value && typeof value === 'object' && !Array.isArray(value);
    const input = type === 'boolean' ? select([['', '默认'], ['true', '是'], ['false', '否']], value, fieldLabels[name]) :
      type === 'list' || ['description', 'excerpt', 'epigraph'].includes(name) ? el('textarea', { rows: 2 }) :
        el('input', { type: type === 'number' ? 'number' : 'text' });
    if (type !== 'boolean') input.value = Array.isArray(value) ? value.flat().join('\n') : value ?? '';
    if (structured) input.disabled = true;
    originals[name] = input.value;
    controls[name] = input;
    fields.append(labeled(fieldLabels[name] + ' · ' + name, input));
  }
  let rawMode = tab.doc.mode === 'json' || Boolean(tab.doc.warning);
  const chooser = button('', () => { rawMode = !rawMode; viewMode(); });
  const viewMode = () => {
    fields.hidden = rawMode;
    raw.hidden = !rawMode;
    chooser.textContent = rawMode ? '可视化字段' : '编辑原始 YAML';
  };
  chooser.disabled = rawMode;
  for (const element of [raw, ...Object.values(controls)]) {
    element.addEventListener('input', () => { $('#dialog').dataset.dirty = 'true'; });
  }
  dialog('文章属性', chooser, tab.doc.warning ? el('p', { class: 'warning' }, tab.doc.warning) : null, fields, raw,
    el('div', { class: 'dialog-actions' }, button('保存属性', run(async () => {
      if (tab.conflict) throw new Error('请先处理文件冲突。');
      const updates = {};
      for (const [name, input] of Object.entries(controls)) {
        const value = input.value;
        if (input.disabled || value === originals[name]) continue;
        const type = info.fields[name];
        updates[name] = value === '' ? null : type === 'list' ? value.split('\n').map(item => item.trim()).filter(Boolean)
          : type === 'number' ? Number(value) : type === 'boolean' ? value === 'true' : value;
      }
      await save(tab, rawMode ? { heading: raw.value } : { fields: updates });
      delete $('#dialog').dataset.dirty;
      closeDialog();
    }), { class: 'button primary' })));
  viewMode();
}

const formats = {
  heading: ['## ', '', '标题'], bold: ['**', '**', '粗体'], italic: ['*', '*', '斜体'], strike: ['~~', '~~', '删除线'],
  quote: ['> ', '', '引用'], list: ['- ', '', '列表项'], number: ['1. ', '', '列表项'], task: ['- [ ] ', '', '任务'],
  table: ['\n| 列一 | 列二 |\n| --- | --- |\n| ', ' | 内容 |\n', '内容'],
  image: ['![', '](/images/)', '图片说明'], link: ['[', '](https://)', '链接文字'],
  math: ['$', '$', 'x^2'], mathBlock: ['\n$$\n', '\n$$\n', 'x^2'],
  spoiler: ['!!', '!!', '隐藏文字'], ruby: ['{', '^よみ}', '漢字'],
  note: ['\n::: info\n', '\n:::\n', '提示内容'],
  collapse: ['\n+++info 详细内容\n', '\n+++\n', '可折叠正文'],
  excerpt: ['\n<!-- more -->\n', '', '']
};
function insert(format, literal = false) {
  if (!isWriter() || !writable(active.doc)) return;
  if (literal) {
    view.dispatch(view.state.replaceSelection(format));
  } else {
    const [before, after, fallback] = Array.isArray(format) ? format : formats[format];
    view.dispatch(view.state.changeByRange(range => {
      const selected = view.state.sliceDoc(range.from, range.to) || fallback;
      const start = range.from + before.length;
      return { changes: { from: range.from, to: range.to, insert: before + selected + after },
        range: EditorSelection.range(start, start + selected.length) };
    }));
  }
  view.focus();
}

function requestPreview(now = false) {
  clearTimeout(renderTimer);
  const token = ++renderSequence;
  if (!isWriter()) return;
  const tab = active;
  renderTimer = setTimeout(async () => {
    try {
      const result = await api('render', { markdown: textOf(tab), title: tab.doc.title });
      if (token !== renderSequence) return;
      renderResult = result;
      $('#preview-error').hidden = true;
      drawPreview();
    } catch (error) {
      if (token !== renderSequence) return;
      $('#preview-error').textContent = error.message;
      $('#preview-error').hidden = false;
    }
  }, now ? 0 : 260);
}
function layoutPreview() {
  const width = previewBox.clientWidth;
  const height = previewBox.clientHeight;
  if (!width || !height) return;
  const logicalWidth = { tablet: 768, phone: 390 }[prefs.device] || width;
  const padding = logicalWidth === width ? 0 : Math.min(24, Math.max(0, width - 320));
  const scale = Math.min(1, (width - padding) / logicalWidth);
  frame.style.width = logicalWidth + 'px';
  frame.style.height = (height / scale) + 'px';
  frame.style.left = (width - logicalWidth * scale) / 2 + 'px';
  frame.style.transform = 'scale(' + scale + ')';
}
new ResizeObserver(layoutPreview).observe(previewBox);

function position(scroller) { return scroller.scrollTop / Math.max(1, scroller.scrollHeight - scroller.clientHeight); }
function scrollToRatio(scroller, ratio) { scroller.scrollTop = ratio * (scroller.scrollHeight - scroller.clientHeight); }
function drawPreview() {
  const document = frame.contentDocument;
  if (!renderResult || !document?.body.classList.contains('preview-document')) return;
  const scroller = document.scrollingElement;
  const ratio = prefs.sync ? position(view.scrollDOM) : position(scroller);
  document.body.innerHTML = renderResult.html;
  scrollToRatio(scroller, ratio);
  $('#toc').replaceChildren(...renderResult.toc.map(item => {
    const entry = button(item.label, () => {
      const heading = document.getElementById(item.id);
      if (heading) scroller.scrollTop = heading.offsetTop;
    });
    entry.style.paddingLeft = (item.level - 1) * 10 + 'px';
    return entry;
  }), ...(renderResult.toc.length ? [] : [el('p', { class: 'muted' }, '正文中尚无标题。')]));
}

function selectSection(name) {
  for (const node of $$('nav [data-section]')) {
    if (node.dataset.section === name) node.setAttribute('aria-current', 'page');
    else node.removeAttribute('aria-current');
  }
}
async function navigate(name) {
  section = name;
  const token = ++screen;
  $('#active-editor').hidden = true;
  $('#manager').hidden = false;
  grid.classList.add('no-preview');
  grid.classList.remove('focus-mode', 'mobile-preview');
  if (mobile.matches) grid.classList.add('no-sidebar');
  selectSection(name);
  await showManager(name, $('#manager'), Object.assign(Object.create(context), { current: () => screen === token }));
}
const context = { open, activate, refresh, save, navigate, transfer, changeDocument, diffView,
  get active() { return active; }, get info() { return info; }, get all() { return all; },
  get activeText() { return [...tabs.values()].map(tab => textOf(tab)); },
  prefs, applyPreferences,
  reschedule: () => { for (const tab of tabs.values()) queueSave(tab); },
  insert: value => { if (!active) throw new Error('请先打开一篇文档。'); activate(active); insert(value, true); },
  format: value => insert(value),
  dirty: () => [...tabs.values()].some(tab => dirty(tab)) };

const actions = {
  sidebar: () => { grid.classList.toggle('no-sidebar'); prefs.hideSidebar = grid.classList.contains('no-sidebar'); applyPreferences(); },
  theme: () => { prefs.theme = prefs.theme === 'dark' ? 'light' : 'dark'; applyPreferences(); },
  'preview-theme': () => {
    const theme = prefs.previewTheme === 'same' ? prefs.theme : prefs.previewTheme;
    prefs.previewTheme = theme === 'dark' ? 'light' : 'dark'; applyPreferences();
  },
  preview: () => {
    if (mobile.matches) grid.classList.toggle('mobile-preview');
    else { grid.classList.toggle('no-preview'); prefs.showPreview = !grid.classList.contains('no-preview'); applyPreferences(); }
  },
  focus: () => {
    if (!isWriter()) return;
    grid.classList.remove('mobile-preview');
    grid.classList.toggle('focus-mode');
    view.focus();
  },
  'focus-settings': () => dialog('专注模式版式', writingSettings(context)),
  toc: () => { $('#toc').hidden = !$('#toc').hidden; },
  properties, compare,
  new: () => showNew(context),
  browse: () => navigate('posts'),
  save: () => save(),
  publish: () => transfer(active.doc, 'publish'),
  undo: () => undo(view), redo: () => redo(view),
  code: () => chooseCode(context), 'markdown-menu': () => showMarkdownMenu(context),
  search: () => openSearchPanel(view)
};

for (const item of $$('[data-icon]')) icon(item, item.dataset.icon);
document.addEventListener('click', run(async event => {
  const control = event.target.closest('button');
  if (!control) return;
  const { action, section: name, size, insert: format } = control.dataset;
  if (action) await actions[action]();
  if (name) await navigate(name);
  if (size) { prefs.device = size; applyPreferences(); }
  if (format) insert(format);
}));
$('#close-dialog').addEventListener('click', closeDialog);
$('#dialog').addEventListener('cancel', event => {
  if ($('#dialog').dataset.dirty && !window.confirm('放弃面板中未保存的修改？')) event.preventDefault();
});
window.addEventListener('beforeunload', event => {
  if ($('#dialog').open && $('#dialog').dataset.dirty || [...tabs.values()].some(tab => dirty(tab) || tab.pending)) {
    event.preventDefault();
    event.returnValue = '';
  }
});
document.addEventListener('keydown', run(event => {
  if (event.key === 'Escape' && !$('#dialog').open) grid.classList.remove('focus-mode', 'mobile-preview');
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    return save();
  }
}));

for (const [side, node] of [['left', $('#split-left')], ['right', $('#split-right')]]) {
  const resize = pixel => {
    const width = grid.getBoundingClientRect().width;
    if (side === 'left') prefs.left = Math.max(178, Math.min(335, pixel));
    else prefs.right = Math.max(23, Math.min(62, (width - pixel) * 100 / width));
    grid.style.setProperty('--' + side, side === 'left' ? prefs.left + 'px' : prefs.right + '%');
  };
  node.onpointerdown = event => node.setPointerCapture(event.pointerId);
  node.onpointermove = event => { if (node.hasPointerCapture(event.pointerId)) resize(event.clientX); };
  node.onpointerup = applyPreferences;
  node.onkeydown = event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    resize(node.getBoundingClientRect().left + (event.key === 'ArrowLeft' ? -15 : 15));
    applyPreferences();
  };
}

frame.addEventListener('load', () => {
  const scroller = frame.contentDocument?.scrollingElement;
  if (!scroller) return;
  frame.contentDocument.documentElement.dataset.theme = prefs.previewTheme === 'same' ? prefs.theme : prefs.previewTheme;
  frame.contentWindow.addEventListener('scroll', () => {
    if (!prefs.sync || performance.now() < syncFromEditor) return;
    const ratio = position(scroller);
    if (Math.abs(position(view.scrollDOM) - ratio) > 0.012) scrollToRatio(view.scrollDOM, ratio);
  }, { passive: true });
  drawPreview();
});
frame.srcdoc = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
  '<link rel="stylesheet" href="/ether/theme.css"><link rel="stylesheet" href="/math/katex.min.css">' +
  '<link rel="stylesheet" href="/studio.css"></head><body class="preview-document"></body></html>';
view.scrollDOM.addEventListener('scroll', () => {
  const scroller = frame.contentDocument?.scrollingElement;
  if (!prefs.sync || !scroller) return;
  syncFromEditor = performance.now() + 65;
  scrollToRatio(scroller, position(view.scrollDOM));
}, { passive: true });
mobile.addEventListener('change', () => grid.classList.toggle('no-sidebar', mobile.matches || Boolean(prefs.hideSidebar)));

document.addEventListener('paste', run(async event => {
  const files = [...(event.clipboardData?.files || [])].filter(file => file.type.startsWith('image/'));
  if (files.length && (event.target.closest('#editor') || section === 'media')) {
    event.preventDefault();
    const category = 'Illustrations';
    for (const file of files) {
      const result = await api(query('media/upload', { category, name: 'clipboard-' + Date.now() + '-' + crypto.randomUUID().slice(0, 6) }), file);
      if (section === 'write') insert('![' + (result.item.alt || '') + '](' + result.item.url + ')', true);
    }
    if (section === 'media') await navigate('media');
    notice('已保存剪贴板图片。');
  }
}));

run(async () => {
  info = await api('info');
  $('.workspace-label').textContent = info.author || '';
  if (info.avatar) $('#mio').src = mediaUrl(info.avatar);
  applyPreferences();
  await refresh();
  const last = stored('ether-studio-last', null);
  const first = all.find(doc => doc.id === last && writable(doc)) || all.find(doc => doc.kind === 'posts');
  if (first) await open(first.id);
  else await navigate('workbench');
  if (mobile.matches) grid.classList.add('no-sidebar');
  setInterval(pollConflict, 3500);
})().catch(console.error);
