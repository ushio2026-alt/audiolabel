<p align="center"><img src="src-tauri/icons/icon.png" alt="AudioLabel" width="112" /></p>
<h1 align="center">AudioLabel</h1>
<p align="center">在本机完成音频浏览、精听、标注与数据检查。</p>
<p align="center">
  <a href="https://github.com/ushio2026-alt/audiolabel/releases"><img src="https://img.shields.io/badge/version-0.0.1-0891b2?style=flat-square" alt="Version 0.0.1" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-475569?style=flat-square" alt="Windows, macOS and Linux" />
  <img src="https://img.shields.io/badge/Tauri-2-24c8db?style=flat-square&amp;logo=tauri&amp;logoColor=white" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/Rust%20%2B%20React-local--first-6366f1?style=flat-square" alt="Rust and React, local first" />
</p>
<p align="center">
  <a href="https://github.com/ushio2026-alt/audiolabel/releases/latest">下载安装</a> ·
  <a href="#功能">功能</a> · <a href="packaging/README.md">构建与发布</a> ·
  <a href="README_EN.md">English</a>
</p>

AudioLabel 是面向语音数据的跨平台桌面标注工作台。音频处理和文件保存由 Rust 在本机完成，React 提供波形、声谱图、模板表单与可调整的工作区。原始音频只读，标注独立保存。

## 功能

| 工作环节 | 当前能力 |
| --- | --- |
| 浏览与组织 | 打开 WAV 文件或目录、拖放导入、文件搜索与状态筛选、最近访问、隔离的工作区标签 |
| 波形与声谱 | 波形、声谱及组合视图；缩放平移、按通道显示、时间选区、分隔线与边界吸附 |
| 精听与监听 | 原生音频播放、输出设备选择、通道 Solo/Mute、监听增益与声像、速度调整、边界试听 |
| 模板标注 | 新增、编辑、删除、撤销/重做；可配置字段与分组、模板导入导出、快捷标注预设 |
| 保存与检查 | TXT/TSV、CSV、JSON；自定义标注目录、原文预览、时间边界检查、冲突检测与原子保存 |
| 统计与专注 | 后台分组统计、筛选联动、专注计时与本地记录 |
| 工作台设置 | 中文/英文、深浅主题、字体、可调整面板、平台快捷键与日志导出 |

**当前边界：**标注修改面向单声道音频；多声道支持浏览和试听。AI 自动标注、远程任务和云同步尚未启用。定量 PSD、旧工具全部配置迁移及持久化草稿不属于本版完整支持范围。详见[功能范围](docs/design/feature-parity.md)。

## 安装与使用

在 [GitHub Releases](https://github.com/ushio2026-alt/audiolabel/releases) 下载适合本机的安装包。仓库为私有仓库，需要登录有权限的 GitHub 账号。

| 系统 | 架构 | 安装包 |
| --- | --- | --- |
| Windows | x64 | NSIS `.exe` 安装向导 |
| macOS | Apple Silicon / Intel | 分别提供 ARM64 / x64 `.dmg` |
| Linux | x64 | `.AppImage` 或 `.deb`（Ubuntu 22.04 构建基线） |

Windows 安装器按当前用户安装，缺少 WebView2 时会联网安装。macOS 包采用 ad-hoc 签名，尚未进行 Developer ID 公证；Windows 包尚未配置可信发行者签名。首次运行可能受到系统安全策略限制。Linux AppImage 下载后可能需要赋予执行权限。

1. 打开本地 WAV 或目录，在文件列表中选择音频。
2. 通过波形或声谱定位并框选区段，试听确认边界。
3. 选择标注模板，填写字段后保存；按需检查标注或查看统计。

默认将 `audio.wav` 的标注保存为同目录的 `audio.txt`，内容是带表头的 UTF-8 TSV；也可在设置中选择其他格式和目录。配置、模板、日志与数据库存放在独立的用户目录，见[存储位置](docs/design/storage.md)。升级前保存工作并关闭应用；Windows 使用原目录和默认升级选项，保留应用数据。

## 本地开发

需要 Node.js 22.12+、Rust stable 和 [Tauri 平台依赖](https://v2.tauri.app/start/prerequisites/)。

```sh
npm ci
npm run desktop
```

`npm run dev` 提供浏览器内存演示，不代表真实磁盘保存或原生音频验证。原生开发与浏览器演示共用 1420 端口，不应同时启动。

```sh
npm run check:common   # 静态检查、schema、全部前端测试、快捷键构建
npm run check:native   # Clippy、全部 Rust target 测试和文档测试
npm run build          # TypeScript 与前端生产构建
```

在目标平台执行打包脚本，例如 `node packaging/windows.mjs --check-env` 检查依赖，`node packaging/windows.mjs` 完成检查、编译和安装器生成；macOS/Linux 使用对应同名入口。缺失依赖会给出平台安装命令，不会自动修改系统环境。详见[打包说明](packaging/README.md)。

## 发布与文档

`main` 仅通过功能分支的 rebase/cherry-pick 接收改动。推送与版本一致的标签后，GitHub Actions 运行一次公共检查，再在各平台执行原生测试和构建；全部产物校验通过才发布带功能说明的 Release。CI 直接上传原生 bundle 目录产物，不复制到额外 out 目录；手动构建只保留 Actions artifacts。

- [产品结构](docs/product/workspace.md) · [实现说明](docs/design/implementation.md) · [功能范围](docs/design/feature-parity.md)
- [模板契约](docs/design/configurable-annotation-templates.md) · [统计](docs/design/annotation-statistics.md) · [后台任务](docs/design/background-tasks.md)
- [视觉规范](STYLE.md) · [贡献与 Git 约定](CONTRIBUTING.md) · [v0.0.1 发布说明](docs/releases/v0.0.1.md)

## Star History

![Star History snapshot](docs/assets/star-history.svg)

[查看 Stars](https://github.com/ushio2026-alt/audiolabel/stargazers) · [Raw SVG](https://raw.githubusercontent.com/ushio2026-alt/audiolabel/main/docs/assets/star-history.svg) · [公开后查看动态历史](https://www.star-history.com/#ushio2026-alt/audiolabel&Date)

当前图片是建库时的真实快照（2026-09-29，0 stars），不是持续更新的历史曲线。私有仓库的 raw 链接需要访问权限；第三方动态徽章与 Star History 无法匿名读取。上方使用不需要令牌的静态 Shields 徽章，图片 URL 不携带任何凭据。
