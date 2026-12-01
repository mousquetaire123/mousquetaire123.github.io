'use strict';

const { z } = require('zod');
const { fail, documentLimit } = require('../files.cjs');
const { fields } = require('../frontmatter.cjs');
const { stages } = require('../literature.cjs');

const title = z.string().trim().min(1).max(200).regex(/^[^\r\n]+$/);
const id = z.string().min(1).max(360);
const workId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(48);
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const version = z.string().regex(/^\d{13}-[a-f0-9-]{36}$/);
const markdown = z.string().max(documentLimit);
const number = z.number().int().min(0).max(100000);
const stage = z.enum(stages);
const epigraph = z.string().max(65536);
const kind = z.enum(['posts', 'drafts', 'pages', 'archive', 'trash']);
const filters = { kind: kind.optional(), category: z.string().optional(), tag: z.string().optional(),
  offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(100).default(30) };
const chapterInfo = { number, title, stage, epigraph: epigraph.optional(), sha256: revision };
const chapterInput = z.union([
  z.strictObject({ ...chapterInfo, file: id }),
  z.strictObject({ ...chapterInfo, markdown })
]);
const metadata = z.strictObject(Object.fromEntries(Object.entries(fields)
  .filter(([key]) => !['ether_work', 'chapter', 'ether_stage', 'epigraph', 'published'].includes(key))
  .map(([key, type]) => [key, (type === 'boolean' ? z.boolean() : type === 'number' ? z.number() :
    type === 'list' ? z.array(z.string()).max(100) : z.string().max(100000)).nullable().optional()])));
const docRef = { id, revision };
const orderArgs = { workId, stage: stage.optional() };
const paged = (values, { offset, limit }) => ({ total: values.length, items: values.slice(offset, offset + limit) });

function tools(service, control) {
  const { docs, media, operations } = service;
  const novel = control.literature;
  function current(a) {
    const document = docs.get(a.id);
    if (document.revision !== a.revision) throw fail('文档已修改，请重新读取并提交当前修订。', 409);
    return document;
  }
  const definitions = {};
  function register(name, description, permission, shape, run) {
    definitions[name] = { description, permission, inputSchema: z.strictObject(shape), run };
  }
  register('list_posts', '列出文稿及修订号，可按类型、分类和标签筛选。', 'read', filters,
    a => paged(docs.index(a), a));
  register('read_post', '按文稿 ID 读取正文、Front Matter 与 SHA-256 修订。', 'read', { id }, a => docs.get(a.id));
  register('search_posts', '在文稿标题、路径、正文和元数据内搜索。', 'read', { ...filters, query: z.string().trim().min(1).max(500) },
    a => paged(docs.index(a), a));
  register('create_draft', '新建本地 Hexo 草稿，可同时提供正文。', 'write', { title, markdown: markdown.optional() }, a => docs.create(a));
  register('update_post', '使用当前修订保存 Markdown 正文，原文进入版本历史。', 'write',
    { ...docRef, markdown }, a => docs.save(a));
  register('update_metadata', '使用当前修订更新文章元数据。章节字段通过 update_chapter_metadata 修改。', 'write',
    { ...docRef, fields: metadata }, a => docs.save(a));
  register('delete_post', '申请把文稿移入 Studio 可恢复回收站。须由作者在 Studio 确认。', 'approval', docRef, a => {
    const doc = current(a);
    if (['trash', 'archive'].includes(doc.kind)) throw fail('此文稿已在回收站或归档区。', 409);
    return control.request('delete_post', a, { title: doc.title, files: [doc.id], revision: doc.revision });
  });
  register('list_novels', '列出 ÉTHER 书架修订、作品、章节顺序及稿件阶段。', 'read', {}, novel.shelf);
  register('update_novel_covers', '按书架和素材修订批量设置已登记书架作品的封面，保存旧索引快照。', 'write', {
    revision,
    covers: z.array(z.strictObject({ workId, assetId: id, assetRevision: revision })).min(1).max(20)
  }, a => novel.setCovers(a, ({ assetId, assetRevision }) => {
    const asset = media.entry(assetId);
    if (asset.id !== assetId || !/^(images|ether)\//.test(assetId) || !/^image\/(jpeg|png|webp|gif)$/.test(asset.type)) {
      throw fail('请选择可公开读取的图片素材。', 422);
    }
    if (control.fingerprintAsset(assetId) !== assetRevision) throw fail('封面素材已修改，请重新读取。', 409);
  }));
  register('read_chapter', '读取指定作品章号与可选稿件阶段，返回不改写的正文及正文 SHA-256。', 'read',
    { ...orderArgs, number }, novel.readChapter);
  register('import_novel', '登记本地作品，可同批导入章节。章名、阶段、题记及正文校验均显式提供。', 'write',
    { id: workId, title, alternate: title.optional(), startChapter: number.default(1), chapters: z.array(chapterInput).max(40).default([]) },
    novel.importNovel);
  register('import_chapters', '校验并批量新增章节，单章冲突会阻止整批写入。', 'write',
    { workId, chapters: z.array(chapterInput).min(1).max(40) }, novel.importChapters);
  register('update_chapter_metadata', '按修订修改章名、章号、阶段或题记，保留正文。', 'write',
    { ...docRef, title: title.optional(), number: number.optional(), stage: stage.optional(), epigraph: epigraph.optional() },
    novel.updateChapter);
  register('validate_chapter_order', '检查指定稿件阶段的缺号、重复及非法章号。', 'read', orderArgs, novel.order);
  register('generate_novel_index', '生成作品目录 Markdown 和顺序检查结果，不写入公开站点。', 'read', orderArgs, novel.generateIndex);
  register('stage_reading_pages', '按已核对修订将用户授权的作品复制为待审核的 Hexo 阅读页。保留本地原稿，不执行部署。', 'write', {
    works: z.array(z.strictObject({ workId, revisions: z.array(z.strictObject(docRef)).min(1).max(1000) })).min(1).max(20)
  }, novel.stageReadingPages);
  register('list_assets', '列出素材和 Alt，可按分类筛选，指定 ID 可读取用于更新的 SHA-256。', 'read',
    { id: id.optional(), category: z.string().optional(), limit: filters.limit, offset: filters.offset }, a => {
      const rows = media.list().filter(item => (!a.id || item.id === a.id) && (!a.category || item.category === a.category));
      if (a.id && !rows.length) throw fail('素材不存在。', 404);
      return paged(a.id ? rows.map(item => ({ ...item, revision: control.fingerprintAsset(item.id) })) : rows, a);
    });
  register('import_asset', '从授权导入目录导入经类型验证的素材。', 'write',
    { file: id, category: z.enum(media.groups.filter(value => value !== 'Mio')), name: z.string().min(1).max(120).optional() }, a => {
      const bytes = control.readImport(a.file, 20 * 1024 * 1024);
      const result = media.upload({ bytes, category: a.category, name: a.name ?? a.file.split('/').at(-1) });
      return { ...result, files: result.duplicate ? [] : [result.item.id], revision: control.fingerprintAsset(result.item.id) };
    });
  register('update_asset', '更新 Alt，或申请重命名素材。重命名须在 Studio 确认并通过引用检查。', 'write / approval',
    { ...docRef, alt: z.string().max(500).optional(), expectedAlt: z.string().max(500).optional(), name: z.string().min(1).max(120).optional() }, a => {
      if ((a.alt === undefined) === (a.name === undefined)) throw fail('请为一次更新提供 alt 或 name。');
      if (a.alt !== undefined) {
        if (a.expectedAlt === undefined) throw fail('更新 Alt 需提供读取时的 expectedAlt。', 428);
        return media.update({ ...a, action: 'alt' });
      }
      if (control.fingerprintAsset(a.id) !== a.revision) throw fail('素材已变化，请重新读取。', 409);
      if (!media.entry(a.id).managed) throw fail('此素材由前台资源流程管理。', 403);
      return control.request('update_asset', a, { title: a.name, files: [a.id], references: media.references(a.id) });
    });
  register('find_unused_assets', '列出扫描范围内未发现引用的 Studio 管理素材。需人工核对动态引用。', 'read',
    { limit: filters.limit, offset: filters.offset }, a => paged(media.list().filter(item => item.managed && !media.references(item.id).length), a));
  register('list_versions', '列出文稿历史快照的版本号与文件修订。', 'read', { id }, a => ({ items: docs.versions(a.id) }));
  const compareRef = z.union([z.literal('current'), revision, version]);
  register('compare_versions', '对比两次快照或当前文稿，返回行级差异。', 'read',
    { id, from: compareRef, to: compareRef.default('current') }, a => service.compare(a.id, a.from, a.to));
  register('restore_version', '申请恢复指定版本。需要作者确认，恢复前保留当前版本。', 'approval',
    { ...docRef, version }, a => {
      const doc = current(a);
      const previous = docs.versions(a.id, a.version);
      return control.request('restore_version', a, { title: doc.title, files: [doc.id],
        changes: { id: a.id, from: a.revision, to: previous.revision } });
    });
  register('get_site_status', '查看当前博客构建、Git 变更和 MCP 审批状态。', 'read', {}, () => {
    const { log, ...build } = operations.status();
    return { title: service.config.title, author: service.config.author, build, workspace: operations.workspace(),
      approvals: control.decisions().slice(0, 30) };
  });
  register('validate_content', '检查文稿头部解析错误及作品章节顺序。', 'read', { id: id.optional() }, a => {
    const documents = a.id ? [docs.get(a.id)] : docs.index();
    const issues = documents.filter(doc => doc.warning).map(doc => ({ id: doc.id, message: doc.warning }));
    if (!a.id) for (const work of novel.list()) {
      for (const value of stages) if (work.chapters.some(item => item.stage === value)) {
        const sequence = novel.order({ workId: work.id, stage: value });
        if (!sequence.valid) issues.push({ workId: work.id, stage: value, gaps: sequence.gaps,
          duplicates: sequence.duplicates, invalid: sequence.invalid });
      }
    }
    return { valid: !issues.length, checked: documents.length, issues };
  });
  register('preview_site', '启动仅限本机的静态预览，默认重新构建。返回可打开的 URL。', 'build',
    { rebuild: z.boolean().default(true) }, async a => {
      if (a.rebuild || !operations.output()) await operations.buildAndWait();
      const url = await service.startPreview();
      return { url, lastBuild: operations.status().lastBuild };
    });
  register('build_site', '执行真实 Hexo 本地构建并等待成功或失败。', 'build', {}, async () => {
    const { log, ...status } = await operations.buildAndWait();
    return { ...status, log: log.slice(-4000) };
  });
  register('publish_site', '生成正式部署审批请求。作者须在 Studio 核对变更并确认。', 'approval', {}, () => {
    const workspace = operations.workspace();
    return control.request('publish_site', { fingerprint: workspace.fingerprint }, { branch: workspace.branch,
      target: workspace.target, files: workspace.changed.map(file => file.name) });
  });
  return definitions;
}

function catalog(definitions) {
  return Object.entries(definitions).map(([name, tool]) => ({
    name, description: tool.description, permission: tool.permission
  }));
}

module.exports = { tools, catalog };
