# PN51 本地 Android APK 构建与 CI 指南

本文档记录在 PN51 主机（Ubuntu 26.04 x86_64）上编译 Android 原生 APK 的标准命令、环境依赖以及接入自动化 CI 流水线的方式。

---

## 1. 快速使用

在仓库根目录直接运行：

```bash
# 标准 Release 构建（默认架构 arm64-v8a，产物输出至 .test-artifacts/apk/）
npm run build:apk

# 构建并自动安装到当前连接的 ADB 设备（若已连接 Redmi K30 等手机）
npm run build:apk:install
```

或者使用自定义参数：

```bash
# 查看所有支持的选项
bash scripts/build_android_apk.sh --help

# 构建 Debug 版本
bash scripts/build_android_apk.sh --type=debug

# 强制重新生成原生工程 (expo prebuild) 并执行 Gradle clean 构建
bash scripts/build_android_apk.sh --prebuild --clean

# 构建全架构通用包
bash scripts/build_android_apk.sh --arch=all
```

---

## 2. 工具链与温控约束

### 工具链路径
PN51 本机专用的 Android 工具链部署于用户目录，不污染系统全局环境：
- **JDK 17**: `~/.local/share/novel-android/jdk17`
- **Android SDK**: `~/.local/share/novel-android/sdk`（包含 `platform-tools` (adb), `platforms/android-36`, `build-tools/36.0.0`, `ndk/27.1.12297006`, `cmake/3.22.1`）

### 硬件保护与并发限制
为了保护 PN51 迷你主机的功耗与散热预算（见 `~/.zshrc.local`），构建脚本默认限制以下并发数：
- `GRADLE_WORKERS=4`
- `CMAKE_BUILD_PARALLEL_LEVEL=4`
- `MAKEFLAGS="-j4"`

---

## 3. 构建产物说明

构建成功后，产物自动归档至：
- **版本归档包**：`.test-artifacts/apk/yaoge-novel-<commit-sha>-<arch>.apk`
- **最新版本软别名**：`.test-artifacts/apk/app-latest.apk`
- 签名信息：当前阶段使用与手机已安装版本兼容的 `Android Debug` 密钥（证书指纹 SHA-256 为 `fac61745...`），可在真机直接执行 `adb install -r` 覆盖升级而无需卸载数据。

---

## 4. 接入 CI 流水线（Self-hosted Runner 方案）

若希望远程 Git Push / PR 自动由 PN51 打包 APK，可将 PN51 配置为 GitHub Actions 的 Self-hosted Runner：

### 4.1 在 PN51 上安装 GitHub Runner
在 GitHub 仓库 Settings -> Actions -> Runners -> New self-hosted runner 按照指引安装并配置：
```bash
# 建议标签增加：self-hosted, linux, x64, pn51
./config.sh --url https://github.com/atang-sp/novel-mvp --token <TOKEN> --labels self-hosted,linux,pn51
./run.sh
```

### 4.2 GitHub Actions 配置文件示例
创建 `.github/workflows/build-apk.yml`：
```yaml
name: Build Android APK (PN51)

on:
  workflow_dispatch:
  push:
    tags:
      - 'v*'

jobs:
  build-apk:
    runs-on: [self-hosted, pn51]
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: npm
      - run: npm ci
      - run: npm ci
        working-directory: mobile
      - name: Build APK
        run: npm run build:apk
      - name: Upload APK Artifact
        uses: actions/upload-artifact@v4
        with:
          name: yaoge-novel-apk
          path: .test-artifacts/apk/*.apk
```
