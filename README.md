<p align="center"><img src="src-tauri/icons/icon.png" alt="AudioLabel" width="112" /></p>
<h1 align="center">AudioLabel</h1>
<p align="center">本地音频标注工作台 · 浏览、精听、标注、检查与统计</p>
<p align="center">
  <a href="https://github.com/ushio2026-alt/audiolabel/releases"><img src="https://img.shields.io/github/v/release/ushio2026-alt/audiolabel?style=flat-square" alt="Release" /></a>
  <img src="https://img.shields.io/badge/Windows%20%7C%20macOS%20%7C%20Linux-Tauri%202-24c8db?style=flat-square" alt="Desktop platforms" />
  <a href="https://github.com/ushio2026-alt/audiolabel/stargazers"><img src="https://img.shields.io/github/stars/ushio2026-alt/audiolabel?style=flat-square" alt="Stars" /></a>
</p>
<p align="center"><b>简体中文</b> · <a href="README_EN.md">English</a></p>
<p align="center"><a href="#下载">下载</a> · <a href="#功能">功能</a> · <a href="#开始使用">开始使用</a> · <a href="#开发与构建">开发与构建</a> · <a href="#文档">文档</a></p>

使用 React、TypeScript 与 Rust / Tauri 开发。音频解码、分析和标注保存均在本机执行；原音频只读，标注独立存储。以下说明对应当前源码，已发布安装包的功能以对应版本发行说明为准。

## 下载

前往 [GitHub Releases](https://github.com/ushio2026-alt/audiolabel/releases) 下载已发布的安装包。草稿版本和失败的构建不代表可用发行版。

| 平台 | 架构 | 文件 |
| --- | --- | --- |
| Windows | x64 | `.exe`（NSIS） |
| macOS | Apple Silicon / Intel | 分别构建的 `.dmg` |
| Linux | x64 | `.AppImage` / `.deb` |

Windows 缺少 WebView2 时安装器会联网安装；macOS 使用 ad-hoc 签名，尚无 Developer ID 公证，Windows 尚无可信发行者签名。Linux 构建基线为 Ubuntu 22.04，AppImage 可能需要执行 `chmod +x`。升级前保存工作并退出应用，保留用户数据；安装和打包细节见[构建说明](packaging/README.md)。

### 应用更新

桌面应用默认在启动时和运行期间每 6 小时检查一次 [GitHub Releases](https://github.com/ushio2026-alt/audiolabel/releases)。在「设置菜单 → 检查更新」手动检查，或在「设置 → 关于 AudioLabel → 软件更新」调整检查时间和默认更新源。私有发行版需要本机 [GitHub CLI](https://cli.github.com/) 已登录有权读取仓库的账号。自定义 HTTPS 清单的要求见[更新发布说明](packaging/README.md#应用内更新)。

发现新版本后，点击标题栏搜索按钮左侧的更新图标查看发行说明。选择「稍后」保留入口，「跳过此版本」停止该版本的自动提醒。手动检查可以再次查看已跳过的版本。只有点击「安装并重启」才下载更新包并验签。旧版客户端需要先手动安装首个支持更新的正式版。

## 功能

- [x] **文件工作区**：导入 WAV 文件、目录或拖放；独立工作区标签；搜索、状态与标注修改日期筛选；最近访问和最近标注定位。筛选保留原列表序号。
- [x] **多通道绘制**：波形、频谱、多视图；通道排序和独立视图；鼠标滚轮、组合键滚轮及触摸板捏合缩放；触摸板平移、纵向浏览与选区聚焦。
- [x] **精听**：原生播放、输出设备选择、通道选择与 Solo / Mute、增益、声像、速度、循环和边界试听。
- [x] **模板标注**：单／多通道新增、编辑、删除、撤销和重做；模板字段、分组、默认值、实时预览、修订、JSON 导入导出和快捷标注。
- [x] **标注存储**：TXT / TSV、CSV、JSON；多个有序读取位置和读取深度；独立保存目录与可选父目录层级；未知列和旧空值保真、外部冲突检测与原子保存。
- [x] **检查与统计**：时间边界与模板检查；确认后备份并修复；按日期和字段组合统计。
- [x] **工作台**：中英文、深浅主题、字体、快捷键、侧栏宽度与标注底栏高度；操作历史、专注计时、分析资源预算和日志导出。

## 开始使用

1. **打开音频**：选择 WAV 或目录，或拖放到文件侧栏。
2. **应用模板**：打开“标注模板”，选择或编辑模板并应用到当前工作区。未应用模板时可以浏览和播放，不能新增或修改标注。
3. **选区与试听**：框选时间范围，选择参与试听的通道。多通道新增标注时，选区必须包含设置指定的标注通道，默认 CH1。
4. **保存标注**：填写字段并保存。默认 `audio.wav` → 同目录 `audio.txt`，内容为带表头的 UTF-8 TSV。标注是文件级时间区段，不另加通道列。
5. **检查与整理**：右侧添加检查或统计页。日期筛选使用标注文件最后修改日期；文件 → 导出可复制当前工作区中新增或编辑过的标注文件，也可导出全部，原文件保留。

“设置 → 标注”管理读取、保存和文件导出；读取按配置顺序查找，已保存输出优先，同一位置出现多个同名候选会提示冲突。导出默认保留最近一层父目录，可配置层级；同名目标提示冲突，每次建立独立批次。新增导出包含本应用历史成功保存过的文件；同一条 Toast 显示实际复制进度及最终结果。路径、配置和备份规则见[存储说明](docs/design/storage.md)。

## 开发与构建

依赖 Node.js 22.12+、Rust stable 和 [Tauri 平台依赖](https://v2.tauri.app/start/prerequisites/)。

```sh
npm ci
npm run desktop
```

`npm run dev` 仅提供浏览器内存演示，不提供真实磁盘保存或音频播放验收。开发默认使用 1420 端口，避免同时启动占用该端口的两个开发服务。

```sh
npm run check:common   # 类型、schema、前端测试、打包规则、快捷键构建
npm run check:native   # Clippy、Rust 测试和文档测试
npm run package:windows
# macOS / Linux：npm run package:macos / npm run package:linux
```

在目标平台执行对应打包命令。版本与标签、四个构建目标、草稿 Release 及发布校验遵循[打包规则](packaging/README.md)。

开发环境和分支操作见[本地开发指南](docs/development.md)。欢迎[报告问题或建议功能](https://github.com/ushio2026-alt/audiolabel/issues/new/choose)，提交 PR 前请阅读[贡献指南](CONTRIBUTING.md)。

## 文档

- [产品结构与操作](docs/product/workspace.md) · [视觉规范](STYLE.md)
- [模板契约](docs/design/configurable-annotation-templates.md) · [标注统计](docs/design/annotation-statistics.md) · [存储位置](docs/design/storage.md)
- [功能范围](docs/design/feature-parity.md) · [实现与验证记录](docs/design/implementation.md) · [v0.0.14 发行说明](docs/releases/v0.0.14.md)

## Star History

[![Star History](https://api.star-history.com/svg?repos=ushio2026-alt/audiolabel&type=Date)](https://www.star-history.com/#ushio2026-alt/audiolabel&Date)
