# 植研集 · 分子绘图 0.2.0

独立 Windows x64 免安装试用包。桌面工作台使用开源 PyMOL 自带的 Qt OpenGL 画布。离线指令和可选模型只修改允许的显示属性。保存时开单独的本地渲染进程，生成图、会话、附带原文件的可复现脚本。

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

启动器测试在临时目录用最小模块检查两个真实 EXE 的启动参数和工作目录。单元测试只访问本机临时回环接口。界面测试需要能建立 OpenGL 上下文的图形桌面，在透明窗口中运行。mouse.py 测试三个窗口尺寸下的点选、旋转和后续重绘。smoke.py 导出示例，再由 classic.py 在经典界面读取生成的会话。仅运行自己信任的程序、会话和脚本。

0.1.0 在 Windows 上的多重采样画布中，点选后再次重绘可导致 OpenGL 驱动访问冲突。从 0.1.1 起关闭中文画布的多重采样，保留原生点选和独立导出进程的抗锯齿设置。回归测试需先在默认尺寸下单击、等待选取完成，再拖动并核对视角与新帧。

## 实现说明

- src/start.c 根据程序所在位置启动内置解释器，不改变系统环境变量。
- src/desk.py 区分工作台、经典界面和无界面渲染。
- src/studio.py 处理画布、文件、视角、撤销、模型请求和渲染进程。
- src/scene.py 负责离线指令、参数验证、显示和导出。
- src/assistant_api.py 可选的 Chat Completions 文本接口，按需发送最近六轮对话、指令与有限场景摘要，可通过 Windows DPAPI 保存凭据。
- src/structures.py 负责本地格式、解压大小限制和 RCSB、AlphaFold DB 的 HTTPS 获取。
- build.py 使用独立动态库、保留依赖元数据和许可文件，并附带 PyMOL 许可声明。

许可与使用范围见 Guide.txt 及生成包内使用说明和 licenses 目录。PyMOL is a trademark of Schrodinger, LLC.
