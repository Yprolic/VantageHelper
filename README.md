# 万境奇旅 · VantageHelper

> **免责声明 / Disclaimer**
>
> 本项目仅作为实体桌游《万境奇旅 / Vantage》的**个人离线辅助程序**（用于故事书查阅、对局记录、星图轨迹与原书校对），**不包含也无法替代实体桌游本体**。
> 原桌游名称、规则、美术素材、故事书文本及相关知识产权均归原作者与发行方所有。请支持正版实体桌游；本项目及配套资源包仅供已拥有实体桌游的玩家个人学习与离线辅助使用，严禁任何形式的商业用途或二次售卖。

> **多端可用状态**
>
> - **Android 原生竖屏版（ARM64 APK）现已正式可用**：专为手机竖屏单手实玩设计，与 Windows 桌面客户端、Web / GitHub Pages 网页版共同支持三端离线游玩。
> - **三端客户端均采用轻量本体 + 独立离线资源包架构**：故事书数据与星图逻辑均内置，首次使用前导入一次 `vantage-assets-v1.zip` 即可持久化本地复用，后续升级无需重复导入。
> - 本项目持续随实玩反馈迭代，跨设备迁移可使用内置的「数据与存档管理」（支持 `.json` 文件与一键剪贴板文本双通道导入导出）。

---

## 1. 下载离线资源包（必选）

PC 客户端、Android APK 与 Web 轻量部署均不包含卡图与原书 PDF，首次使用前请先下载离线资源包 `vantage-assets-v1.zip`（约 417 MB，含高清卡图、缩略图、原书 PDF 与 SHA-256 校验清单）：

- **文件名**：`vantage-assets-v1.zip`
- **百度网盘链接**：https://pan.baidu.com/s/1mtZs6bWE6xbP5t_Xb8X9Vw?pwd=4khc
- **提取码**：`4khc`
- **ZIP SHA-256**：`e46462acb7e4e7b4b9714252b0c7e927acce9f3b216463ed68cc4df02f3a4cfe`

> 一次导入后资源会持久化保存在本地（Windows / Android 存在应用数据目录，Web 存在浏览器 IndexedDB），后续覆盖升级客户端或刷新网页均自动复用，无需重复导入。

---

## 2. 安装、下载与部署方式

### 方式一：Android（安卓）原生竖屏版（正式可用）

专为手机竖屏单手实玩打造的原生级体验，内置：

- **启动主屏**：快速「继续冒险」「新的冒险」「浏览地图」与历史归档切换；
- **4 步单手开局指引**：选角色 -> 选难度 -> 双骰定使命 -> 选逃生舱双骰着陆，全程拇指可达；
- **掌机十字键操控台**：左十字键（四向移动与星号离开）、右六技能胶囊、底部浮凸三主 Tab（日志 / 读书 / 对局），上方支持卡图与局内星图一键互切；
- **全屏浏览地图与几何印章**：支持全历史图鉴检索、节点底部抽屉预览与 6 种几何印章标记；
- **暖 / 亮 / 暗三主题自适应**：全界面与自定义图标随主题无感切换。

**安装与导入步骤**：

1. 前往本仓库 **GitHub Releases** 页面，下载最新版本的 **`VantageHelper-arm64.apk`** 并在安卓手机安装。
2. 将下载好的 `vantage-assets-v1.zip` 存放在手机本地目录（如「下载 / Downloads」或百度网盘本地下载目录）。
3. 首次打开 **VantageHelper** 后，按弹窗提示点击 **「选择离线资源包 (.zip) 导入」**，在系统文件选择器中选中 `vantage-assets-v1.zip`，等待流式解压与 SHA-256 校验完成即可离线游玩（后续覆盖安装新版本 APK 自动保留资源包与存档）。

### 方式二：PC（Windows）桌面客户端

1. 前往本仓库 **GitHub Releases** 页面，下载最新版本的 Windows 安装包（`.exe` / `.msi`）。
2. 双击安装并启动 **VantageHelper**。
3. 首次打开时会自动弹出「请先导入离线资源包」引导窗口，点击 **「选择离线资源包 (.zip) 导入」** 并选中 `vantage-assets-v1.zip`（或已解压目录），等待校验导入完成即可开始游玩。

### 方式三：Web 端（GitHub Pages / 自部署 / 局域网）

Web 端支持以下两种资源加载方式：

#### A. 纯静态部署 + 浏览器直接导入（零服务端配置）

适合部署到 GitHub Pages、Cloudflare Pages、Vercel 或任意静态文件服务器：

~~~sh
bun install --frozen-lockfile
bun run build
~~~

将生成的 `dist/` 目录发布到静态托管服务，打开网页后按引导选择本地的 `vantage-assets-v1.zip` 导入到浏览器本地存储（IndexedDB）即可离线游玩。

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

- 若未在服务端放置资源文件，浏览器打开页面后直接按引导导入 `vantage-assets-v1.zip` 即可。
- 若希望局域网内多台设备免导入直接使用，可将 `vantage-assets-v1.zip` 解压到仓库内的 `tts_pack/` 目录（或通过 `TTS_PACK_DIR=/path/to/tts_pack` 指定路径）后再启动服务。服务优先级为：`TTS_PACK_DIR` > `dist/tts_pack` > 仓库内 `tts_pack`。

---

## 3. 使用说明与跨端存档迁移

- **开局流程**：初次进入默认 Solo。桌面端可从故事书 `000` 进入 `001` 选择逃生舱，移动端直接走 4 步单手开局指引；在桌面掷两颗技能骰后点选对应图标，点击「一键降落」记入地图与日志。
- **故事书与校对**：参考卡不计入地图，可随时按书目和编号查阅条目；支持掷骰前正文封印防剧透，桌面端与 Web 端可直达对应原书 PDF 页码校对。
- **地点牌查看**：实际到达后展示地点卡图；支持实拍提亮校准与全屏放大，跨局叠加模式下仅显示过往路径而不剧透未踏足卡面，切至「浏览地图」可全图鉴赏历史已访地点。
- **四向移动**：点击地图直达出口或移动端掌机十字键；数字方向先确认 1 费移动，星号方向查阅离开故事书。
- **全端存档导入与导出**：
  - 入口位于 **「对局」Tab 底部「数据与存档管理」**（与「离线资源包」同级）。
  - **导出**：支持导出标准 `.json` 备份文件（`vantage-save-YYYYMMDD-HHMMSS.json`），并全端提供 **「复制存档 JSON」** 一键剪贴板备份，手机与电脑间通过聊天工具转发文本即可秒速迁移。
  - **导入**：支持 **「从文件导入」**（安卓端兼容系统文件管理器直接选 `.json`）与 **「粘贴文本导入」**，兼容历史 `v1/v2` 格式；导入前会自动校验并预览对局数与历史已访地点数，解析失败绝不破坏本机原存档。

---

## 4. 开发、验证与资源打包

使用 Node.js 22+、Bun 1.5、Vue 3 与 Tauri v2：

~~~sh
bun run dev                 # 开发热更新
bun run test                # 运行单元测试
bun run data                # 从元数据与 OCR 快照重建 public/data/app-data.json
bun run smoke               # Chrome 桌面端端到端冒烟验证
bun run smoke:mobile        # Chrome 移动端（390x844 & 360x780 三主题）冒烟验证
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
