import { $, api, button, closeDialog, date, dialog, el, labeled, mediaUrl, notice, query, run, select } from './common.js';

const titles = { workbench: '工作台', posts: '文章管理', drafts: '草稿箱', pages: '独立页面', taxonomy: '分类与标签',
  archive: '归档', trash: '回收站', media: '素材库', history: '版本历史', build: '构建与部署', settings: '系统设置' };
const heading = (title, ...actions) => el('div', { class: 'manager-title' }, el('h1', {}, title), ...actions);
const foot = (...actions) => el('div', { class: 'dialog-actions' }, actions);
const primary = { class: 'button primary' };
const search = (hint, label) => el('input', { type: 'search', placeholder: hint, 'aria-label': label });

export function showNew(ctx, page = false) {
  const input = el('input', { type: 'text', maxlength: '200', placeholder: '输入标题' });
  const route = el('input', { type: 'text', placeholder: '例如 journal' });
  const template = select([['', '空白'], ...Object.keys(ctx.info.templates)], '', '文章模板');
  dialog(page ? '新建独立页面' : '新建草稿', labeled('标题', input),
    page ? labeled('目录路径，可留空', route) : null, labeled('文章模板', template),
    foot(button('创建', run(async () => {
      const data = await api('create', { title: input.value, kind: page ? 'pages' : 'drafts',
        page: route.value.trim(), template: template.value });
      closeDialog();
      await ctx.open(data.id);
      await ctx.refresh();
      notice(page ? '独立页面已创建。' : '草稿已创建。');
    }), primary)));
  input.focus();
}

function showMarkdownUpload(ctx) {
  const input = el('input', { type: 'file', multiple: true,
    accept: '.md,.markdown,.mkd,.mkdn,.mdwn,.mdtxt,.mdtext,.mdown' });
  const progress = el('p', { role: 'status', class: 'muted' });
  const failures = el('ul', { hidden: true });
  const picker = el('div', { class: 'fields-grid' }, labeled('选择 Markdown 文件', input));
  const submit = button('上传到草稿箱', run(async () => {
    const files = [...input.files];
    if (!files.length) return;
    submit.disabled = input.disabled = true;
    failures.replaceChildren();
    failures.hidden = true;
    let opened;
    let succeeded = 0;
    try {
      for (const [index, file] of files.entries()) {
        progress.textContent = '正在上传 ' + (index + 1) + ' / ' + files.length;
        try {
          const draft = await api(query('document/import', { name: file.name }), file);
          opened ??= draft;
          succeeded++;
        } catch (error) {
          failures.append(el('li', {}, file.name + ' — ' + error.message));
          failures.hidden = false;
        }
      }
      if (succeeded) await ctx.refresh();
      progress.textContent = '已导入 ' + succeeded + ' 篇，失败 ' + (files.length - succeeded) + ' 篇。';
      if (succeeded === files.length && picker.isConnected && $('#dialog').open) {
        closeDialog();
        notice('已导入 ' + succeeded + ' 篇 Markdown 草稿。');
        await ctx.open(opened.id);
      }
    } finally {
      input.value = '';
      input.disabled = false;
    }
  }), primary);
  submit.disabled = true;
  input.onchange = () => { submit.disabled = input.files.length === 0; };
  dialog('上传 Markdown', el('p', { class: 'muted' }, '每篇最多 4 MiB，使用 UTF-8 编码。文件会存入本地草稿箱。'),
    picker, progress, failures, foot(submit));
}

export function chooseCode(ctx) {
  const language = select([['', '纯文本'], 'javascript', 'typescript', 'python', 'bash', 'powershell', 'json', 'yaml', 'html', 'css', 'sql'], '', '代码语言');
  dialog('代码块', labeled('语言', language), foot(button('插入', () => {
    ctx.format(['\n\x60\x60\x60' + language.value + '\n', '\n\x60\x60\x60\n', '']);
    closeDialog();
  }, primary)));
}

export function showMarkdownMenu(ctx) {
  const options = { number: '有序列表', task: '任务列表', table: '表格', image: '图片', math: '行内公式',
    mathBlock: '独立公式', spoiler: '剧透', ruby: '注音', note: '提示容器', collapse: '折叠内容', excerpt: '摘要分隔' };
  dialog('Markdown', el('div', { class: 'quick-links' }, Object.entries(options).map(([key, label]) =>
    button(label, () => { ctx.format(key); closeDialog(); }))));
}

function workbench(body, ctx) {
  body.append(heading('工作台', el('div', { class: 'quick-links' }, button('上传 Markdown', () => showMarkdownUpload(ctx)),
    button('新建草稿', () => showNew(ctx), primary))));
  const avatar = ctx.prefs.mio && ctx.info.avatar ? el('img', { src: mediaUrl(ctx.info.avatar), alt: '美緒' }) : null;
  const summary = ['posts', 'drafts', 'pages'].map(kind => ctx.all.filter(doc => doc.kind === kind).length);
  body.append(el('div', { class: 'welcome' }, avatar, el('div', {},
    el('h2', {}, ctx.info.author || 'ÉTHER Studio'),
    el('p', {}, summary[0] + ' 篇文章 · ' + summary[1] + ' 份草稿 · ' + summary[2] + ' 个页面'))));
  const list = el('div', {});
  for (const doc of ctx.all.filter(item => !['archive', 'trash'].includes(item.kind)).slice(0, 8)) {
    list.append(el('div', { class: 'document-row' }, button([doc.title, el('small', {}, doc.id)],
      run(() => ctx.open(doc.id)), { class: 'item-name' }), el('span', { class: 'muted' }, date(doc.modified))));
  }
  body.append(el('h2', {}, '最近修改'), list);
}

function collection(body, kind, ctx) {
  const title = titles[kind];
  body.append(heading(title, el('div', { class: 'quick-links' },
    ...(kind === 'pages' ? [button('新建页面', () => showNew(ctx, true), primary)] :
      kind === 'drafts' ? [button('新建草稿', () => showNew(ctx), primary)] : []),
    ['posts', 'drafts'].includes(kind) && button('上传 Markdown', () => showMarkdownUpload(ctx)),
    button('归档', run(() => ctx.navigate('archive'))), button('回收站', run(() => ctx.navigate('trash'))))));
  const categoryTerms = [...new Set(ctx.all.flatMap(item => item.categories))].sort();
  const tagTerms = [...new Set(ctx.all.flatMap(item => item.tags))].sort();
  const searchInput = search('搜索标题、路径或正文', '搜索文档');
  const sorting = select([['modified', '按更新时间'], ['created', '按创建时间']], 'modified', '文档排序');
  const category = select([['', '所有分类'], ...categoryTerms], '', '分类筛选');
  const tag = select([['', '所有标签'], ...tagTerms], '', '标签筛选');
  const list = el('div', {});
  const selection = new Map();
  const privateList = ['archive', 'trash'].includes(kind);
  const batch = select(privateList ? [['restore', '批量恢复']] : [['archive', '批量归档'], ['trash', '批量移入回收站']], '', '批量操作');
  batch.selectedIndex = 0;
  const batchButton = button('执行', run(async () => {
    if (!selection.size || !window.confirm(batch.selectedOptions[0].textContent + ' ' + selection.size + ' 个文档？')) return;
    let ok = 0;
    const errors = [];
    for (const item of selection.values()) {
      try { await ctx.transfer(item, batch.value, true); ok++; }
      catch (error) { errors.push(item.title + '：' + error.message); }
    }
    selection.clear();
    await ctx.navigate(kind);
    notice('完成 ' + ok + ' 项' + (errors.length ? '，失败 ' + errors.length + ' 项' : '') + '。');
    if (errors.length) dialog('批量操作结果', el('ul', {}, errors.map(error => el('li', {}, error))));
  }));
  batchButton.disabled = true;
  const checkAll = el('input', { type: 'checkbox', 'aria-label': '选择所有结果' });
  body.append(el('div', { class: 'filters' }, searchInput, category, tag, sorting),
    el('div', { class: 'filters' }, checkAll, batch, batchButton), list);
  let sequence = 0;
  let timer;
  let items = [];
  function draw() {
    const available = new Set(items.map(item => item.id));
    for (const id of selection.keys()) if (!available.has(id)) selection.delete(id);
    checkAll.checked = items.length > 0 && items.every(item => selection.has(item.id));
    checkAll.indeterminate = selection.size > 0 && !checkAll.checked;
    batchButton.disabled = selection.size === 0;
    if (!items.length) {
      list.replaceChildren(el('p', { class: 'muted' }, kind === 'drafts' ? '草稿箱里还没有符合条件的文稿。' : '没有符合条件的文档。'));
      return;
    }
    list.replaceChildren(...items.map(item => {
      const checkbox = el('input', { type: 'checkbox', checked: selection.has(item.id), 'aria-label': '选择 ' + item.title,
        change: () => {
          if (checkbox.checked) selection.set(item.id, item); else selection.delete(item.id);
          checkAll.checked = items.every(doc => selection.has(doc.id));
          checkAll.indeterminate = selection.size > 0 && !checkAll.checked;
          batchButton.disabled = !selection.size;
        } });
      const actions = privateList ? [['恢复', 'restore']] : [['归档', 'archive'], ['回收', 'trash']];
      return el('div', { class: 'document-row' }, checkbox,
        button([item.title, el('small', {}, item.id + (item.warning ? ' · ' + item.warning : ''))],
          run(() => ctx.open(item.id)), { class: 'item-name' }),
        el('div', { class: 'row-actions' },
          !privateList && button('复制', run(async () => {
            const copy = await api('create', { id: item.id, title: item.title + '（副本）' });
            await ctx.open(copy.id);
            await ctx.refresh();
            notice('已复制为草稿。');
          })),
          actions.map(([label, action]) => button(label, run(async () => {
            if (await ctx.transfer(item, action)) await ctx.navigate(kind);
          })))));
    }));
  }
  checkAll.onchange = () => {
    selection.clear();
    if (checkAll.checked) for (const item of items) selection.set(item.id, item);
    draw();
  };
  const update = run(async () => {
    const stamp = ++sequence;
    const params = { query: searchInput.value, sort: sorting.value, tag: tag.value, category: category.value };
    if (kind !== 'taxonomy') params.kind = kind;
    const results = await api(query('content', params));
    if (!ctx.current() || stamp !== sequence) return;
    items = results.filter(item => kind !== 'taxonomy' || ['posts', 'drafts', 'pages'].includes(item.kind));
    draw();
  });
  searchInput.oninput = () => { clearTimeout(timer); timer = setTimeout(update, 140); };
  for (const control of [category, tag, sorting]) control.onchange = update;
  return update();
}

function formatBytes(value) { return value > 1024 * 1024 ? (value / (1024 * 1024)).toFixed(2) + ' MB' : Math.ceil(value / 1024) + ' KB'; }
function markdownFor(item, alt) {
  const label = (alt || item.name).replace(/([\\[\]])/g, '\\$1');
  const url = item.url.replace(/[()]/g, value => value === '(' ? '%28' : '%29');
  return (item.type.startsWith('image/') ? '!' : '') + '[' + label + '](' + url + ')';
}
async function convert(file, format, quality, width) {
  const image = await createImageBitmap(file);
  try {
    const ratio = Math.min(1, width / image.width);
    const canvas = el('canvas', { width: Math.round(image.width * ratio), height: Math.round(image.height * ratio) });
    const drawing = canvas.getContext('2d');
    if (format === 'image/jpeg') { drawing.fillStyle = '#fff'; drawing.fillRect(0, 0, canvas.width, canvas.height); }
    drawing.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob(blob =>
      blob && blob.type === format ? resolve(blob) : reject(new Error('浏览器无法生成所选格式。')), format, quality));
  } finally { image.close(); }
}
async function library(body, ctx) {
  body.append(heading('素材库'));
  const group = select([['', '所有分类'], ...ctx.info.groups], '', '筛选素材分类');
  const filter = search('搜索文件名或 Alt 文本', '搜索素材');
  const uploadGroup = select(ctx.info.groups.filter(value => value !== 'Mio'), 'Illustrations', '上传分类');
  const fileInput = el('input', { type: 'file', multiple: true, 'aria-label': '选择素材文件',
    accept: 'image/png,image/jpeg,image/webp,image/gif,audio/mpeg,audio/wav,audio/ogg,application/pdf' });
  const list = el('div', { class: 'media-grid' });
  const drop = el('div', { class: 'drop-area' }, el('span', {}, '拖放到站点公开素材目录'), uploadGroup, fileInput);
  body.append(el('div', { class: 'filters' }, filter, group), drop, list);
  let items = await api('media');
  if (!ctx.current()) return;
  const send = (file, name, category) => api(query('media/upload', { name, category }), file);
  async function uploads(files) {
    if (!files.length) return;
    const outcomes = [];
    for (const file of files) {
      try {
        const result = await send(file, file.name, uploadGroup.value);
        outcomes.push(result.duplicate ? '已有 ' + result.item.name : '已上传 ' + result.item.name);
      } catch (error) { outcomes.push(file.name + '：' + error.message); }
    }
    notice(outcomes.join('；'));
    items = await api('media');
    draw();
  }
  drop.ondragover = event => { event.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = run(async event => {
    event.preventDefault();
    drop.classList.remove('over');
    await uploads([...event.dataTransfer.files]);
  });
  fileInput.onchange = run(async () => { await uploads([...fileInput.files]); fileInput.value = ''; });
  function convertDialog(item) {
    const format = select([['image/webp', 'WebP'], ['image/jpeg', 'JPEG'], ['image/png', 'PNG']], 'image/webp', '格式');
    const quality = el('input', { type: 'number', min: 10, max: 100, value: 82 });
    const width = el('input', { type: 'number', min: 32, max: 8192, value: 1600 });
    dialog('生成压缩副本', labeled('目标格式', format), labeled('质量 10–100，PNG 忽略此项', quality), labeled('最大宽度', width),
      foot(button('生成并保存', run(async () => {
        if (!quality.checkValidity() || !width.checkValidity()) throw new Error('质量或尺寸超出范围。');
        const original = await (await fetch(mediaUrl(item.id))).blob();
        const blob = await convert(original, format.value, Number(quality.value) / 100, Number(width.value));
        const result = await send(blob, item.name.replace(/\.[^.]+$/, '') + '-optimized', uploadGroup.value);
        closeDialog();
        items = await api('media');
        draw();
        notice((result.duplicate ? '已有同内容文件 · ' : '压缩副本已保存 · ') + result.item.name);
      }), primary)));
  }
  function inspect(item) {
    const alt = el('input', { type: 'text', maxlength: 500, value: item.alt });
    const name = el('input', { type: 'text', maxlength: 104, value: item.name });
    const image = item.type.startsWith('image/');
    const source = mediaUrl(item.id);
    const preview = image ? el('img', { src: source, alt: item.alt, class: 'dialog-media' }) :
      item.type.startsWith('audio/') ? el('audio', { src: source, controls: true, preload: 'none' }) :
        el('a', { href: source, download: item.name }, '下载附件');
    const dimensions = el('p', { class: 'muted' }, formatBytes(item.size));
    if (image) preview.onload = () => { dimensions.textContent += ' · ' + preview.naturalWidth + ' × ' + preview.naturalHeight; };
    const references = el('p', { class: 'muted' });
    const effect = (action, params, message) => run(async () => {
      if (message && !window.confirm(message)) return;
      const result = await api('media/update', { id: item.id, action, confirm: item.id,
        activeReferences: ctx.activeText, ...params() });
      items = await api('media');
      draw();
      closeDialog();
      if (result.id && action === 'alt') notice('Alt 文本已保存。');
    });
    dialog(item.name, preview, dimensions, labeled('Alt 文本', alt), item.managed && labeled('新文件名', name), references,
      foot(button('检查引用', run(async () => {
        const result = await api(query('references', { id: item.id }));
        references.textContent = result.join('、') || '已保存的内容中未发现引用。';
      })),
      button('保存 Alt', effect('alt', () => ({ alt: alt.value }))),
      image && button('压缩 / 转换', () => convertDialog(item)),
      item.managed && button('重命名', effect('rename', () => ({ name: name.value }), '确认重命名此素材？')),
      item.managed && button('移入回收站', effect('trash', () => ({}), '确认将未引用的素材移入回收站？')),
      button('插入 Markdown', () => { ctx.insert(markdownFor(item, alt.value)); closeDialog(); }, primary)));
  }
  function draw() {
    const match = filter.value.toLowerCase();
    const results = items.filter(item => (!group.value || item.category === group.value) &&
      (item.name + ' ' + item.alt).toLowerCase().includes(match));
    list.replaceChildren(...results.map(item => {
      const picture = item.type.startsWith('image/') ? el('img', { src: mediaUrl(item.id), alt: item.alt, loading: 'lazy' }) : item.type.split('/')[1].toUpperCase();
      const details = el('span', { class: 'muted' }, item.category + ' · ' + formatBytes(item.size));
      if (picture instanceof HTMLImageElement) picture.onload = () => {
        details.textContent += ' · ' + picture.naturalWidth + '×' + picture.naturalHeight;
      };
      const open = button(picture, () => inspect(item), { class: 'media-visual' });
      open.setAttribute('aria-label', '查看 ' + item.name);
      return el('article', { class: 'media-item' }, open,
        el('div', { class: 'media-info' }, el('strong', {}, item.name), details));
    }), ...(results.length ? [] : [el('p', { class: 'muted' }, '没有匹配的素材。')]));
  }
  filter.oninput = draw;
  group.onchange = draw;
  draw();
}

async function history(body, ctx) {
  body.append(heading('版本历史'));
  const selector = select([['', '选择文档'], ...ctx.all.map(doc => [doc.id, doc.title + ' · ' + doc.id])], ctx.active?.doc.id, '选择历史文档');
  const list = el('div', {});
  body.append(selector, list);
  const update = run(async () => {
    const id = selector.value;
    if (!id) return list.replaceChildren(el('p', { class: 'muted' }, '选择文档以查看保存前的版本。'));
    const versions = await api(query('versions', { id }));
    if (!ctx.current() || selector.value !== id) return;
    list.replaceChildren(...versions.map(item => el('div', { class: 'version-row' },
      el('div', {}, el('strong', {}, date(item.date)), el('small', {}, item.reason)),
      button('查看差异', run(async () => {
        const entry = await api(query('versions', { id, version: item.version }));
        dialog('版本差异', el('p', {}, '比较当前磁盘版本与 ' + date(item.date) + ' 的快照。'),
          ctx.diffView(entry.changes), foot(button('查看原文', () => dialog('版本原文', el('pre', { class: 'raw' }, entry.text))),
            button('恢复此版本', run(async () => {
              if (!window.confirm('确认恢复？Studio 会先留存当前磁盘版本。')) return;
              if (ctx.dirty()) throw new Error('请先保存已打开的未保存编辑。');
              const current = await api(query('document', { id }));
              const restored = await api('restore', { id, revision: current.revision, version: item.version, confirm: item.version });
              closeDialog();
              await ctx.changeDocument(restored);
              await ctx.refresh();
              notice('历史版本已恢复。');
            }), primary)));
      })))), ...(versions.length ? [] : [el('p', { class: 'muted' }, '尚无版本。修改文件时会保留保存前的快照。')]));
  });
  selector.onchange = update;
  return update();
}

async function buildPage(body, ctx) {
  body.append(heading('构建与部署'));
  const status = el('p', { role: 'status' });
  const log = el('pre', { class: 'log', tabindex: 0 });
  const preview = el('a', { class: 'button', target: '_blank', rel: 'noopener noreferrer', hidden: true }, '打开本地站点');
  let timeout;
  const update = run(async () => {
    if (!ctx.current()) return;
    const operation = await api('operations');
    if (!ctx.current()) return;
    const labels = { idle: '等待操作', running: '正在执行', success: '成功', failed: '失败' };
    status.textContent = (operation.action === 'build' ? '本地构建 · ' : operation.action === 'deploy' ? '正式部署 · ' : '') + labels[operation.state];
    if (operation.log !== log.textContent) {
      const bottom = log.scrollHeight - log.scrollTop - log.clientHeight < 20;
      log.textContent = operation.log;
      if (bottom) log.scrollTop = log.scrollHeight;
    }
    preview.hidden = !operation.preview;
    if (operation.preview) preview.href = operation.preview;
    start.disabled = review.disabled = operation.state === 'running';
    clearTimeout(timeout);
    if (operation.state === 'running') timeout = setTimeout(update, 900);
  });
  const start = button('构建站点', run(async () => {
    if (ctx.dirty()) throw new Error('请先保存打开的文稿。');
    await api('build', {});
    await update();
  }), primary);
  const review = button('部署前检查', run(async () => {
    if (ctx.dirty()) throw new Error('请先保存打开的文稿。');
    const result = await api('review', {});
    const acknowledgement = el('input', { type: 'text', placeholder: '输入「部署站点」' });
    const files = el('div', { class: 'diff' }, result.changed.map(file => el('div', { class: 'git-row' }, file.status + ' ', file.name)));
    const begin = button('确认正式部署', run(async () => {
      await api('deploy', { token: result.token, consent: acknowledgement.value });
      closeDialog();
      await update();
    }), primary);
    begin.disabled = true;
    acknowledgement.oninput = () => { begin.disabled = acknowledgement.value !== '部署站点'; };
    dialog('部署前检查', el('p', {}, '当前分支 ' + result.branch + ' · 发布目标 ' + (result.target || '未配置')),
      el('p', {}, result.built ? '工作区与最近成功构建一致。' : '工作区发生过变化，需要成功构建当前版本。'),
      el('pre', { class: 'log' }, result.log), result.changed.length ? files : el('p', {}, 'Git 工作区无待提交文件。'),
      result.eligible && el('p', { class: 'warning' }, '确认后将提交全部 Git 未忽略的修改、推送源码备份，并替换远端静态分支。首次部署可能切换本地源码分支。'),
      result.eligible && labeled('确认范围后键入操作名称', acknowledgement), result.eligible && foot(begin));
  }));
  body.append(el('div', { class: 'quick-links' }, start, preview, review), status, log);
  return update();
}

async function mcpPage(body, ctx) {
  const status = el('p', { role: 'status' });
  const approvals = el('div', {});
  const recent = el('div', {});
  const capabilityList = el('div', {});
  const labels = { pending: '待确认', expired: '已过期', executing: '执行中', completed: '已完成',
    rejected: '已拒绝', failed: '失败', ok: '已完成', started: '开始' };
  const permissions = { read: '读取', write: '本地写入', build: '本地构建',
    approval: '人工确认', 'write / approval': '本地写入 / 重命名需确认' };
  function diffButton(changes) {
    return changes && button('查看差异', run(async () => {
      const result = await api(query('mcp/diff', changes));
      dialog('版本差异', el('p', {}, changes.id),
        result.truncated ? el('p', { class: 'warning' }, '差异过大，请在版本历史中分段核对。') : ctx.diffView(result.changes));
    }));
  }
  function confirmRequest(item) {
    const publishing = item.tool === 'publish_site';
    const phrase = '确认 ' + item.requestId.slice(0, 8);
    const input = publishing ? null : el('input', { type: 'text', placeholder: phrase });
    const progress = el('p', { role: 'status' });
    const finish = decision => run(async () => {
      allow.disabled = reject.disabled = true;
      progress.textContent = '正在处理…';
      try {
        const confirmation = decision === 'approve' ? (publishing ? true : input.value) : undefined;
        const result = await api('mcp/decision', { requestId: item.requestId, decision, confirmation });
        closeDialog();
        notice(labels[result.status] + (result.error ? ' · ' + result.error : ''));
        await refresh();
      } finally {
        reject.disabled = false;
        allow.disabled = !publishing && input.value !== phrase;
      }
    });
    const allow = button(publishing ? '确认发布' : '确认执行', finish('approve'), primary);
    const reject = button('拒绝请求', finish('reject'));
    allow.disabled = !publishing;
    if (input) input.oninput = () => { allow.disabled = input.value !== phrase; };
    const info = item.preview;
    const details = [
      info.title, info.branch && ('源码分支 ' + info.branch), info.target && ('发布目标 ' + info.target)
    ].filter(Boolean).join(' · ');
    // Load the difference into the approval dialog so review does not close the approval form.
    const difference = el('div', {});
    const showDiff = info.changes && button('查看差异', run(async () => {
      const result = await api(query('mcp/diff', info.changes));
      difference.replaceChildren(result.truncated ? el('p', {}, '差异过大，请使用版本历史核对。') : ctx.diffView(result.changes));
    }));
    dialog(publishing ? '审核站点发布' : '确认 MCP 请求',
      el('p', {}, publishing ? details : item.tool + (details ? ' · ' + details : '')),
      publishing && el('p', { class: 'warning' }, '确认后将备份下列 ' + info.files.length + ' 个文件的改动，并更新公开站点。'),
      el('ul', { class: 'diff' }, info.files.map(file => el('li', {}, file))),
      info.references?.length ? el('p', {}, '当前引用 · ' + info.references.join('、')) : null,
      showDiff, difference, input && labeled('键入「' + phrase + '」', input), progress, foot(reject, allow));
  }
  async function refresh() {
    const data = await api('mcp');
    if (!ctx.current()) return;
    status.textContent = (data.instances ? '已连接 · ' + data.instances + ' 个本地会话' : '等待 Codex 连接') + ' · ' + data.tools.length + ' 个工具';
    approvals.replaceChildren(...data.approvals.slice(0, 25).map(item => el('div', { class: 'version-row' },
      el('div', {}, el('strong', {}, item.tool + ' · ' + labels[item.status]),
        el('small', {}, item.error || (item.preview.files || []).join('、') || item.requestId)),
      item.status === 'pending' && button('核对请求', () => confirmRequest(item)))),
    ...(data.approvals.length ? [] : [el('p', { class: 'muted' }, '暂无审批请求。')]));
    recent.replaceChildren(...data.recent.map(item => el('div', { class: 'version-row' },
      el('div', {}, el('strong', {}, (item.source === 'codex' ? 'Codex' : '人工') + ' · ' + item.tool),
        el('small', {}, date(item.at) + ' · ' + (labels[item.outcome] || item.outcome)),
        item.files.length ? el('small', {}, item.files.join('、')) : null), diffButton(item.changes))),
    ...(data.recent.length ? [] : [el('p', { class: 'muted' }, '暂无操作。')]));
    capabilityList.replaceChildren(...data.tools.map(tool => el('div', { class: 'version-row' },
      el('div', {}, el('strong', {}, tool.name + ' · ' + permissions[tool.permission]),
        el('small', {}, tool.description)))));
  }
  const capabilities = el('details', {}, el('summary', {}, '已注册工具与权限'), capabilityList);
  body.append(heading('Codex / MCP', button('刷新', run(refresh))), status,
    el('p', { class: 'muted' }, 'Codex 通过本地 stdio 启动服务。关闭连接可停止 MCP；Studio 可继续独立使用。'),
    el('h2', {}, '审批请求'), approvals, el('h2', {}, '最近操作'), recent, capabilities);
  await refresh();
}

export function writingSettings(ctx) {
  const form = el('div', { class: 'fields-grid' });
  for (const [key, label, min, max, step] of [['size', '正文字号', 11, 28, 1], ['leading', '正文行高', 1.2, 2.6, 0.05],
    ['width', '专注正文宽度', 420, 1300, 20]]) {
    const control = el('input', { type: 'range', min, max, step, value: ctx.prefs[key] });
    const value = el('output', {}, String(ctx.prefs[key]));
    control.oninput = () => { ctx.prefs[key] = Number(control.value); value.value = control.value; ctx.applyPreferences(); };
    form.append(labeled(label, el('div', { class: 'row-actions' }, control, value)));
  }
  return form;
}

function settings(body, ctx) {
  body.append(heading('系统设置'));
  const settings = el('div', { class: 'fields-grid' });
  for (const [key, label] of [['autosave', '自动保存'], ['lines', '显示行号'], ['mio', '显示美緒'], ['sync', '同步预览滚动']]) {
    const box = el('input', { type: 'checkbox', checked: ctx.prefs[key], change: () => {
      ctx.prefs[key] = box.checked;
      ctx.applyPreferences();
      if (key === 'autosave') ctx.reschedule();
    } });
    settings.append(el('label', { class: 'row-actions' }, box, label));
  }
  const theme = select([['same', '跟随工作区'], ['light', 'Light'], ['dark', 'Nuit']], ctx.prefs.previewTheme, '预览主题');
  theme.onchange = () => { ctx.prefs.previewTheme = theme.value; ctx.applyPreferences(); };
  settings.append(labeled('预览主题', theme));
  const choice = select([], '', '选择模板');
  const name = el('input', { type: 'text', maxlength: 40 });
  const text = el('textarea', { class: 'raw', rows: 10, 'aria-label': '模板 Markdown 正文' });
  function load(selected) {
    const names = [['', '新建模板'], ...Object.keys(ctx.info.templates)];
    choice.replaceChildren(...names.map(item => {
      const [value, label] = Array.isArray(item) ? item : [item, item];
      return el('option', { value }, label);
    }));
    choice.value = selected || '';
    choice.onchange = () => load(choice.value);
    name.value = choice.value;
    text.value = ctx.info.templates[choice.value] ?? '';
    remove.disabled = !choice.value;
  }
  const remove = button('删除模板', run(async () => {
    if (!choice.value || !window.confirm('删除所选模板？')) return;
    const values = { ...ctx.info.templates };
    delete values[choice.value];
    ctx.info.templates = await api('templates', values);
    load('');
    notice('模板已删除。');
  }));
  const saveTemplate = button('保存模板', run(async () => {
    const key = name.value.trim();
    if (!key) throw new Error('请填写模板名称。');
    if (key !== choice.value && Object.hasOwn(ctx.info.templates, key)) throw new Error('已有同名模板。');
    const values = { ...ctx.info.templates, [key]: text.value };
    if (choice.value && choice.value !== key) delete values[choice.value];
    ctx.info.templates = await api('templates', values);
    load(key);
    notice('模板已保存。');
  }), primary);
  load(Object.keys(ctx.info.templates)[0]);
  body.append(settings, writingSettings(ctx), el('hr'), el('h2', {}, '文章模板'),
    el('div', { class: 'filters' }, choice, labeled('模板名称', name)),
    text, el('div', { class: 'row-actions' }, saveTemplate, remove));
}

export async function showManager(name, target, ctx) {
  const body = el('div', { class: 'manager-inner' });
  target.replaceChildren(body);
  const pages = { workbench, media: library, history, build: buildPage, mcp: mcpPage, settings };
  if (Object.hasOwn(pages, name)) return pages[name](body, ctx);
  return collection(body, name, ctx);
}
