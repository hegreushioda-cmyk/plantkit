# PlantKit 固定检索质量回归说明

基线：`241feb8`｜样本：[search-quality.json](tests/fixtures/search-quality.json)｜测试：[search-quality.test.mjs](tests/search-quality.test.mjs)｜固定时间：`2026-12-29T12:30:00+08:00`

## 运行

在仓库根目录运行单项回归：

```bash
node --test plantkit/tests/search-quality.test.mjs
```

全量构建与测试请在独立临时副本的 `plantkit/` 目录运行 `node build.mjs && node --test tests/*.test.mjs`，避免污染工作树。

## 样本与分级边界

- 共 58 条合成题录（15 正例、7 多领域防误伤、24 负例、7 边界、5 状态标记），另含 5 条 OpenAlex 入库过滤样本与 4 条 PDB 噪声样本。合成 DOI 形如 `10.9999/synthetic.plantkit.*`，无实验流程、序列或密钥。
- 正例不使用 `D.anchors` / `D.labExtraDois` 的 DOI/PMID；全部人工预期均标为 `tentative`（暂定）。
- 相对基线 `241feb8`，`prev` 标记的 16 条原未过样本及 `neg-single-lco-signaling`（`A0/L1 → -1/L0`）全部通过；相对 `d4cd1e1`，新增 3 条聚焦课题数据库正例（覆盖三个方向，`d4cd1e1` 原误压至 `L0`）及 3 条工具/药物对接/泛化门户反例均通过。
- **分级与周报入选口径不同**：`discovery.js` 给出相关性分级 `L0–L3`（`level > 0` 仅表示有信号）；`topics.js` 生成近 7 天专题周报时，排除 `caution` 和待发表 PDB，仅纳入 **`level >= 2`**（或课题组已知锚点 `known`）的记录。

## 规则语义（相对基线 `241feb8`）

1. **前置歧义词屏蔽**（仅作用于匹配副本）：屏蔽工业厂区（`treatment/power/manufacturing/... plant`）、否定语境、饮食搭配、`pea-sized`、`non-legumes` 及骨科螺钉等非目标搭配。
2. **上下文抑制**：
   - **有强植物/共生证据时不触发**（仅在缺乏相应强证据时抑制）：方向 0 的医学结节/SNF/肝硬化语境；方向 1（保留 `netrin + DCC`）的骨科/植入物与饮食医学语境；方向 1、2 题名为非目标生物/医学对象且无强植物语境；方向 2 的工业/污水厂区语境。
   - **软件/数据库题名豁免条件**：题名命中 `softwareResourceTitleRe` 时，仅当**不**命中通用工具/对接噪声（`softwareResourceNoiseRe`：Python/R 包、命令行工具、基准数据集/套件、对接工作流、药物对接、筛选基准），且具备该方向强植物/共生证据、主匹配、聚焦多组独立证据、题名核心命中（`coreTitle`）并排除非目标生物（`otherOrganism`）时，才保留原本分级；其余仍压为 `L0`。仅在题名泛泛提及 `software` 且为植物研究时不会命中 `softwareResourceTitleRe`。
3. **独立证据组**：方向 0 新增 `infection threads?` 与 `cicer`（不跨组重复计入 `NFR[15]`/`bacteroid` 或孤立 `lipochitooligosaccharides`），并支持固氮过程 + 豆科植物 + 结瘤调控三组齐备进入主匹配；方向 1 补 `wheat`/`Triticum`。

## 真实快照对照（`241feb8 → d4cd1e1`）

| 快照（窗口 `2026-11-30` 至 `2026-12-29`） | 分级 `L0/L1/L2/L3` | `level > 0` | `level >= 2` | 非 `caution` 且 `level >= 2` | 方向 `A0/A1/A2/-1` | 近 7 天周报（分方向 / 去重） |
| --- | --- | --- | --- | --- | --- | --- |
| 本地 258 条（`data/discovery.json`） | `19/54/134/51 → 19/54/134/51` | `239 → 239` | `185 → 185` | `184 → 184` | `70/69/100/19 → 70/69/100/19` | `5/2/7`（14）→ `5/2/7`（14） |
| 公开 282 条（GitHub Pages） | `28/59/142/53 → 30/57/142/53` | `254 → 252` | `195 → 195` | `194 → 194` | `71/77/106/28 → 71/75/106/30` | `6/2/8`（16）→ `6/2/8`（16） |

公开 282 条快照中仅 2 条低相关营养/糖尿病肽类文献由 `A1/L1` 降至 `-1/L0`（`10.3390/nu18234054`、`10.1007/s13340-026-00960-z`），周报入选与高相关（`L3`：`51` / `53`）均无变动。`softwareResourceTitleRe` 在两份快照均命中 **0 条**，本次豁免修正对 258/282 现有对照结果无影响。

## 待确认与局限

- **`netrin + DCC`**：沿用 `241feb8` 的显式规则（`A1/L3`），是否保留待人工确认。
- **工具噪声边界**：`softwareResourceNoiseRe` 目前仅检查题名，若正文中含对接工作流或通用包描述但题名符合聚焦课题数据库格式，仍会按原分级保留。
- **样本局限**：58 条合成题录规模较小且全部为 `tentative`，**不能**用通过率代表真实检索召回率或线上精确率；仅摘要为非植物且题名无物种词的记录仍可能漏网。
