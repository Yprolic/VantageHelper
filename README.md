# 万境奇旅 · Vantage

使用 Node.js 22+、Bun 1.5 和 Vue 3。开发时运行 `bun run dev`。本地生产预览运行以下命令。

~~~sh
bun install --frozen-lockfile
bun run build
bun run start
~~~

打开 <http://127.0.0.1:8765>。可用 PORT 更换端口。服务优先读取 TTS_PACK_DIR，其次是 dist/tts_pack，最后是仓库内的 tts_pack。

## 操作

- 初次进入默认 Solo。从故事书的 000 进入 001，再选择逃生舱。也可在故事书或地图检索栏输入 002 或 0002，直接进入同一张参考卡。
- 在桌面掷两颗技能骰，分别点选对应图标。顺序不限，同面可以保留或重掷，点选其他图标即可改选。选齐只显示对应结果，点击「一键降落」才记入地图与日志。已登记位置的玩家可查阅参考卡，重新开局请新建对局。
- 参考卡不计入地图。可随时按书目和编号查阅条目，或点击「校对原书」直达对应 PDF 页码。
- 实际到达后自动展示完整地点牌。点地图空白处、按 Esc 或操作右栏可收至左下角。小窗可重看或折叠，下一次到达时重新展开。
- 点击地图上从当前位置可直达的虚线编号，或使用底栏和「四向离开」。数字方向先显示公开编号和 1 费移动，确认才记入对局。星号方向须查离开故事书。费用条显示抵扣前的挑战骰数量，实际按剩余费用投骰。
- 拖动平移，滚轮或双指缩放。点击百分比在总览与常规视图间切换。⌘K / Ctrl K 检索已探索的地点、大区、便签和标签。点击已踏足地点可看原图、编辑跨局便签和规划路线。
- 仅本局与跨局叠加按各自的已知信息显示。费用不明的路径按 4 估算，默认排除一次性剧情跳转。仅在实际执行行动后揭示并登记结果。
- 对局保存在当前浏览器和站点的本地存储，跨浏览器或更换端口前请导出 JSON。导入会替换本机数据。撤销按当前对局日志倒序执行。

## 验证与生成

~~~sh
bun run test
bun run data
bun run build:bundle
bun run build:bundle:lite
bun run smoke
~~~

smoke 使用已安装的 Chrome、独立临时浏览器配置和随机本地端口验证当前 dist。已有数据可直接使用。重建需要 Python 3.9+ 和完整资源包，可用 TTS_PACK_DIR 指定根目录。数据入口依次执行元数据转换、按 UID 校验并合入 OCR 快照、引用提取、勘误和地图布局，在所有步骤通过后更新 public/data/app-data.json。保留原始 UID 以兼容存档。

### 可选的 OCR 快照更新

日常运行 `bun run data` 直接读取 `data/ocr-rebuilt-stories.json`。八本书共 7,165 条记录，另有一条非 PDF 记录。页码从 1 开始，`ocr_exact` 来自识别对齐，`existing` 沿用已校对页码，`inferred` 仅作邻页定位。原书可能同时展示其他条目。

重新识别需要 macOS、Swift、Poppler 的 pdfimages 和仓内完整 tts_pack。投票脚本通过 Git 读取固定的 Stage 1 基线（228d1d0），浅克隆需先补齐该提交。以下命令在仓库根目录执行，识别图片和中间文件只写入已忽略的 tmp/ocr。

~~~sh
python3 -m venv tmp/ocr-env
tmp/ocr-env/bin/python -m pip install rapidocr-onnxruntime==1.4.4 onnxruntime==1.32.0 numpy==2.4.6 opencv-python==4.14.0.94
tmp/ocr-env/bin/python scripts/ocr/run_full_ocr.py
tmp/ocr-env/bin/python scripts/ocr/build_rebuilt_stories.py
~~~

不同系统版本的 Vision 输出和运行耗时可能变化。核对汇总指标后，将 tmp/ocr/ocr-rebuilt-stories.json 复制到 data/，再执行 `bun run data` 和 `bun run test`。

Tauri v2 通过 `beforeBuildCommand`（`bun run build:tauri`）先运行 Vite，再按 `BUNDLE_MODE` 准备可选静态资源：

- `BUNDLE_MODE=none`（**默认，GitHub Release 轻量客户端**）：仅内置程序与 `data/app-data.json`，不打入 `cards/`、`thumbs/` 与 `assets/*.pdf`，安装包大幅瘦身；首次使用时在客户端内导入独立离线资源包，后续覆盖升级客户端自动保留并复用。
- `BUNDLE_MODE=full`（`bun run build:bundle`）：本地离线全量包，附带高清卡图、缩略图与原书 PDF。
- `BUNDLE_MODE=lite`（`bun run build:bundle:lite`）：本地精简离线包，仅附带缩略图与原书 PDF。

### 独立离线静态资源包（仅素材变更时重打）

静态重资源（`cards/`、`thumbs/`、`assets/*.pdf` 与含 SHA-256 清单的 `manifest.json`）独立打包到被 `.gitignore` 忽略的 `release-artifacts/`，适合通过网盘分发：

~~~sh
bun run pack:assets
node scripts/pack-assets.mjs --verify=release-artifacts/vantage-assets-v1.zip
~~~

原生构建还需要 Rust 及相应平台的开发工具。

~~~sh
bun run tauri build
~~~
