# ÉTHER · 以太

夏樹ナツキ的个人博客。ÉTHER 的品牌、界面和阅读体验由项目自身实现。底层使用 Hexo，沿用 ShokaX 0.5.4 的生成和渲染能力。文章保存在 `source/_posts/`，站点配置在 `_config.yml`。

博客与 ÉTHER Studio 的品牌和角色开发以[品牌与角色设定包](docs/ether-brand-kit/00-README.md)为参考。作者显示名统一读取 `_config.yml` 的 `author`。视觉以 `source/ether/theme.css` 的 Light / Nuit 令牌及 `source/_data/visuals.json` 的正式素材为准。内部设定保存在 `docs/`，可预览的站点与角色介绍在 `source/about/` 维护。

## ÉTHER Studio · 以太书写室

安装 Node.js 20.19 或更高版本及 Git。在 Windows 双击 `ÉTHER Studio.lnk` 或 `studio.cmd`，默认浏览器会打开本地博客首页和以太书写室。也可以在项目根目录运行 `npm ci`，再用 `npm run studio -- --open` 启动。写作期间请保持终端运行。

- [安装、操作、技术架构与视觉规范](docs/ether/studio.md)
- [Phase 0 项目调查](docs/ether/studio-phase-0.md) · [验收与兼容报告](docs/ether/studio-verification.md)
- [Light 实际运行](docs/ether/studio-preview/light.png) · [Nuit 实际运行](docs/ether/studio-preview/nuit.png)
- [ÉTHER Studio MCP 配置、工具与安全机制](docs/ether/studio-mcp.md)

## ShokaX 主题

主题和 Markdown 渲染器通过 npm 安装，版本记录在锁文件中。`_config.shokax.yml` 管理导航、头像和页首封面。富士山封面保存在 `source/_data/assets/`，摄影署名及许可可在博客页脚查看。

使用 `npm run server` 或工作台预览时允许通过本机预览地址访问，正式构建沿用主题的网址校验。保留了 Kira 和 Landscape 的配置，方便回退。

## 博客工作台

双击根目录的 **`editor.cmd`**，或运行 **`npm run editor`**。浏览器会打开 [博客工作台](http://127.0.0.1:4567/__editor/)，保持终端窗口运行即可。端口占用时可运行 `node tools/editor/server.cjs --open --port 4568`。

- **文章**可以打开已有文章并编辑标题和 Markdown 正文，也可以新建文章并保存为本地草稿。
- **提交文章**会把新文章或草稿保存到 `source/_posts/` 并重新生成本地预览。已提交的文章可以继续编辑并保存。
- **本地草稿**保存在 `source/_drafts/`，由 Git 忽略。要更新线上博客，请先提交文章，再点击「保存并发布」。
- **站点**：修改站名、副标题、作者和简介。
- **外观和导航**：ShokaX 通过 `_config.shokax.yml` 设置。Kira 和 Landscape 可以在工作台调整。
- **预览**：切换桌面或手机尺寸；预览使用实际博客页面，未保存的修改仅在当前预览生效。
- **保存设置**：写入配置并重新构建，供以后正常预览和部署使用。
- **保存并发布**：保存后调用现有部署脚本，自动提交全部未忽略源码并备份，然后发布网站。需要已配置 GitHub 身份验证。

站点信息保存到 `_config.yml`。面板只监听本机地址，不会作为博客的一部分发布到线上。

保存失败会恢复原配置。若配置在别处被修改，面板会阻止覆盖，点击“撤销修改”重新读取后再编辑。上传的图片会保留在素材目录；未使用的图片可自行整理。编辑器与部署共用构建锁，避免同时写入构建产物。

验证面板接口和真实页面生成：`npm run test:editor`。

## 一键更新与部署

安装 Node.js **20.19.0 或更高版本**（包含 npm）和 Git 后，双击项目根目录的 **`deploy.cmd`**。

每次运行会依次：

1. 使用 `npm ci` 按锁文件安装依赖，不升级依赖版本。
2. 清理旧产物并重新生成网站；构建失败立即停止。
3. 自动提交全部未被 `.gitignore` 忽略的修改，包括新文章，并推送源码备份。
4. 备份成功后，把 `public/` 内容发布到 `_config.yml` 配置的 `gh-pages` 分支。

**首次部署：**当前源码也在 `gh-pages`，脚本会创建并切换到 `codex/blog-source`，先将完整源码历史和本次修改备份到远端同名分支，再发布静态页面。以后请在这个源码分支继续写作。若已经在其他独立源码分支，则备份到该分支。

源码备份使用普通推送。若远端源码领先或发生冲突，脚本会停止，先同步源码后再重试，不会强制覆盖源码分支。静态发布由现有 Hexo Git 部署插件完成，会替换 `gh-pages` 的内容。

首次推送前，需要配置 Git 提交身份，并确保 `_config.yml` 中仓库地址对应的 GitHub 身份验证可用。当前使用 SSH 地址，需要对应账号的 SSH key：

```powershell
git config --global user.name "你的名字"
git config --global user.email "你的邮箱"
```

在 GitHub 仓库的 **Settings → Pages** 中，发布来源应选择 **Deploy from a branch → gh-pages → / (root)**。推送成功后，Pages 仍需要一些时间更新。

## 命令行使用

### 文学书架本地预览

将交接包解压到项目根目录的 `.ether-literature/handoff/`，保留包内结构，使 `SHA256SUMS.txt`、`works/` 和 `references/` 位于该目录下。运行 `npm run deploy:preview` 更新站点，再运行 `npm run preview:literature`。打开 [本地文学书架](http://localhost:4000/literature/) 查看三部作品的目录与正文。预览使用与 Hexo 默认服务器相同的 4000 端口，两者应分别启动。

预览优先读取 ÉTHER Studio 已导入的完整本地定稿，在内存中渲染。尚未导入的作品直接读取经 SHA-256 校验的交接原文。Studio 文学稿件和交接原文分别存放在 Git 忽略的 `.ether-studio/literature/` 和 `.ether-literature/handoff/`，均位于 Hexo 源目录之外。公开书架与作品目录读取 `source/literature/` 中的公开阅读页，正式上线仍需通过 Studio 的「Codex / MCP」审核。

### 站点命令

在项目根目录运行：

```powershell
# 仅检查本地环境、配置和分支，不联网或发布
npm run deploy:check

# 使用已安装依赖，仅重新构建，不提交或推送
npm run deploy:preview

# 备份源码并部署，与双击 deploy.cmd 相同
npm run deploy

# 依赖已就绪时，跳过 npm ci
npm run deploy -- --skip-install

# 安装依赖后，仅构建
npm run deploy -- --build-only

# 启动本地预览服务器
npm run server
```

双击脚本会停留在结果窗口，失败时显示原因。若窗口被强行关闭后提示已有部署在运行，请确认没有部署进程，再删除根目录的 `.deploy-lock` 空文件夹并重试。

“更新”指发布本地文章和配置修改。脚本不会自动拉取远端源码；多人或多设备写作时，请在开始编辑前同步源码分支。主题和依赖升级仍通过修改依赖并更新锁文件完成。

## 脚本验证

```powershell
npm run test:deploy
```

测试使用临时本地 Git 仓库验证源码备份、发布以及失败时停止的行为，不会访问 GitHub。
