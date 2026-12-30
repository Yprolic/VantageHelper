# 安卓 APK 打包说明（Capacitor / WebView 离线壳）

本项目的核心逻辑（`public/core/`）与极简视图（`public/ui/`）均为纯静态 ES Modules，且已内置 PWA（`manifest.json` + `sw.js`）支持离线缓存。

## 两种在安卓手机/平板上使用的方式

### 方式 A：零打包即用（推荐日常使用）
1. 在 NAS 启动 `node server.mjs`（默认端口 `8765`）；
2. 手机浏览器打开 `http://<NAS局域网IP>:8765/`；
3. 点浏览器菜单「添加到主屏幕（PWA）」，即可以全屏 App 形态运行并离线缓存故事书数据与访问过的卡图。

### 方式 B：打包为独立离线安卓 APK（Capacitor）
> 注：当前 NAS 环境未安装 Android SDK / Gradle，以下脚本在装有 Node 22 + JDK 21 + Android SDK 的开发机上可直接一键出包：

```bash
# 1. 初始化 Capacitor（使用现有 public/ 作为 webDir）
npm init -y
npm i @capacitor/core @capacitor/cli @capacitor/android
npx cap init "VantageHelper" "com.vantage.helper" --web-dir public

# 2. 若需完全离线内嵌卡图，将 tts_pack/thumbs 与 tts_pack/cards 复制到 public/tts_pack/
#    （只拷 thumbs 约数十 MB，全量 cards + PDF 体积较大按需拷贝）

# 3. 生成安卓工程并构建 Debug APK
npx cap add android
npx cap sync android
cd android && ./gradlew assembleDebug
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
```
