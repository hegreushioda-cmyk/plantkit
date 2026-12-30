# 植研集 PlantKit

[打开植研集](https://hegreushioda-cmyk.github.io/plantkit/)，在这里追新论文、查蛋白结构、记文献笔记。也可双击本地构建的 `dist/index.html`。页面筛选、收藏、研究笔记和工具手册可离线使用，实时检索、数据库查询与外部教程需要联网。

- `#portal` 查看今日头条、荐读、同行追踪、学术日历和结构速递。
- `#morning` 按刊期浏览科研早报，可导出 Markdown。
- `#news` 按分类、专题、研究方向和来源浏览全部已收录资讯，并查看数据源状态。
- `#subscriptions` 设置方向、关键词、期刊、五维荐读权重和关注对象，设置保存在本机。
- `#home` 打开原有科研工作台，继续使用文献筛选、全文速读和组会提纲。

## 科研工具手册

从工作台的「查手册」或工具库的「手册目录」进入全册。点工具名称、界面缩略图或「看图解」进入对应章节。章号与目录、打印版一致。官网、下载页、站内工具和收藏有独立按钮。自定义工具保留原来的网址入口。

- 五组共 24 章，按文献与笔记、物种与位点、注释与证据、结构记录、可视化编排。每章说明适用场景、替代选择、操作步骤、核对方法、注意事项和资料出处。
- 每章和专题先显示可切换的操作图。点击图片放大，左右方向键切换，Esc 关闭。点「看第几步」定位完整说明，也能从文字步骤回到相应画面。点击图源可打开原站、课程或示例数据。
- [资料索引](https://hegreushioda-cmyk.github.io/plantkit/#manual/resources)可按工具、操作词和来源筛选，区分教程与图源。同一个网址在不同章节会有不同的使用说明，统计时只计一次。
- 可按任务、编号或命令搜索。搜「去重」直达 Zotero 的 04.1 节，搜「23.2」进入 PyMOL 按链着色。章节和专题各有固定链接，例如 `#manual/zotero`、`#manual/zotero/3`。点「← 工具库」返回原来的筛选和位置。
- 第 01.1 节用同一 PMID 比较首次发表与首次收录日期。第 23 章用公开的 [PDB 8WEC](https://www.rcsb.org/structure/8WEC) 组装体 1 制图。示例框提供原始 CIF 和由三节命令合成的脚本。运行前核对内容，使用没有同名输出的独立目录。
- [独立手册](https://hegreushioda-cmyk.github.io/plantkit/handbook.html)可单独保存，也可直接下载[带书签的 PDF](https://hegreushioda-cmyk.github.io/plantkit/handbook.pdf) 和[第 23 章练习包](https://hegreushioda-cmyk.github.io/plantkit/pymol-8wec.zip)。单文件版从网站下载这两个附件，请在离线前保存。需要以工具卡片为首页时，打开[工具库](https://hegreushioda-cmyk.github.io/plantkit/#tools)，或运行 `node build.mjs --tools-first` 后打开 `dist/tools.html`。

手册检索在本页完成。独立手册和工具库版内嵌全部高清图。主站 `dist/index.html` 保留预览图，查看章节时从 `dist/screens/` 加载原图。单独保存主站文件时请一并保留这个目录，或直接下载离线图文版。外站教程、数据库与资料链接需要联网。维护中或访问受限的画面在图注中注明。

## 研究方向和文献

从顶部点「深度检索」，可以按[华中农业大学徐曙彤课题组](https://team.hzau.edu.cn/Xulab/zh_CN/index.htm)的三个研究方向搜索。三个方向的说明和代表论文分别为

- [生物固氮](https://team.hzau.edu.cn/Xulab/zh_CN/yjfx/293963/content/3353.htm) · [豆科植物结瘤中的 NSP1–NSP2](https://doi.org/10.1093/plcell/koag161)
- [胞外信号感知与传递](https://team.hzau.edu.cn/Xulab/zh_CN/yjfx/293963/content/3354.htm) · [拟南芥 SCREW 小肽识别](https://doi.org/10.1038/s41477-026-02377-7)
- [酶的结构与作用机制](https://team.hzau.edu.cn/Xulab/zh_CN/yjfx/293963/content/3355.htm) · [SPINDLY 的结构与酶学机制](https://doi.org/10.1038/s41467-022-35234-0)

首页「今日前沿」默认展示近 7 天（按发表或修订日期）最多 8 篇候选，综合方向证据、已核对摘要和日期排序，不设引用门槛；自动采集默认查询近 30 天，可在筛选栏切换 24 小时、7 天、30 天、90 天或自定义区间。另有本周、预印本、**最新蛋白结构**、高相关、精读、关注方向、课题组成果和最近阅读。关注方向仅存在本机。用「查看时段内全部记录」核对低相关或有出版通知的条目。

「最新蛋白结构」汇总 RCSB PDB 每周新公开的植物与固氮共生实验结构（按发表文献或待发表项目分组，排除物种误标条目）。点击卡片上的 PDB 编号可直接跳入「结构速查」，点击 UniProt 编号可直接跳入「蛋白信息」。文献卡片与速览页还会展示引用发现来源（引用课题组论文、共享核心参考文献、语义推荐）、关联实验结构证据和 Europe PMC 全文图注标记。

首次打开时以当前快照为基线，后续访问可用「仅看新增」查看所有时段的新记录。打开论文或点「标记全部已浏览」会消除相应标记。浏览基线单独存于本机 `plantkit:seen:v1`，不影响阅读状态和笔记。

Crossref 分开查询 10 本植物专刊和 10 本综合及结构期刊，后者按主题相关度选取前两页。每日采集（CI 模式）另含拓展预印本（bioRxiv 生化/生物物理/微生物交叉类目、Research Square、Preprints.org）、补充专刊（*PCE*、*JIPB*、*aBIOTECH*、*JBC*、*Structure*、*EMBO J*、*NAR*、*PLOS Genetics*）、基于徐曙彤课题组 6 篇植物领域代表作的引用追踪与语义推荐，以及对带 PMCID 论文的轻量级 JATS 全文可用性检测（不存储原始 XML）。浏览器端「刷新数据」仅运行跨域友好且低延迟的来源（`epmc`、`bio`、`cross` 单页、`oa`、`pdb`、`lab`），跳过本地易重置的 PubMed 直连，保持诚实的空状态提示。每日采集按 DOI 批量向 Europe PMC 和 OpenAlex 补查缺失摘要。版本分列展示，「疑似关联」仅据题名或题名与作者推断，需核对 DOI。

时间按北京时间计算，可选近 24 小时、7 天、30 天、90 天或自定义。仅有日级日期的记录以与 24 小时窗口重叠的自然日近似。可切换发表、修订、在线、首次收录或 PubMed 入库日期。快照取自 Europe PMC、PubMed、bioRxiv、Crossref、OpenAlex 和课题组署名查询，保留可核实的版本链接。来源详情列出本次保留与返回条数。浏览器刷新只合并进本次会话，限流、跨域限制或断网时保留已有数据。超出采集区间的筛选结果可能不完整。

AI 中文速读仅依据原始摘要，含题名翻译、方法、结论、局限和课题组关联。未分析的论文列出规则命中词，均需回看原文核对。研究方向与推荐等级不代表质量评价。深度检索沿用 [Europe PMC 检索页](https://plantkit-lab-desk.prettycrane131073.chatgpt.site/#papers) 的独立筛选条件。

「最近收录」按 Europe PMC 首次收录时间筛选并排序，同时显示论文首发日期，适合补查较早发表但最近才收录的论文。再次点击可以切回最新发表。「首发直达」可在新标签页查看 Nature Plants、The Plant Cell 的在线论文和 bioRxiv 植物学预印本。

选定方向后可叠加关键词、期刊、作者、文献类型、被引次数、排除词等条件。手机上点「更多筛选」展开。勾选「仅徐曙彤课题组」后，按[作者 ORCID](https://orcid.org/0000-0002-9894-1735)及已知 DOI 匹配，并要求论文署名单位含华中农业大学。结果可能包含合作文章，也可能遗漏尚未关联标识的论文。

「保存筛选」将当前条件存到本机。「复制筛选链接」包含查询词与筛选条件，打开链接后会重新检索，不包含收藏和备注。勾选条目可批量加入待读，或导出 RIS 到 Zotero。我的文献支持标签、备注及 JSON 备份与导入。

## 专题周报

从工作台「专题周报」入口可按研究方向集中浏览本周候选，方便组会汇报与周报整理。

- **时间口径**：按北京时间统计近 7 天内发表或修订的记录。
- **独立已读**：三个研究方向的专题已读状态彼此独立，仅保存在当前浏览器本地存储中，换设备或更换浏览器后需重新标记。
- **跨组导出**：同一篇论文可跨分组及跨专题勾选，统一导出为 Markdown 摘要列表。
- **最近一次采集统计**：对照上次持久化快照的最终保留记录展示全库聚合变化，包括新增数、移除数，以及既有条目首次标记可获取全文的数量（新入库论文不重复计入全文新增）。首跑或使用 `--fresh` 时无可用基线，三项增量为未知。单源的抓取/筛入条数、失败或部分返回状态只反映该来源采集情况，不代表全库净增或“无新论文”，请区分“来源失败”与“正常检索但无入选”。
- **规则定位**：检索规则命中与相关性分级仅辅助阅读和筛选，不替代原文核对。离线检索质量回归说明见 `SEARCH_QUALITY.md`。

## 使用与数据

- 工具库的「跨库检索」可展开多站点入口。「GitHub」仅筛选提供代码链接的条目。部分仓库对应数据库的三维查看器或接口。
- 收藏、最近使用、自定义工具和显示方式只存入当前浏览器的本地存储，换设备或移动 HTML 文件后可能需要重新设置。
- 从「研究笔记」下载空白 Excel，填写后重新选择文件。网页只读取笔记，不写回工作簿。关闭对话框会释放所读记录。
- 「结构速查」在 RCSB PDB 查询四位编号。文献和结构查询会向相应数据库提交检索词，避免输入未公开内容。

## 维护

[工具清单](catalog.js)包含入口、分类与关联仓库，[文献模块](papers.js)包含研究方向和查询条件。[空白模板](blank.xlsx)只供下载。更新模板时请始终使用空白、已移除个人信息的工作簿。从本目录执行 `node build.mjs` 重新生成单文件网页，不需安装依赖。

[手册正文](handbook/chapters.json)以工具 ID 对应卡片。分组内的 ID 顺序决定章号，`more` 中的排列决定专题编号。新增内容时保持已分享的链接有效，并核对 `related`、示例和资料链接。封面图由开源 PyMOL 3.2.0a 按第 23 章的命令绘制。

[图解数据](handbook/screens.json)按同一个章节和专题路径组织。`step` 对应从 1 开始的文字步骤，`box` 是相对原图的左、上、宽、高百分比。每个画面需写明图源、适用范围和操作提示。`handbook/screens/` 保存高清 WebP，`handbook/previews/` 保存同名小图。图内橙框由页面绘制。构建后运行 `node --test tests/*.test.mjs` 校验关联和打包。

构建时会把 `handbook/handbook.pdf` 和 `handbook/pymol-8wec.zip` 原样复制到发布目录。更新手册后先运行 `node build.mjs`，再用 `python handbook/export_pdf.py` 生成并验证带书签的图文 PDF。导出使用本机 Chrome、微软雅黑、Python Playwright、PyMuPDF 和 Pillow。核对分页与标注后再运行 `node build.mjs` 同步 PDF。修改第 23 章示例时还要核对练习包内的脚本和参考图。

## 每日更新

在 plantkit 目录用 Node 22 运行以下命令。仅采集公开题录，候选原始摘要临时文件写入系统临时目录。默认保留近 90 天已有记录和课题组成果，单次只查询指定天数。

```sh
node pipeline/collect.mjs --days 30 --profile ci
node pipeline/news/collect.mjs --days 30 --profile ci
node pipeline/news/agent.mjs --mode a
node build.mjs
PLANTKIT_ALLOW_PARTIAL_DIGESTS=1 node --test tests/*.test.mjs
```

`pipeline/news/collect.mjs` 从期刊、预印本平台、数据库、科研机构、学会及软件发布渠道收录资讯与日历，更新 `data/news-snapshot.json`，保留来源健康状态和最近成功时间。`pipeline/news/agent.mjs` 依据两份公开快照合并专题和版本线索，更新 `data/news-digests.json`。Mode A 依据规则与公开来源生成速览，缺证据时标为待核实。每日任务启用模型分析后使用 `--mode auto`，模型调用失败时使用可复用的解读或规则速览。构建时按预算选入滚动资讯，专题保留可回查的来源。

在 `--profile ci` 下，可通过环境变量 `OPENALEX_API_KEY` 让主检索、引用追踪和摘要补全使用账号额度。不设置时匿名访问。浏览器不读取此密钥。GitHub Actions 的配置见[部署指南](GITHUB_PAGES_SETUP.md)。

`pipeline/analyze.mjs` 默认使用 `xu-abstract-1`（基于摘要），也支持可选 `--fulltext`（`xu-fulltext-1`，读取 Europe PMC JATS 正文与图注，校验 `fulltextHash`、`pmcid` 与 `figureCount`，拉取失败时自动回退到摘要分析）。

可在构建前运行以下任一可选分析命令。通过运行环境提供配置，禁止将凭据写进仓库。模型名请用明确版本。仅将公开题名、摘要、状态与方向参照交给所选提供方。

- 已登录的 Codex CLI 设置 `CODEX_MODEL` 后执行 `node pipeline/analyze.mjs --codex`，Windows 调用 codex.cmd。
- 兼容接口设置 `OPENAI_API_KEY`、`OPENAI_MODEL` 和可选的 `OPENAI_BASE_URL` 后执行 `node pipeline/analyze.mjs`，需支持结构化输出。
- 默认检查 40 篇候选，可用 `--limit N` 或 `DIGEST_LIMIT` 修改。仅复用题名、摘要哈希、记录状态、模型和提示版本均匹配的结果。已变更的记录在重新生成前只用规则筛选。

仓库根目录的 GitHub Actions 工作流每天北京时间 06:30 采集、构建、测试并上传单文件产物，验证通过后自动部署到 GitHub Pages（并保留单文件 HTML 产物供下载）。配置 GitHub Secret `OPENAI_API_KEY` 和变量 `OPENAI_MODEL` 后启用接口分析，兼容接口可另配变量 `OPENAI_BASE_URL`。本地发布测试要求候选速读全覆盖，每日任务允许新文章暂缺速读。Windows 可运行 `node tests/chrome.cjs`，需要本机 Chrome 和网络连接，测试使用独立的临时浏览器资料目录。
