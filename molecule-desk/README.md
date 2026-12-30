# 植研集 · 分子绘图 0.7.2

独立 Windows x64 免安装试用包。桌面工作台使用开源 PyMOL 自带的 Qt OpenGL 画布。离线指令在本地执行，在线模型可调用13 种经参数校验的工具。保存时开单独的本地渲染进程，生成图、会话、附带原文件的可复现脚本。

## 0.7.2 Bio-Codex

拖动分隔条调节画布和助手宽度。画布上方的「外观与组分 ⚙」打开独立非模态设置窗，下方可复制图片、导出工程或另存其他格式。

右侧「Codex · 生物助手」提供离线中文指令、在线模型 Agent 和本机 Codex 生物引擎。旧版已启用的在线设置自动沿用。两个模型引擎共用 13 个工具和 8 项技能。输入 / 选择顶刊插画、结合面、结构域分色、搜基因比对、置信度诊断、点突变、多视角组图或结构解读。点右上角「?」或欢迎页「查看全部能力与示例」可浏览提问示例，点「填入」后可编辑，回车发送。可附本轮资料，文本最多 6000 字，PDB/CIF 仅取头部元数据，PDF 仅引用文件名。

输入 / 后继续输入关键词筛选技能，↑↓ 选择，回车或 Tab 填入，Esc 收起。回形针用于附加本轮资料。右上角滑杆打开设置，最多可填 300 字绘图偏好，随请求发给所选模型。切换引擎保留对话和草稿。

点时钟查看、恢复或删除会话。点「＋」或打开新主结构时自动另开对话。最近 30 个会话各保留最多 100 轮，明文存于 %LOCALAPPDATA%\PlantKit\MoleculeDesk\conversations.json，含问题、附件名、工具步骤、回复和错误。恢复后请核对当前画布，程序不会重放操作或切换结构。继续提问会将最近六轮问答发给当前模型。

本机模式需已登录的 Codex CLI（验证版本 0.180.0），仍需联网。每轮在 %LOCALAPPDATA%\PlantKit\MoleculeDesk\bio_codex 中启动临时只读会话，复用 CODEX_HOME 登录，禁用 shell、应用、插件和外部技能发现，忽略用户配置、规则、记忆和通用项目说明。生成生物专用 AGENTS.md 与8 份 SKILL.md，将同源角色和所选流程随本轮上下文从 stdin 传入。后续轮次携带最近六轮问答，不重发原附件。

「更多」和「Codex 生物助手设置」可复制外部 MCP 配置。内置解释器以 `-I -B -X utf8 -m desk --mcp` 启动标准换行分隔 JSON-RPC stdio 适配器。外部工具通过当前用户设置目录的 live_mcp.json 连接最近打开的工作台，关窗清理凭据。只向可信客户端开放，拥有该文件读取权限的进程能读取和操作结构。内置 Codex 单独传递本轮连接信息，工具修改按轮撤销，外部 MCP 按调用撤销。

## 结构分析和视觉审图

在「Codex 生物助手设置」中连接兼容 OpenAI Chat Completions 的服务。试试“分析 C 链与 A、B 链的接触，画成界面特写，再检查遮挡”。助手可查结构、搜索序列、测距、分析界面、绘制特写、调整样式、编辑结构、检索并叠合在线结构、审图调视角。在线模型默认每轮最多 16 步工具调用，设置中可改为 6–30 步。达到上限后可点「继续完成画面调整」接着审图。首轮工具请求返回 HTTP 400 时切换到单次 JSON 绘图模式。点击「停止」保留已执行的修改，Ctrl+Z 整轮撤销。

- `style_region` 可为主结构的 1–16 个链区间分别分色、指定表示或加标签，例如 A:120-135,148。支持将其余聚合物淡化。
- `align_structures` 支持 auto、align、super 和 cealign。可只按特定链或结构域叠合，RMSD 只反映匹配部分。CE 统计引导原子数。
- `analyze_confidence_or_bfactor` 按链统计 Cα 值，列出低 pLDDT 或高 B 因子的连续区段。低置信度不能证实无序，B 因子也受实验与精修影响。
- `manage_view_and_export` 将候选机位同步到「视角与工具 → 已存机位」。机位保存视角，打开新主结构后清空。可按要求导出 300 dpi 光追 PNG，默认宽 2400 像素，范围 900–4500，保存到上次导出工程或用户图片目录下的 PlantKit。重名自动编号。

模型会收到本轮指令、最近六轮对话、场景摘要和所调用工具的结果，可能含序列、残基编号与实测距离。「允许发送画布预览截图供模型视觉审图与自动调视角」默认勾选，可关闭。涉密研究请使用离线指令。极性接触只按距离筛选，不能据此确定氢键或亲和力。

## 右键菜单与结构编辑

右键按原子、残基、链或对象调整显示、颜色和视角，也可复制、提取、平移、拖拽或清理结构。悬浮文字批注落在所点原子或当前视图中心。「组分」可显隐、聚焦和删除新对象。Ctrl+Z 可恢复场景快照。开源构建使用 PyMOL Sculpt 做局部几何松弛，限 400 个原子以内，不含 MMFF 能量最小化。

Shift + 右键在画布内打开完整的原版 PyMOL 黑框菜单。「更多」可将它设为默认右键菜单。两种模式均可按住右键拖动缩放。

顶部保留「搜基因 / 结构库」「打开文件」「更多」。画布下方点链色块改色，点「序列」或「PyMOL>」展开抽屉。点选残基后显示操作条，按 Esc 清除。视角、机位、点选粒度和测距都在「视角与工具」。点「外观与组分」可选择「外观」「组分」「模板」。导出按钮右侧的 ▾ 菜单可改图片宽度、另存其他格式或打开上次导出的工程。

## 搜植物基因，直拉结构

在线检索、补全 PDB 标题、下载结构或 PAE 时，进度条会自动显示。点「取消」可立即继续编辑，后台请求返回后会丢弃结果。

按 Ctrl+F 打开「搜基因 / 结构库」。输入 BAK1、SERK3、AT4G33430、OsBRI1 或英文蛋白名称，可按物种筛选 UniProt 条目。选定蛋白后，右侧列出 UniProt 收录的全部 PDB 交叉引用，显示方法、分辨率和链覆盖区段。双击实验结构或点击 AlphaFold 全长预测模型即可载入。勾选对比选项可叠合并查看 RMSD。

也可粘贴 RCSB、AlphaFold DB、UniProt 网页链接，或向助手输入“查找拟南芥 AT4G33430 的结构”。助手在本机识别检索指令，数据库查询需要联网，无需配置 AI。拖入 AlphaFold Server 或 ColabFold 预测 ZIP 可离线打开首选模型及随附的 PAE 热图。

## 出图与分析

内置开源 PyMOL 3.2，长期免 License、无水印。使用「外观」选择球棍、N→C 彩虹渐变、B 因子胖瘦管、立体螺旋、二硫键和四种光追风格。论文模板可计算定性真空表面静电势。点选蛋白质残基可做虚拟点突变，Ctrl+Z 恢复原结构。

「更多 → PAE 预测误差热图」联动 AlphaFold DB 结构与误差矩阵。「打开文件」可叠加 MRC、MAP 或 CCP4 网格。支持摇摆、最近打开、Ctrl+S 保存会话和 FASTA、PDB、CIF、STL、OBJ、360° GIF 导出。科学解释与限制见 [使用说明](Guide.txt)。

## 交互

点选与序列双向联动，右键打开菜单，右拖缩放，Shift 加滚轮调整裁切。支持连续两点测距、机位书签、光追预览和 Ctrl+Shift+C 复制图片。助手显示多轮记录，可引用当前选区。助手只可通过预定义工具修改场景。

底部 PyMOL>（Ctrl+`）接受本地可信命令，包括 Python。Ctrl+Z 只撤销场景修改。使用本地命令、选区样式或测距后，导出的 PML 加载同目录的 figure.pse 恢复画面，不重跑本地命令。选择、命令和对话记录的使用范围见使用说明。

## 重新构建

构建机需要 64 位 Windows、Python 3.13、Pillow、w64devkit 的 gcc 和 windres。初次构建从 Python 官网和 PyPI 获取固定版本，核对 build.py 中的 SHA-256。构建直接读取 ../plantkit/handbook/pymol-8wec.zip 并核对 8WEC 摘要，从 ../plantkit/data/discovery.json 提取植物和固氮结构目录。打包后的运行机无需安装这些构建工具。

在本目录运行以下 PowerShell 命令。选择新的暂存目录，ZIP 和校验文件输出到暂存目录。已生成同版本 ZIP 时请先按需要归档。

```powershell
$stage = Join-Path 'D:\codex-work\.tmp' ('molecule-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage
$env:TEMP = $stage
$env:TMP = $stage
python .\build.py $stage --pack
```

已有可信且版本一致的解压包时，可用 <code>python .\build.py $stage --reuse-runtime "D:\路径\MoleculeDesk\runtime" --pack</code> 复用运行时。该模式检查关键文件，完整供应链校验使用上面的默认构建。

再次更新自有程序与说明，可在同一暂存目录上运行 `python .\build.py $stage --refresh --pack`。依赖、许可证或示例更新时需从新目录构建。

## 验收

```powershell
$dir = Join-Path $stage 'MoleculeDesk'
$py = Join-Path $dir 'runtime\python.exe'
$results = Join-Path $stage '验收 记录'
python .\tests\launchers.py $dir
& $py -I -B -X utf8 .\tests\test_desk.py
& $py -I -B -X utf8 .\tests\mouse.py $results
& $py -I -B -X utf8 .\tests\smoke.py $results
& $py -I -B -X utf8 .\tests\classic.py $results
```

启动器测试在临时目录用最小模块检查两个真实 EXE 的启动参数和工作目录。单元测试只访问本机临时回环接口。界面测试需要能建立 OpenGL 上下文的图形桌面，在透明窗口中运行。所有测试均使用独立临时 LOCALAPPDATA。mouse.py 在三个窗口尺寸下检查点选、标注重绘、右键菜单、右拖缩放和旋转，并在默认尺寸实测两点测距。smoke.py 导出示例，再由 classic.py 在经典界面读取生成的会话。仅运行自己信任的程序、会话和脚本。

0.1.0 在 Windows 上的多重采样画布中，点选后再次重绘可导致 OpenGL 驱动访问冲突。从 0.1.1 起关闭中文画布的多重采样，保留原生点选和独立导出进程的抗锯齿设置。回归测试需先在默认尺寸下单击、等待选取完成，再拖动并核对视角与新帧。

## 实现说明

- src/start.c 根据程序所在位置启动内置解释器，不改变系统环境变量。
- src/desk.py 区分工作台、经典界面、无界面渲染和 MCP 服务。
- src/mcp_server.py 负责回环桥及 stdio 协议，src/codex_engine.py 管理本机 CLI，src/bio_skills.py 提供共享技能与资料摘录。
- src/sidebar.py 绘制工具栏图标、技能候选和历史面板，src/conversations.py 管理本地会话。
- src/studio.py 处理画布、文件、视角、撤销、模型请求和渲染进程。
- src/scene.py 负责离线指令、参数验证、显示和导出。
- src/assistant_api.py 处理流式对话、工具循环、图像观察和 Windows DPAPI 凭据。
- src/agent.py 定义13 种工具及验证逻辑，联网工作由后台线程执行，PyMOL 和画布操作由主线程执行。
- src/tools3d.py 调用 PyMOL 突变向导和密度等值网格，src/pae.py 用 NumPy 与 Qt 绘制 PAE。
- src/exports.py 生成轻量文件、旋转 GIF 和三维网格。开源构建通过 COLLADA 三角化导出 STL/OBJ。
- src/structures.py 负责本地格式、预测压缩包、解压大小限制和 UniProt、RCSB、AlphaFold DB 的 HTTPS 获取。
- build.py 使用独立动态库、保留依赖元数据和许可文件，并附带 PyMOL 许可声明。

许可与使用范围见 Guide.txt 及生成包内使用说明和 licenses 目录。PyMOL is a trademark of Schrodinger, LLC.
