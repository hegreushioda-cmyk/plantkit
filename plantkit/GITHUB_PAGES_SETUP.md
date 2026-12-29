# 植研集 PlantKit · GitHub Pages 每日自动更新部署指南

本仓库通过 GitHub 官方免费方案（**GitHub Actions + GitHub Pages**）实现零服务器、零数据库的每日自动抓取、校验、构建与发布。

默认工作流文件：[`.github/workflows/plantkit-daily.yml`](../.github/workflows/plantkit-daily.yml)  
定时计划：每天 **UTC 22:30**（北京时间 **06:30**）错峰自动运行。

---

## 一、启用 GitHub Pages（只需 1 次）

1. 将本仓库推送到 GitHub（公开仓库可免费使用 GitHub Pages 与标准 Actions 运行额度）。
2. 打开仓库页面 → **Settings** → **Pages**。
3. 在 **Build and deployment** → **Source** 中选择 **`GitHub Actions`**（不要选 Deploy from a branch）。
4. 切换到 **Actions** → **PlantKit daily** → 点击 **Run workflow** 手动触发首次构建与部署。
5. 部署完成后，访问地址为：`https://<你的用户名>.github.io/<仓库名>/`。

> 构建会自动生成 `plantkit/dist/.nojekyll`，确保所有静态资源不被 Jekyll 过滤；同时上传可离线下载的单文件产物 `plantkit-public`（`plantkit/dist/index.html`）。

---

## 二、双运行模式说明（Mode A vs Mode B）

| 对比项 | Mode A：零成本模式（默认） | Mode B：可选 AI 速读 / 精读模式 |
| --- | --- | --- |
| 是否需要配置密钥 | 不需要（开箱即用） | 需要配置 Secret + Variable |
| 每日抓取数据源 | 全部公开源（含海外 runner 可直连的 PubMed `med`） | 同左 |
| AI 摘要生成 | 跳过，保留并复用已验证的缓存摘要 | 自动为新增高相关文献生成中文结构化摘要/精读 |
| 校验策略 | `PLANTKIT_ALLOW_PARTIAL_DIGESTS=1`（新文献不阻断发布） | 同左；接口临时异常时发出 `::warning::` 并保留已验证缓存 |
| 预计月度费用 | **$0 / 月** | 视模型与篇数而定，轻量模型通常约 **$0.2–$2 / 月** |

### 配置 OpenAlex 检索密钥（两种模式均可选）

在仓库 **Settings → Secrets and variables → Actions → New repository secret** 添加 `OPENALEX_API_KEY`。可在 [OpenAlex 账户设置](https://openalex.org/settings/api-key) 管理密钥。

只有采集步骤会读取这个 Secret，用于主检索、引用追踪和 DOI 摘要补全。未配置时仍可匿名采集。公开网页的手动刷新和相近研究始终匿名访问。不要把密钥写入代码、网址或站点文件。

采集日志显示 `OpenAlex access: authenticated` 或 `anonymous`。遇到 HTTP 429 时，日志会标明可识别的限流原因。每日额度用完或服务要求等待超过 30 秒时跳过当前请求的重试，其他来源继续采集。可在 [用量页](https://openalex.org/settings/usage) 查看剩余额度。

### 配置 Mode B（可选）

前往仓库 **Settings** → **Secrets and variables** → **Actions**：

1. **Secrets** → **New repository secret**：
   - `OPENAI_API_KEY`：你的 OpenAI 兼容接口密钥（仅注入运行环境，绝不打印或写入产物）。
2. **Variables** → **New repository variable**：
   - `OPENAI_MODEL`：模型名称，例如 `gpt-4.1-mini` / `gpt-4o-mini`（仅允许字母、数字、`.`、`_`、`-`）。
   - `OPENAI_BASE_URL`（可选）：自定义 OpenAI 兼容 HTTPS 端点（默认 `https://api.openai.com/v1`，不得包含查询参数或凭证）。

> 费用估算说明：按每日新增 5–15 篇 `level === 3` 高相关文献、每篇摘要约 1.5k–3k tokens 计，使用轻量级模型每月成本极低；如在手动触发时勾选 `enable_fulltext`，仅对具备 Europe PMC 全文的高相关文献升级为精读（`xu-fulltext-1`），失败时自动回退摘要模式（`xu-abstract-1`）。

---

## 三、手动触发（`workflow_dispatch`）

在仓库 **Actions** → **PlantKit daily** → **Run workflow** 中可按需覆盖参数：

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `days` | `'30'` | 回溯抓取窗口天数（1–90 整数；超界自动回退 30） |
| `enable_fulltext` | `false` | 勾选后，在 Mode B 下启用 Europe PMC JATS 全文精读 |
| `digest_limit` | `'40'` | 单次运行最多生成/校验的 AI 摘要篇数（正整数） |

---

## 四、常见问题

- **为什么每天数据会累加而不丢失？**  
  工作流使用 `actions/cache@v4` 以 `discovery-v2-` 前缀缓存并恢复 `plantkit/data`，同时在抓取脚本内严格保留已验证摘要与 90 天滚动窗口（课题组成果永久保留）。
- **本地刷新提示 PubMed 不可达，云端会有问题吗？**  
  不会。GitHub Actions `ubuntu-latest` 位于海外网络环境，可稳定访问 PubMed `med`；本地浏览器刷新则继续自动绕过并由 Europe PMC 等源互补。
- **是否会自动覆盖仓库代码？**  
  不会。工作流采用最小权限（`contents: read`、`pages: write`、`id-token: write`），仅部署到 `github-pages` 环境并上传构建产物，不向仓库提交任何内容。
