# ÉTHER Studio 项目调查

2026-11-26 · ÉTHER · Natsuki / 夏樹

| 调查范围 | 当前实现与 Studio 决策 |
| --- | --- |
| 品牌与页面 | `scripts/shokax-site.js`、`source/ether/theme.css`、`source/ether/site.js` 实现了 ÉTHER 的首页、阅读页、文学书架、关于页、404、导航和搜索。Studio 的界面基于 ÉTHER 的字标、字号、双色背景和阅读排版。ShokaX 0.5.4 保留为 Hexo 的生成与渲染基础。 |
| 设计令牌 | 直接加载 `source/ether/theme.css`。Light 使用 `#FAFBFD`、`#414D60`、`#C4D9ED`，Nuit 使用 `#141C2C`、`#1D283B`、`#A8C8E8`。沿用 `data-theme="dark"`、衬线字标和无衬线中文阅读字体。Studio 的编辑器、工具栏和网格独立实现。 |
| 美緒 | `source/_data/visuals.json` 及 `docs/ether/mio-v1/` 记录使用许可与正式资产。使用已批准的 M01 头像，通过索引定位。`source/assets/ether/` 由 Hexo 排除，正式网站只生成索引明确批准的资源。 |
| 真文档 | `source/_posts/` 有 `hello-world.md` 与 `My-New-Post.md`。本次调查未发现现有草稿。`source/about/index.md`、`source/literature/index.md` 和 `source/404.md` 是独立页。草稿目录 `source/_drafts/` 由 Git 忽略。 |
| 元数据 | 实际文章使用 `title`、`date`、`tags`。独立页另用 `type`、`permalink`、`comments`。站点脚本读取 `ether_work` 和 `chapter`，ShokaX 使用 `cover`、`sticky` 等字段。Hexo 同时支持带或不带起始分隔符的 Front Matter 及 JSON 分隔格式。常规正文编辑保存原始头部，可视化修改仅更新编辑过的字段。 |
| Markdown | `hexo-renderer-aether@0.0.6` 注册了 Markdown 渲染。已安装实现包含 Shiki、KaTeX、任务列表、扩展表格、容器、剧透、注音和目录。ShokaX 布局包含 Mermaid 入口，现有文章未出现 Mermaid，需验证生成端支持。实时预览和整站预览分别覆盖正文和完整 Hexo 布局。 |
| 旧编辑器 | `tools/editor/` 通过 `editor.cmd` 或 `npm run editor` 启动。它有站点设置、已有文章、保存草稿和提交文章，保存已发布文章后会重新构建。改标题时会重新序列化头部，它也缺少历史、素材管理和多标签。保留入口与旧代码，Studio 使用独立目录及端口，并与旧工具共用项目锁。 |
| Git 与发布 | 当前源码工作区在 `gh-pages`，含作者尚未提交的前台与工具修改。`tools/deploy.cjs` 会提交全部未忽略修改，先做源码远程备份，再调用 Hexo 发布静态分支。首次可能切到 `codex/blog-source`。Studio 提供本地预览、预检和 Git 状态。调用原发布脚本必须由作者审核当前范围并明确确认。 |

实施顺序为文章读取与保真保存、内容和素材管理、快照与恢复、界面整合、Hexo 构建、验收。Studio 采用本机 Node 服务和原生 Web 界面，正文编辑使用 CodeMirror 6，避免将 Studio 文件放入公开 `source/`。历史、设置、回收文件和本机预览输出保存在 Git 忽略目录。现有文章与前台入口沿用原路径。

调查期间运行了旧编辑器和部署测试，13 项通过。部署测试使用临时本地 Git 仓库。
