# ÉTHER 品牌与美緒接入记录

日期为 2026-11-27。本次按[接入任务书](../ether-brand-kit/05-CODEX-integration.md)读取并使用品牌包的六份文件。公开候选正文已接入站点，供作者在本地确认。

## 本地页面

- `/about/#ether` 展示「关于以太」、中日文题句以及通往文学书架和归档的入口。
- `/about/#design` 展示 Pure White Fantasy、Light / Nuit 和六项设计原则。
- `/about/#mio` 展示美緒自述、正式全身立绘和原创虚构角色说明。
- `/about/mio/` 保留为立绘与表情页，并链接回自述所在的区块。文学馆沿用日夜横幅、书馆插画与作品书架，另有一个文字入口通往 `/about/#mio`。

## 实际变更

| 路径 | 内容 |
| --- | --- |
| `source/about/index.md`、`source/about/mio/index.md`、`source/literature/index.md` | 整合两份候选正文、六项原则、现有作者介绍和阅读链接。文学馆加入角色入口，独立角色页继续展示表情。 |
| `scripts/shokax-site.js`、`source/ether/theme.css` | 复用星芒及现有横幅，增设关于页区块导航、正式立绘与窄屏布局。网页作者字段与首页 WebSite JSON-LD 从站点配置取值。在现有 RSS、Atom、JSON Feed 生成流程加入站点署名。 |
| `_config.shokax.yml` | 启用现有 Open Graph 生成机制，署名沿用站点配置。 |
| `tools/studio/server.cjs`、`tools/studio/preview.cjs`、`tools/studio/ui/app.js` | Studio 的工作区与 Markdown 预览同读站点署名。美緒的手动保存提示依据请求结果更新。Studio 继续使用同一套 Light / Nuit 令牌与原有美緒头像。 |
| `README.md` | 将品牌包、实际主题令牌与正式素材索引列为后续开发参考。 |

署名唯一配置来源为 `_config.yml` 的 `author: 夏樹ナツキ`。页首、侧栏、页脚与 Studio 原有显示已核对，关于正文、页面元数据、分享卡片作者字段、首页 JSON-LD 与三种订阅格式已同步。第三方摄影署名、许可证、仓库账号与 URL、文章正文、小说角色名及历史记录沿用各自现有内容。

## 复用素材

图像来源见[正式素材索引](../../source/_data/visuals.json)。下表路径相对于 `source/`。附图用于参考内容层级与留白，页面渲染使用项目内已有资源。

| 位置 | 素材 |
| --- | --- |
| 标志 | `ether/brand/icon.svg` |
| 关于页全身图 M15 | `assets/ether/characters/mio/portraits/mio-about.webp`，由作者提供的白底标准立绘压缩导出 |
| 侧栏与 Studio M01 | `assets/ether/characters/mio/avatar/mio-avatar.webp`，来自同一原图 |
| 首页 M03、M04、M09、M10 | `assets/ether/characters/mio/light/mio-hero-light-super-res.webp`、`assets/ether/characters/mio/nuit/mio-hero-nuit-super-res.webp` 与 `assets/ether/mobile/` 中对应竖版 |
| 文学馆及内页 I01、I02 | `assets/ether/characters/mio/light/mio-inner-hero-day.webp`、`assets/ether/characters/mio/nuit/mio-inner-hero-night.webp` 与对应移动裁切，沿用项目中作者提供的横幅 |
| 文学馆 M05、表情 M14、Q 版 M12 | `assets/ether/characters/mio/archive/mio-library.webp`、`assets/ether/characters/mio/expressions/`、`assets/ether/system/mio-loading.webp` |

## 构建与验证

- Hexo 8.1.2 / ShokaX 0.5.4 本地构建通过。主题在线版本探测仍有 `fetch failed` 警告，本地构建和页面加载完成。
- Chrome 在 1440 px 和 390 px 下检查首页、关于页、文学馆的 Light / Nuit。核对日夜媒体、文学馆人物头部可见、内容横向尺寸、署名、锚点、图片解码与 Studio 双主题。检查中本地资源 HTTP 失败和 JavaScript 未捕获异常均为 0。
- 关于页正文的实际颜色对比度为 Light 8.26:1、Nuit 14.50:1，理念说明为 4.60:1 和 7.56:1。键盘 Tab 与 Enter 可访问区块导航，截屏使用浏览器减少动画设置。
- 检查页面和三种订阅格式的作者字段。Studio 的正文无损读写及自动保存、冲突与版本保护两项针对性测试通过，实时预览能解析统一署名。
- 检查独立构建目录的文件名与公开 HTML、JS、JSON、XML。内部品牌档、候选个人资料、草稿目录、Studio 管理文件及私有接口均未进入这些产物。

## 实际截图

| 页面 | 桌面 Light | 桌面 Nuit | 手机 Light | 手机 Nuit |
| --- | --- | --- | --- | --- |
| 关于页全页 | [截图](brand-preview/about-desktop-light.png) | [截图](brand-preview/about-desktop-nuit.png) | [截图](brand-preview/about-mobile-light.png) | [截图](brand-preview/about-mobile-nuit.png) |
| 文学馆 | [截图](brand-preview/literature-desktop-light.png) | [截图](brand-preview/literature-desktop-nuit.png) | [截图](brand-preview/literature-mobile-light.png) | [截图](brand-preview/literature-mobile-nuit.png) |
| 首页 | [截图](brand-preview/home-desktop-light.png) | [截图](brand-preview/home-desktop-nuit.png) | [截图](brand-preview/home-mobile-light.png) | [截图](brand-preview/home-mobile-nuit.png) |
| ÉTHER Studio | [截图](brand-preview/studio-light.png) | [截图](brand-preview/studio-nuit.png) | — | — |

本次验收使用 Chrome 的手机尺寸模拟。作者待确认公开的品牌正文及美緒自述，其中角色档案中的候选年龄、身高、生日、背景、空间名和音乐继续作为内部参考。本次为本地接入，未执行正式部署。
