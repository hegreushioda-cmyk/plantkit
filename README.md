<img src="assets/icon.svg" width="64" height="64" alt="">

# 植研集 PlantKit

[打开植研集](https://hegreushioda-cmyk.github.io/plantkit/) · [工具库](https://hegreushioda-cmyk.github.io/plantkit/#tools) · [科研工具手册](https://hegreushioda-cmyk.github.io/plantkit/handbook.html) · [下载 PDF](https://hegreushioda-cmyk.github.io/plantkit/handbook.pdf)

植研集用于追踪论文、核对结构记录、精读本地 PDF 和准备组会。工具库的 24 章指南与 10 节专题都配有操作图解。点卡片先看界面和标注，再查步骤、示例与结果核对方法。可从[资料索引](https://hegreushioda-cmyk.github.io/plantkit/#manual/resources)按任务查原始教程。官网、下载和站内入口在卡片右下方。详见[植研集使用说明](plantkit/README.md)。

## 核心特性

- **多源前沿聚合**：覆盖 Europe PMC、OpenAlex、bioRxiv（含交叉类目）、Crossref、PubMed（CI 海外环境直连）、Research Square、Preprints.org 与 RCSB PDB 每周新公开植物/固氮共生实验结构。
- **三栏科研工作台**：支持高密度论文流、AI 速读与核心图注预览（基于摘要 `xu-abstract-1` / Europe PMC JATS 全文 `xu-fulltext-1`）、`J`/`K` 键盘导航与移动端单列抽屉。
- **个性化与相近发现**：支持导入 Zotero `.ris`/`.bib`、DOI/PMID，提供可解释反馈重排（保留 15%–20% 探索推荐位）与离线/在线「找相近研究」。
- **精读与组会导出**：支持浏览器原生本地 PDF 分屏预览、结构化图表/页码证据、2–6 篇横向对比矩阵，以及组会大纲（`.md`）、笔记（`.md`）与 `.bib` 导出。
- **零成本每日自动更新**：通过 GitHub Actions 每天定时抓取、校验、构建并部署到 GitHub Pages（支持零成本 Mode A 与可选 API Key 的 Mode B）。

## 文档导航

- [植研集 · 分子绘图 0.7.2](molecule-desk/README.md) 内置免 License、无水印的开源 PyMOL 3.2，支持搜植物基因名（如 BAK1、AT4G33430）直拉实验与 AlphaFold 结构、Windows x64 离线绘图、Bio-Codex 双引擎与离线指令、13 个 PyMOL MCP 工具、8 项生物技能与视觉审图、结构域分色、远缘叠合、置信度统计和机位书签、跨链接触分析、口袋标注、点突变、PAE 热图、密度网格、光追插画和旋转 GIF 导出。
- 功能与维护说明：[plantkit/README.md](plantkit/README.md)
- GitHub Pages 部署指南：[plantkit/GITHUB_PAGES_SETUP.md](plantkit/GITHUB_PAGES_SETUP.md)
- 每日自动更新工作流：[.github/workflows/plantkit-daily.yml](.github/workflows/plantkit-daily.yml)

## 本地构建与测试

无需安装第三方依赖，使用 Node.js 22 即可运行：

```sh
cd plantkit
node build.mjs
node --test tests/*.test.mjs
```

构建后打开 `plantkit/dist/index.html`，同目录下的 `screens/` 提供高清图解。仅保存该 HTML 或打开根目录的 `植研集.html` 时可看内嵌小图。独立手册 `plantkit/dist/handbook.html` 包含全部原图，可以离线搜索和打印。另运行 `node build.mjs --tools-first` 会生成打开即进入工具库并内嵌高清图解的 `plantkit/dist/tools.html`。浏览器中的阅读记录、笔记、收藏、画像与本地 PDF 仅保存在本机，不会上传到仓库。
