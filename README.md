# 万境奇旅（Vantage）Solo 辅助台 — 纯逻辑基线版

核心逻辑与极简线框视图完全解耦，方便在其他电脑上继续二次开发与全面重构 UI/美术。

## 目录结构

- `public/core/` — **100% 无头核心逻辑**（零 DOM/样式依赖，可直接复用，换任何前端框架/UI 都不必改这里）
  - `dataStore.js`：防剧透地点摘要、全书多书卡牌索引
  - `disclosure.js`：三段式渐进披露状态机（分支确认 → 仅看费用 → 揭示正文与跳转）
  - `sessionStore.js`：对局/计时器/T-M-H/任务与命运卡/网格与 Boost/双端撤销/JSON 导出导入
  - `atlasGraph.js`：战争迷雾拓扑图、本局/跨局星图切换、多分量零碰撞布局、BFS/Dijkstra 算路
- `public/ui/` — 极简纯文本线框视图（`index.html`、`wireframe.css`、`app.js`，随时整套替换）
- `public/data/app-data.json` — 已清洗好的全量结构化数据（7,166 条故事书 + 1,713 张卡牌元数据）
- `data/build_data.py` — 原始 TTS 包转 `app-data.json` 的离线 ETL 脚本
- `tests/core.test.mjs` — Node 原生回归单测（8/8 通过）
- `server.mjs` — 零依赖本地静态与 `tts_pack` 图包服务
- `android/README.md` — Capacitor 打包独立离线安卓 APK 说明

## 在其他电脑上运行（需 Node.js ≥ 20）

```bash
# 1. 运行核心单元测试
node --test tests/core.test.mjs

# 2. 启动本地 Web 服务（默认端口 8765）
node server.mjs

# 如同时拷贝了 tts_pack 卡图与 PDF 目录，用环境变量指定路径即可显示原图与 PDF：
# macOS/Linux:
TTS_PACK_DIR=/path/to/tts_pack node server.mjs
# Windows PowerShell:
$env:TTS_PACK_DIR='D:\path\to\tts_pack'; node server.mjs
```

> 不挂 `tts_pack` 时，所有查书、防剧透渐进披露、对局记录、拓扑地图与路痴导航依然 100% 可用（仅卡图与 PDF 不可见）。

## 版权与 GitHub 仓库提醒

`public/data/app-data.json` 包含完整中文故事书正文，**上传 GitHub 请务必设为 Private（私有仓库）**，不要公开分发。
