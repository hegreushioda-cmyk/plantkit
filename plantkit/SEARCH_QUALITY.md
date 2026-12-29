# PlantKit 固定检索质量回归说明

基线提交：`241feb8`｜样本：[search-quality.json](tests/fixtures/search-quality.json)｜测试：[search-quality.test.mjs](tests/search-quality.test.mjs)｜固定时间：`2026-12-29T12:30:00+08:00`

## 运行

```bash
node --test plantkit/tests/search-quality.test.mjs
```

全量构建验证在独立临时副本运行 `node build.mjs` 后执行 `node --test tests/*.test.mjs`，避免污染工作树。

## 样本与状态

- 共 52 条合成题录级样本（无实验流程、序列或密钥；合成 DOI `10.9999/synthetic.plantkit.*`），另含 5 条 OpenAlex 入库样本与 4 条 PDB 噪声样本。
- 所有正例断言未使用 `D.anchors` / `D.labExtraDois` 的 DOI/PMID；全部人工预期均标为 `tentative`（暂定）。
- 覆盖：三方向非锚点正例、单短词防重复计数（`NFR1`/`bacteroid`/孤立 `lipochitooligosaccharides`）、丛枝菌根（AMF）不误归固氮、多领域防误伤（植物+人类/饮食/标题大小写 `Screw`/摘要提及数据库/植物修复污水厂/题名含 `software` 的植物研究）、医学结节与短词误中、非目标物种、否定句、工具与数据集文章、文献状态标记、OpenAlex/PDB 入库过滤、固定时间窗、去重与版本关联、引用量不变性。

## 维护说明（相对基线 `241feb8` 的 `discovery.js` 规则调整）

不改第三方检索查询、锚点或其他公开语义，仅在 `signals()` 增加保守的**上下文辨别与排除歧义**规则：

1. **前置文本脱敏（仅作用于匹配副本，`maskNoise` 不重复调用 `plain()`）**：屏蔽工业设施（`treatment/power/manufacturing/... plant`）、否定语境（`unrelated to plants`、`without discussing ...`）、饮食搭配（`rice consumption/diet`）、`pea-sized` 及骨科/机械螺钉搭配。
2. **上下文抑制（无强植物/共生证据时不触发）**：
   - 方向 0：非共生语境下的医学结节/SNF 护理机构/肝硬化语境。
   - 方向 1（保留 `netrin + DCC` 既有规则）与方向 2：题名明确为非目标生物或医学对象且无强植物语境；方向 1 排除骨科/植入物上下文；方向 2 排除工业/污水厂区上下文。
   - 工具/数据集论文：`softwareResourceTitleRe` 仅匹配明确以工具、网站数据库、软件包、基准数据集或对接工作流为**主题**的题名，不因题名仅出现 `software` 而误伤植物研究。
   - 保留既有 `otherOrganism`（`fungal`/`insects`/`Spodoptera` → `L1`）语义不变。
3. **独立证据组要求**：
   - `facets[0][0]` 仅新增 `infection threads?`，**不**重复放入已在 `facets[0][3]` 的 `NFR[15]` 或 `bacteroid`，也**不**加入孤立的 `lipochitooligosaccharides`。
   - 方向 0 的 `main` 允许 `hit(1) && hit(2) && hit(3)`（固氮过程 + 豆科植物 + 结瘤调控三组独立证据齐备），避免单短词跨组叠加。
   - `facets[0][2]` 补 `cicer`；`facets[1][2]` 补 `wheat`/`Triticum`（与 `citation.mjs`、`preprints.mjs` 一致）。

相对基线 `241feb8` 的 16 条原预期合成样本全部保留且现已通过普通必过回归断言。

## 258 条本地快照对比（基线 `241feb8` → 当前）

- 可入选项（`level > 0`）：`239 → 239`（无增减）
- 高相关（`level === 3`）：`51 → 51`（无增减）
- 等级分布（L0/L1/L2/L3）：`19/54/134/51 → 19/54/134/51`（无变动）
- 方向分布（A0/A1/A2/-1）：`70/69/100/19 → 70/69/100/19`（无变动；丛枝菌根综述不再因孤立 `lipochitooligosaccharides` 被改归 `A0`）

## 仍需人工确认与限制

- **`netrin + DCC`（`bnd-netrin-dcc`）**：沿用基线 `241feb8` 的显式规则（`L3/A1`），是否继续纳入植物方向需确认。
- **非目标物种边界**：主要依据题名排除歧义，防止误伤多领域植物研究；仅摘要为非植物且题名无物种词的论文仍可能漏网。
- **样本局限**：52 条合成题录规模小，**不能**用样本通过率宣称完整检索召回率或线上精确率；未覆盖外部 API 实时查询与跨模块筛选链。
