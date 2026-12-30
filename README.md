# 万境奇旅 · VantageHelper

> **免责声明 / Disclaimer**
>
> 本项目仅作为实体桌游《万境奇旅 / Vantage》的**个人离线辅助程序**（用于故事书查阅、对局记录、星图轨迹与原书校对），**不包含也无法替代实体桌游本体**。
> 原桌游名称、规则、美术素材、故事书文本及相关知识产权均归原作者与发行方所有。请支持正版实体桌游；本项目及配套资源包仅供已拥有实体桌游的玩家个人学习与离线辅助使用，严禁任何形式的商业用途或二次售卖。

> **开发状态提示**
>
> - 本项目**仍在持续开发中**，功能与界面会随实玩反馈继续迭代。
> - **Android（安卓）客户端目前不可用**（暂未完成移动端适配与打包验证，请勿下载安装）。
> - **PC 客户端与 Web 端均需导入独立离线资源包后才能正常游玩**：若启动时未检测到本地资源，程序会直接弹出强引导要求导入资源包。

---

## 1. 下载离线资源包（必选）

PC 客户端与 Web 轻量部署均不包含卡图与原书 PDF，首次使用前请先下载离线资源包 `vantage-assets-v1.zip`（约 417 MB，含 1,713 张高清卡图、1,713 张缩略图、10 本原书 PDF 与 SHA-256 校验清单）：

- **文件名**：`vantage-assets-v1.zip`
- **百度网盘链接**：https://pan.baidu.com/s/1mtZs6bWE6xbP5t_Xb8X9Vw?pwd=4khc
- **提取码**：`4khc`
- **ZIP SHA-256**：`e46462acb7e4e7b4b9714252b0c7e927acce9f3b216463ed68cc4df02f3a4cfe`

> 一次导入后资源会持久化保存在本地（PC 存在应用数据目录，Web 存在浏览器 IndexedDB），后续覆盖升级客户端或刷新网页均自动复用，无需重复导入。

---

## 2. 安装、下载与部署方式

### 方式一：PC（Windows）客户端（推荐）

1. 前往本仓库 **GitHub Releases** 页面，下载最新版本的 Windows 安装包（`.exe` / `.msi`）。
2. 双击安装并启动 **VantageHelper**。
3. 首次打开时会自动弹出「请先导入离线资源包」强引导窗口，点击 **「选择离线资源包 (.zip) 导入」** 并选中刚下载的 `vantage-assets-v1.zip`（或已解压目录），等待校验导入完成即可开始游玩。

### 方式二：Web 端（自部署 / 局域网 / 静态托管）

Web 端支持以下两种资源加载方式：

#### A. 纯静态部署 + 浏览器直接导入（零服务端配置）

适合部署到 GitHub Pages、Cloudflare Pages、Vercel 或任意静态文件服务器：

~~~sh
bun install --frozen-lockfile
bun run build
~~~

将生成的 `dist/` 目录发布到静态托管服务，打开网页后会自动弹出强引导窗口，选择本地的 `vantage-assets-v1.zip` 导入到浏览器本地存储（IndexedDB）即可离线游玩。

#### B. 本地 / NAS 局域网运行（支持服务端直挂免导入）

需要 Node.js 22+ 与 Bun 1.5+：

~~~sh
git clone https://github.com/Yprolic/VantageHelper.git
cd VantageHelper
bun install --frozen-lockfile
bun run build
bun run start
~~~

默认监听 `http://127.0.0.1:8765`（可通过环境变量 `HOST=0.0.0.0 PORT=8765` 对局域网开放）。

- 若未在服务端放置资源文件，浏览器打开页面后直接按强引导导入 `vantage-assets-v1.zip` 即可。
- 若希望局域网内多台设备免导入直接使用，可将 `vantage-assets-v1.zip` 解压到仓库内的 `tts_pack/` 目录（或通过 `TTS_PACK_DIR=/path/to/tts_pack` 指定路径）后再启动服务。服务优先级为：`TTS_PACK_DIR` > `dist/tts_pack` > 仓库内 `tts_pack`。

### 方式三：Android（安卓）

- **当前不可用（开发中）**，暂不建议自行构建或安装 APK。

---

## 3. 使用说明

- **开局流程**：初次进入默认 Solo。从故事书的 `000` 进入 `001` 选择逃生舱，也可在故事书或地图检索栏输入 `002` 或 `0002` 直接查阅参考卡。在桌面掷两颗技能骰后点选对应图标，选齐后点击「一键降落」记入地图与日志。
- **故事书与校对**：参考卡不计入地图，可随时按书目和编号查阅条目，或点击「校对原书」直达对应 PDF 页码。
- **地点牌查看**：实际到达后自动展示完整地点牌；点地图空白处、按 `Esc` 或操作右栏可收至左下角，小窗支持重看或折叠。
- **四向移动**：点击地图上可直达的虚线编号，或使用底栏「四向离开」。数字方向先确认公开编号与 1 费移动；星号方向须查阅离开故事书。
- **地图与标记**：拖动平移，滚轮或双指缩放；点击百分比在总览与常规视图间切换；`⌘K / Ctrl+K` 检索已探索地点、区域、印章和便签；点击已踏足地点可看原图、记录区域（A–P）、添加印章/便签与规划路线。
- **存档与备份**：对局保存在当前客户端或浏览器本地存储中，跨设备或清理浏览器数据前请在「对局」面板导出 JSON 备份。

---

## 4. 开发、验证与资源打包

使用 Node.js 22+、Bun 1.5、Vue 3 与 Tauri v2：

~~~sh
bun run dev                 # 开发热更新
bun run test                # 运行单元测试
bun run data                # 从元数据与 OCR 快照重建 public/data/app-data.json
bun run smoke               # Chrome 端到端冒烟验证
~~~

### 独立离线资源包打包与校验

静态重资源（`cards/`、`thumbs/`、`assets/*.pdf` 与 SHA-256 `manifest.json`）独立输出到 `.gitignore` 忽略的 `release-artifacts/`：

~~~sh
bun run pack:assets
node scripts/pack-assets.mjs --verify=release-artifacts/vantage-assets-v1.zip
~~~

### 本地构建 Tauri 原生客户端

需要安装 Rust 与对应平台构建工具链。Tauri v2 通过 `beforeBuildCommand`（`bun run build:tauri`）先运行 Vite，再按 `BUNDLE_MODE` 决定是否内置静态资源：

- `BUNDLE_MODE=none`（默认，轻量客户端，启动后引导导入离线资源包）
- `BUNDLE_MODE=full`（`bun run build:bundle`，本地全量离线包）
- `BUNDLE_MODE=lite`（`bun run build:bundle:lite`，本地精简离线包，仅缩略图与 PDF）

~~~sh
bun run tauri build
~~~

### 可选：OCR 快照重建

日常运行 `bun run data` 直接读取 `data/ocr-rebuilt-stories.json`（八本书共 7,165 条记录，另有一条非 PDF 记录）。如需重新识别（需 macOS、Swift、Poppler `pdfimages` 与完整 `tts_pack`）：

~~~sh
python3 -m venv tmp/ocr-env
tmp/ocr-env/bin/python -m pip install rapidocr-onnxruntime==1.4.4 onnxruntime==1.32.0 numpy==2.4.6 opencv-python==4.14.0.94
tmp/ocr-env/bin/python scripts/ocr/run_full_ocr.py
tmp/ocr-env/bin/python scripts/ocr/build_rebuilt_stories.py
~~~
