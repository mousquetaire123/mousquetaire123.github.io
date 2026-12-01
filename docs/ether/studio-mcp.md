# ÉTHER Studio MCP 使用与安全说明

夏樹ナツキ · ÉTHER · 以太

ÉTHER Studio MCP 通过本机 stdio 接收 Codex 工具调用。MCP 与 Studio 共用内容、素材、版本比较和构建服务。工具按文稿 ID 操作现有 Hexo 文件，保留 Studio 的修订号、版本快照与项目写入锁。

## 安装与连接

1. 在项目根目录运行 `npm ci`。需要 Node.js 20.19 或更高版本。
2. 把 [Codex 配置片段](../../tools/studio/mcp/codex.config.toml) 合并到用户的 `~/.codex/config.toml`。项目工作区允许写入 `.codex/` 时，也可以放入项目级 `.codex/config.toml`。更换工作区后，更新其中的 `args` 和 `cwd`。
3. 重新打开该项目的 Codex 聊天。Codex 在建立连接时启动 stdio 服务。可用 `codex mcp get ether_studio` 检查配置。
4. 用 `npm run studio` 启动 Studio，在左侧打开「Codex / MCP」。这里可查看连接状态、工具、权限、操作记录和审批。结束 Codex 连接会停止对应的 stdio 实例和它提供的预览。

Codex 的配置格式和项目信任范围见 [Codex MCP 指南](https://developers.openai.com/codex/mcp)。stdio 行协议由 [官方 MCP TypeScript SDK](https://ts.sdk.modelcontextprotocol.io/server) 提供。

## 工具约定

所有工具提供 JSON Schema。完成返回 `{status:"ok",data:{…}}`，等待作者审批返回 `{status:"pending",data:{requestId,expires,…}}`。服务拒绝的请求通过 MCP 的 `isError` 和 `error.code` 报告。常见业务错误包括 400 参数有误、403 超出权限、404 对象不存在、409 修订或名称冲突、422 校验失败、428 缺少确认。

文稿 ID 形如 `drafts/example.md`，修订是工具返回的完整 SHA‑256。文稿读取和版本快照的换行显示遵循 Studio，`read_chapter` 另提供原文换行与正文 SHA‑256。列表分页使用 `offset` 和 `limit`。

### 文章与版本

| 工具 | 参数与结果 |
| --- | --- |
| `list_posts` | 可选 `kind`、`category`、`tag`、分页。返回条目和总数。 |
| `read_post` | `id`。返回标题、正文、原始 Front Matter、元数据和修订。 |
| `search_posts` | `query` 及列表筛选。搜索正文、标题、路径和元数据。 |
| `create_draft` | `title`，可选 `markdown`。返回新草稿和修订。 |
| `update_post` | `id`、`revision`、`markdown`。返回保存后的文稿及修订。 |
| `update_metadata` | `id`、`revision`、`fields`。更新现有 Studio 可视化字段，保留未改字段。 |
| `delete_post` | `id`、`revision`。申请移入可恢复的回收站。 |
| `list_versions` | `id`。返回快照版本号、修订和时间。 |
| `compare_versions` | `id`、`from`、可选 `to`。比较版本号、修订或 `current`，返回行级差异与截断状态。 |
| `restore_version` | `id`、`revision`、`version`。申请恢复快照，确认后先保存现稿。 |

### 文学作品

| 工具 | 参数与结果 |
| --- | --- |
| `list_novels` | 返回当前书架的修订、作品及按章号排序的稿件。 |
| `update_novel_covers` | 使用书架修订及每项图片素材的修订为书架作品设置封面。Studio 保留更新前的书架快照。 |
| `read_chapter` | `workId`、`number`、可选 `stage`。返回完整正文、题记、修订和原文校验和。多稿并存时须指定阶段。 |
| `import_novel` | `id`、`title`，可选 `alternate`、`startChapter`、`chapters`。登记本地作品及可选章节。 |
| `import_chapters` | `workId`、`chapters`。校验并新增章节，返回每章的文稿 ID、修订和正文 SHA‑256。 |
| `update_chapter_metadata` | `id`、`revision`，可选 `title`、`number`、`stage`、`epigraph`。仅更新章节属性。 |
| `validate_chapter_order` | `workId`、可选 `stage`，默认 `formal`。返回缺号区间、重复或无效章号。 |
| `generate_novel_index` | 参数同章节校验。返回顺序校验和 Markdown 目录。 |
| `stage_reading_pages` | `works`。每部作品提供 `workId` 和按章序列出的 `revisions`，每条包含 `id` 与 `revision`。只为作者已授权公开的书架作品生成待审核阅读页。 |

每章提供 `number`、`title`、`stage`、`sha256`，可选 `epigraph`。提供 `markdown` 或 `file` 其中之一。`file` 可以是 `.ether-studio/imports/` 内的相对文件名，也可显式指定项目中 `.ether-literature/handoff/` 内的 Markdown。SHA‑256 对正文原始 UTF-8 字节计算，例如 `Get-FileHash -Algorithm SHA256`，填入小写十六进制值。章正文独立于生成的 Front Matter，服务会核对导入前和落盘后的字节。

`formal` 为定稿，`draft` 为草稿，`discarded` 为废弃稿。新导入的原稿保存在 `.ether-studio/literature/`。Studio 继续以相同文稿 ID 读取旧的 `source/_drafts/literature/` 存量稿，Hexo 构建会排除该目录。新作品登记保存在 `.ether-studio/literature-works.json`。公开书架仍以 `source/_data/ether.json` 为准。`generate_novel_index` 只返回目录和校验结果。章名或章号发生同阶段冲突时，整批校验失败。

### 素材与站点

| 工具 | 参数与结果 |
| --- | --- |
| `list_assets` | 可选 `id`、`category` 和分页。指定素材 ID 时返回文件 SHA‑256。 |
| `import_asset` | `file`、`category`，可选 `name`。从 `.ether-studio/imports/` 导入有效素材，返回素材 ID、修订和去重结果。 |
| `update_asset` | `id`、`revision`；更新 Alt 时提供 `alt` 和 `expectedAlt`。提供 `name` 时申请重命名并检查引用。 |
| `find_unused_assets` | 可选分页。返回扫描范围内未发现引用的 Studio 管理素材。动态引用仍需人工核对。 |
| `get_site_status` | 返回站点作者、构建记录、工作区和近期审批。 |
| `validate_content` | 可选 `id`。检查 Front Matter；全站检查还会报告章节顺序问题。 |
| `preview_site` | 可选 `rebuild`，默认 `true`。返回可打开的本机预览地址。 |
| `build_site` | 执行实际 Hexo 构建，成功后返回完成状态及日志。 |
| `publish_site` | 无参数。冻结当前变更范围并生成正式部署审批请求。 |

## 权限与审批

- stdio 进程只能操作该安装所属的项目。文稿、资源和导入操作只接受业务路径。拒绝越界、符号链接、目录重定向和硬链接。工具没有读取环境变量、私钥、令牌、通用文件或调用命令的接口。本地构建使用固定 Hexo 参数及受限环境。
- 普通写入使用 Studio 的项目锁、修订检查、同目录原子替换和快照。文学批次在写入前检查整批冲突和校验和，错误回滚只清理仍与本次写入一致的新增文稿。检测到突然终止时，应重新读取稿件和操作记录核对实际状态。
- 重命名素材、删除文稿、恢复版本及正式部署须在「Codex / MCP」核对并人工确认。请求限时 15 分钟。审批绑定请求内容及修订，变更后须重新申请。审批工具不向 MCP 客户端公开。控制信任运行 Studio 的本机账户和受信任的项目代码。
- 正式部署需基于当前成功构建。Studio 再核对 Git 工作区指纹和已有部署配置，确认后才进入备份和远程发布。项目私有稿件、操作记录和审批均不在 Git 发布范围内。
- 发布时在「Codex / MCP」打开待确认请求，核对分支和文件清单后点击「确认发布」。发布面板无需键入确认码。
- 审计面板区分人工和 Codex。记录保存在 `.ether-studio/mcp/`，包含操作、状态、文件标识及可比较的修订。后台日志记录内容应保留在本机。

## 验证与排障

- `npm run test:mcp` 在临时项目验证 stdio、Studio 可见性、修订冲突、差异、无损章节、导入范围及人工审批，并在结束时清理样本。
- Windows 可用 `node test/studio-mcp-codex.cjs (Get-Command codex.exe).Source --preview` 验证原生 Codex App Server 的工具发现、文章列表和真实预览。测试通过临时配置参数指定 MCP，无需发起模型回合。
- 设置 `$env:ETHER_TEST_CODEX = (Get-Command codex.exe).Source` 后运行 `npm run test:mcp`，可让原生 Codex 驱动隔离项目的同一套测试。
- Studio 显示「等待 Codex 连接」时，检查配置绝对路径和依赖，再重新建立连接。不要把 stdio 入口放到网页服务器，也不要用带额外标准输出的外壳启动。
- 修订冲突时调用相应读取工具获取新修订。待发布确认提示构建过期时，先执行 `build_site`，再提交新的 `publish_site` 请求。
- `.ether-studio/` 和 `source/_drafts/` 都是本地数据。迁移工作区前请备份需要保留的稿件、历史和设置。

## 验收记录

2026-11-28 完成以下检查。写入使用隔离项目的临时文稿，测试结束后清理了样本。

| 检查 | 结果 |
| --- | --- |
| 原生 Codex 连接 | 实际 stdio 初始化成功，发现全部 26 个工具并读取当前项目的文稿列表。 |
| 草稿与 Studio | 原生 Codex 在隔离项目创建草稿，Studio 的草稿列表返回同一 ID。保存后可列出快照并比较差异，旧修订保存得到 409。 |
| 章节导入 | 保留中、日、法文、标点及混合换行。导入后正文 SHA‑256 与原文一致，题记可单独更新。重复章号和错误校验和被拒绝。 |
| 限权 | 拒绝越界文稿、越界导入与目录重定向。MCP 端不能批准发布。Studio 审批需要同源浏览器会话和显式确认。 |
| 发布范围保护 | 批准范围发生变化时，部署脚本在构建和提交前停止。正式网站仍待作者明确确认。 |
| 真实本地预览 | Codex 调用 `preview_site` 完成 Hexo 构建，首页在本机返回 HTTP 200。 |
| Studio 回归 | 原有 Studio 的 6 项测试通过。 |
