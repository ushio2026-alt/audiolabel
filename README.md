<p align="center"><img src="src-tauri/icons/icon.png" alt="AudioLabel" width="88" /></p>
<h1 align="center">AudioLabel</h1>
<p align="center">在波形上框选、试听和标注 WAV，原始音频保持只读。</p>
<p align="center">
  <a href="https://github.com/ushio2026-alt/audiolabel/releases"><img src="https://img.shields.io/github/v/release/ushio2026-alt/audiolabel?style=flat-square" alt="Release" /></a>
  <img src="https://img.shields.io/badge/Windows%20%7C%20macOS%20%7C%20Linux-Tauri%202-24c8db?style=flat-square" alt="Desktop platforms" />
  <a href="https://github.com/ushio2026-alt/audiolabel/stargazers"><img src="https://img.shields.io/github/stars/ushio2026-alt/audiolabel?style=flat-square" alt="Stars" /></a>
</p>
<p align="center"><b>简体中文</b> · <a href="README_EN.md">English</a></p>
<p align="center">
  <a href="https://github.com/ushio2026-alt/audiolabel/releases/latest"><strong>下载最新版</strong></a> ·
  <a href="#第一条标注">快速上手</a> ·
  <a href="#工作区">工作区</a> ·
  <a href="#开发与贡献">开发与贡献</a> ·
  <a href="https://github.com/ushio2026-alt/audiolabel/issues/new/choose">反馈问题</a>
</p>

![深色工作台。左侧为 WAV 清单，中央选中「你好小星」所在的波形区段，下方有两条标注，右侧按标注词统计。](docs/assets/screenshots/workspace-zh.png)

AudioLabel 是一款本地音频标注工具，适合整理唤醒词、语音片段等带时间边界的数据。你可以在同一工作区反复试听一句话，记录说话人和声音环境，再从统计图回到对应文件核查。音频解码、分析和标注保存均在本机完成。

## 下载

打开 [GitHub Releases 最新正式版](https://github.com/ushio2026-alt/audiolabel/releases/latest)，在 **Assets** 中选择安装包。私有仓库需要登录有访问权限的 GitHub 账号。

| 系统 | 选择的文件 | 安装提示 |
| --- | --- | --- |
| Windows x64 | `*_x64-setup.exe` | 运行安装向导。缺少 WebView2 时需要联网下载。 |
| macOS Apple Silicon | `*_aarch64.dmg` | 打开磁盘映像，将 AudioLabel 拖入「应用程序」。 |
| macOS Intel | `*_x64.dmg` | 使用 Intel 构建。 |
| Linux x86_64 | `*_amd64.AppImage` 或 `*_amd64.deb` | AppImage 需要执行权限。Debian / Ubuntu 可选 DEB。 |

每个平台都有对应的 `SHA256SUMS-<target>.txt`。Windows 安装包尚无可信发行者签名，macOS 使用 ad-hoc 签名，尚未公证。详见[安装与构建说明](packaging/README.md)。

## 第一条标注

1. **打开音频。** 选择「文件 → 打开 WAV 文件…」，或把目录拖入左侧文件栏。
2. **应用模板。** 点击底部标注表的「选择模板」，选中「唤醒词标注」，点击「应用到工作区」。同一批录音可共用一个模板修订。
3. **框选并试听。** 在波形上拖出一段时间，按 <kbd>Space</kbd> 试听。默认用 <kbd>←</kbd> / <kbd>→</kbd> 微调起点，按住 <kbd>Shift</kbd> 调整终点。
4. **填写并保存。** 按 <kbd>B</kbd> 或点「添加」，填入标注词、说话人和声音环境，点击「保存标注」。选中已有记录后按 <kbd>E</kbd> 可再次编辑。

<p align="center"><img src="docs/assets/screenshots/annotation-zh.png" width="440" alt="浅色主题的标注表单，起点 1.21 秒，终点 2.87 秒，标注词为你好小星" /></p>

图中「你好小星」从 **1.210 秒**到 **2.870 秒**，时长 **1.660 秒**。桌面版默认把这条记录写入 `wakeword_001.wav` 旁的 `wakeword_001.txt`，内容为带表头的 UTF-8 TSV。截图使用浏览器演示工作区和虚构标注，演示数据只保留在当前页面。

## 工作区

| 想做什么 | 从哪里开始 |
| --- | --- |
| 分辨多通道录音中的一句话 | 切换波形、频谱或多视图，独听或静音各通道，循环试听选区。多通道新增标注时，选区须包含指定通道，默认 CH1。 |
| 给重复出现的片段打标签 | 在「标注模板」配置字段、选项与分组，用「快捷标注」保存常用组合并绑定快捷键。 |
| 查找需要复核的文件 | 按标记、状态或标注文件修改日期筛选。右栏点「＋ → 标注统计」，按字段分组，点击图表中的组合定位文件。 |
| 检查时间和列结构 | 在「＋ → 标注检查」中扫描。格式转换可能删除模板外的列，确认前请查看差异，执行时会备份原文件。 |
| 交付标注或选定录音 | 「文件 → 导出」可复制新增或编辑过的标注、所有标注，或已标记的音频及匹配标注。统计筛选不会缩小导出范围。 |

在「设置 → 标注」中可选 TXT / TSV、CSV、JSON，分别设置读取位置和输出目录。普通保存保留未知列和历史空值，外部文件变化会触发冲突提示。详见[数据与备份](docs/design/storage.md)和[功能范围](docs/design/feature-parity.md)。

## 应用更新

当前源码已支持应用内更新。已发布版本的功能见[发行说明](https://github.com/ushio2026-alt/audiolabel/releases)。旧版用户需先手动安装首个支持更新的版本。

- 点击左下角「设置菜单 → 检查更新」。默认启动时及每 6 小时检查一次，检查只提醒，点击「安装并重启」才下载并验证签名。
- 有新版本时，从标题栏搜索按钮左侧打开更新说明。「稍后」保留入口，「跳过此版本」关闭该版提醒，手动检查仍可查看。
- 在「设置 → 关于 AudioLabel → 软件更新」关闭自动检查、修改间隔或配置[自定义 HTTPS 更新源](packaging/README.md#应用内更新)。默认源为 GitHub Releases，读取私有发行版需在本机用 [GitHub CLI](https://cli.github.com/) 登录有权限的账号。

## 开发与贡献

项目使用 React、TypeScript、Vite 和 Tauri 2 / Rust。准备 Node.js 22.12+、Rust stable、Clippy 和 [Tauri 系统依赖](https://v2.tauri.app/start/prerequisites/) 后，在仓库根目录运行以下命令。

```sh
npm ci
npm run desktop
```

只想浏览界面时，运行 `npm run dev` 并选择「加载演示工作区」。两个入口默认共用 1420 端口。浏览器演示不提供真实音频输出和磁盘保存。

- [本地开发与检查](docs/development.md) · [打包与发布](packaging/README.md) · [提交 PR](CONTRIBUTING.md)
- [产品与操作](docs/product/workspace.md) · [视觉规范](STYLE.md) · [模板契约](docs/design/configurable-annotation-templates.md) · [标注统计](docs/design/annotation-statistics.md) · [实现与验证](docs/design/implementation.md)

## 许可证

AudioLabel 采用 [GNU 通用公共许可证第 3 版](LICENSE)（`GPL-3.0-only`）。第三方组件保留各自的许可证，譬如 [Roseus 色图的 MIT 许可证](src/features/timeline/roseus.LICENSE)。

## Star History

[![Star History](https://api.star-history.com/svg?repos=ushio2026-alt/audiolabel&type=Date)](https://www.star-history.com/#ushio2026-alt/audiolabel&Date)
