# AudioLabel 打包

本目录是本地与 GitHub Actions 共用的检查、编译、打包入口。Windows 生成 NSIS 安装向导，macOS 生成 DMG 和应用内更新用的 `.app.tar.gz`，Linux 生成 AppImage 和 DEB。版本标签触发时自动创建带功能介绍的草稿 GitHub Release，全部目标通过并核对资产后发布；手动触发只保留 Actions artifacts。

## 手动运行

在对应操作系统安装 Node.js 22.12 或更高版本、Rust stable、Clippy 和平台工具链，然后执行：

```sh
# Windows x64：在 Windows 上执行
node packaging/windows.mjs

# macOS：默认使用本机 CPU 架构
node packaging/macos.mjs

# Linux x64：在 Linux 上执行
node packaging/linux.mjs
```

也可在仓库根目录运行 `npm run package:windows`、`npm run package:macos`、`npm run package:linux`。入口自动定位仓库根目录，先检查环境，通过后才执行 `npm ci` 安装锁定的前端依赖；不需要提前手动安装 npm 包。不会自动安装系统依赖或 Rust target。

只检查环境、查看缺失项和安装命令时，在对应系统执行：

```sh
node packaging/windows.mjs --check-env
node packaging/macos.mjs --check-env
node packaging/linux.mjs --check-env
# 可与目标选择组合
node packaging/macos.mjs --check-env --target x86_64-apple-darwin
```

预检查不依赖 `node_modules`，不会安装依赖、创建打包锁或清理已有产物。失败时汇总全部已检测问题及去重的修复命令，返回非零退出码；修复后重新执行。若连 Node.js 都未安装，`.mjs` 无法启动，需先从 [Node.js 官方下载页](https://nodejs.org/en/download) 安装 Node 22.12+（建议 22.x，与 CI 一致）；Windows 可执行 `winget install --id OpenJS.NodeJS.LTS --exact`。

检查范围：

| 平台 | 检查项 |
| --- | --- |
| 共通 | 当前 Node >= 22.12、npm、Git、rustup、Cargo、Rust compiler、Clippy、指定 Rust target 是否已安装 |
| Windows | 当前 Rust 使用 MSVC host；通过 vswhere 查找 MSVC x64 编译器/链接器；Windows SDK 的头文件、x64 库和资源编译器。无需先在普通终端把 cl.exe 加入 PATH |
| macOS | xcode-select、xcrun/clang、有效的 macOS SDK 目录、hdiutil/codesign/osascript |
| Linux | C/C++ 编译器、make、pkg-config、WebKitGTK 4.1/GTK 3/ALSA/OpenSSL/librsvg/AppIndicator 开发库、patchelf、dpkg-deb、file、xdg-open、FUSE 2 运行库 |

每个命令探测限时 10 秒，输出最多 1 MiB；只调用查询命令与读取系统文件。Linux 修复命令以本项目 Ubuntu 22.04 基线为准，其它发行版按提示文档映射包名。Rust 修复命令沿用打包选择的项目内 `.tools` 工具链目录，避免误修全局工具链。命令已安装但执行失败、超时也会明确显示为不可用；先检查 PATH、权限及工具链选择，再决定是否重新安装。

这一步确认主要构建依赖可发现，不保证链接成功、网络下载可用、SDK 许可已接受、签名/公证凭据有效或应用可运行。NSIS 等打包工具不要求提前手装；入口会在编译前通过 GitHub 官方 Release API 获取锁定的必需工具并校验大小和 SHA-256，随后交给 Tauri 使用。Windows WebView2 的运行环境也不作为纯打包预检查的阻断项。

macOS 可显式选择目标（先安装对应 Rust target）：

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
node packaging/macos.mjs --target aarch64-apple-darwin
node packaging/macos.mjs --target x86_64-apple-darwin
```

跨 macOS 架构编译时，本地 Rust 测试仍在宿主架构执行；CI 为两种架构分别安排原生 runner。Windows/Linux 首版入口限定 x64；跨操作系统调用会明确报错。

本地前置条件：

- Windows：Visual Studio Build Tools 的 Desktop development with C++、Windows SDK、MSVC Rust 工具链；实际运行桌面应用需要 WebView2。安装器使用 `both`，提供简体中文/英文向导和“仅当前用户 / 所有用户”范围选择。安装器需要管理员权限；默认目录随范围选择，可自定义目录，安装到 `Program Files` 时选择所有用户。重装沿用原安装范围和目录；切换范围前先卸载旧应用，避免留下两份安装。安装前退出正在运行的 AudioLabel，避免可执行文件被占用；终端缺少 WebView2 时会联网下载安装，当前不是离线安装包。
- macOS：Xcode Command Line Tools；使用系统工具生成 DMG。当前采用 ad-hoc 签名，不是 Developer ID 签名/公证发行包。
- Linux：建议使用 Ubuntu 22.04 x64 构建，以免抬高 glibc 基线。安装以下依赖；AppImage 在目标系统仍需验证桌面、FUSE 和音频环境。

```sh
sudo apt-get update
sudo apt-get install -y build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev patchelf libasound2-dev libssl-dev libfuse2 xdg-utils file
rustup component add clippy
```

Clippy 在三个平台均为必要组件。平台构建依赖参考 [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)，Windows 安装器参考 [Tauri Windows Installer](https://v2.tauri.app/distribute/windows-installer/)。

Windows 工具发现依据 [Microsoft vswhere](https://github.com/microsoft/vswhere/wiki/Find-VC)，安装命令使用 [Build Tools 的 VCTools workload](https://learn.microsoft.com/en-us/visualstudio/install/workload-component-id-vs-build-tools?view=vs-2022#desktop-development-with-c)。预检查只展示命令；不会执行安装器或修改系统设置。

## 检查分层与失败行为

| 阶段 | 入口 | 内容 | CI 次数 |
| --- | --- | --- | --- |
| 公共检查 | `npm run check:common` | 打包脚本语法/行为测试、Tauri 打包配置 schema、版本一致性、TypeScript、配置 schema、全部前端单元测试、三平台快捷键产物检查 | 每次触发一次，Linux runner |
| 原生检查 | `npm run check:native` | `cargo clippy --workspace --all-targets --locked`、全部 Rust target 测试、Rust doc tests | 每个原生构建目标执行 |
| Release 编译 | 平台入口内部 | `tauri build --no-bundle`，包含 TypeScript/Vite 生产构建与目标 Rust Release 编译，Cargo 使用 `--locked` | 每个目标执行 |
| 安装器生成 | 平台入口内部 | 前面全部成功后才运行 `tauri bundle`、检查所需产物完整性、生成 SHA-256 清单 | 每个目标执行 |

Rust 文件路径、锁、原子写入与系统接口存在平台差异，因此保留各平台全量 Rust 测试，不按测试文件名推断为“平台无关”。`--all-targets` 覆盖测试及示例 target，doc tests 另外执行。交互/听音用的示例程序只编译和运行其测试，不自动执行示例 main；真实设备、GUI、安装/卸载仍需单独验收。

Clippy 使用仓库当前默认 lint 级别；error 会失败，既有 warning 会显示，不增加全局 `-D warnings` 或关闭 lint。当前没有独立 ESLint/全仓格式化门禁，前端静态门禁为 strict TypeScript。

本地入口默认执行公共＋原生全部检查，没有跳过检查的命令行开关。CI 平台任务通过 `AUDIOLABEL_COMMON_CHECKS_SHA` 引用上游已通过的公共检查：必须在 GitHub Actions 中、SHA 与当前 HEAD 一致、初始工作区干净，才省略公共检查。该变量是本仓库工作流内部约定，不用于本地快捷打包。

任何阶段最终失败都返回非零退出码，后续编译、打包及上传不会执行。仅 Tauri 打包下载遇到 HTTP 429 / 5xx 时，间隔 5、15、30 秒最多重试 3 次；不重跑已经通过的检查与 Release 编译。每次尝试前清除当前 target 的部分安装包并恢复未被 Tauri 改写的原始可执行文件，结束时也恢复该文件；保留经过校验的工具缓存。配置错误、校验和不匹配、404 和进程信号终止不重试。打包前清除当前 target 的旧 bundle 目录；只有找到所有要求格式才整理产物。本地 `packaging/out/.audiolabel-package.lock` / CI `target/.audiolabel-package.lock` 防止同一工作区同时运行多个打包过程。进程被强制终止后，确认没有打包进程再删除遗留锁。

## GitHub Actions

[PR 自动检查](../docs/development.md#pr-自动检查)由 `ci.yml` 独立运行，无需签名密钥。以下是 `.github/workflows/` 中的打包与发布流程。

```text
package.yml：版本来源校验 → 公共检查（一次）
  ├─ package-windows.yml → Windows x64 原生检查、编译、NSIS
  ├─ package-macos.yml   → Apple Silicon / Intel 各自原生检查、编译、DMG
  └─ package-linux.yml   → Linux x64 原生检查、编译、AppImage + DEB
```

三个平台文件是独立的 reusable workflow（`workflow_call`），由统一入口依赖公共检查结果调用。它们不重复监听标签，避免公共检查跑三次；手动操作在 **Actions → Package AudioLabel → Run workflow**，分支选择 **main**，平台可选择 `all` 或单个平台。默认权限为 `contents: read`；发布相关任务显式申请 `contents: write`，令牌只传入 Release 操作步骤。

触发规则：

1. 自动：推送 `vMAJOR.MINOR.PATCH` 标签，如 `v0.0.9`。入口会核对标签指向检出提交，且该提交已包含在 `origin/main` 历史中；不要求标签一定在 main 最新提交，因此 main 前进后仍可重跑旧版本。
2. 手动：仅允许从 `main` 触发，选择其它分支/标签会失败。
3. 普通 main push 不自动打包。`push.tags` 不等于分支限制，不能用同时配置 `branches: [main]` 来替代祖先校验。
4. 应用版本以 `package.json` 为源；`src-tauri/tauri.conf.json` 的 `version` 指向 `../package.json`，无需再填版本数字。`package-lock.json` 顶层及根包版本、`Cargo.toml` 的 workspace.package.version 必须与其一致，打包检查会解析 Tauri 的版本引用并校验；标签必须为该版本前加 `v`。打包接受三段非负整数版本号，不限定主版本和次版本；预发布标签会被拒绝。

修改 Rust 应用版本后也要更新并提交 `Cargo.lock` 中的工作区包版本；原生检查与编译使用 `--locked`，不会在 CI 中偷偷修复锁文件。

发布前请先将通过评审的代码纳入 main，同步版本文件并确认新标签尚未使用。以下命令适用于 Bash 和 Zsh。

```sh
git switch main
git push origin main
tag="v$(node -p 'require("./package.json").version')"
git tag -a "$tag" -m "AudioLabel release $tag" && git push origin "refs/tags/$tag"
```

示例不会由脚本自动执行。首次接入需要把本仓库推送到 GitHub、将 main 设为默认分支并启用 Actions；组织若限制第三方 Actions，还需允许工作流使用的 Rust 工具链和缓存 Actions。手动触发要求入口工作流已经存在于默认分支。

每个平台都检出公共检查输出的不可变提交 SHA，避免构建期间 main 前进造成测试与安装包源码不一致。npm 和 Rust 依赖有缓存；Rust debug/test 关闭调试信息与 incremental，以控制标准 runner 的磁盘消耗。当前 CI 使用 Node 22、Rust stable，依赖由 npm/Cargo 锁文件固定；工具链及 runner 镜像仍会更新，不能声称字节级可复现构建。

工作流语法参考 [GitHub workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)，可本地执行 `actionlint` 校验工作流。

## 产物与边界

本地成功后产物位于 `packaging/out/<Rust target>/`：安装包、`SHA256SUMS.txt`、`build-info.json`。元数据记录版本、目标、源码 HEAD、是否有本地未提交内容及构建时间；手动打包允许未提交改动，因此 `dirty: true` 时不能仅靠 HEAD 复现产物。

CI 直接使用 `target/<Rust target>/release/bundle/` 中的安装包，不复制到 packaging/out。SHA-256 清单和构建元数据写到 bundle 根目录，文件名包含 target，避免四个目标互相覆盖。每个目标上传安装器、更新包及两份元数据，不上传辅助脚本和临时文件。

标签触发：公共检查成功后，读取 `docs/releases/v<版本>.md` 创建草稿 Release；各平台签署更新包并直接上传安装器、更新包、校验和及含签名的元数据。Windows、Linux、Apple Silicon、Intel 全部成功后，末尾任务核对四份构建元数据的版本/提交/目标、资产完整性、大小和服务端可用的 SHA-256，上传并核对 `latest.json` 后发布 Release。失败时保留草稿，重跑失败任务可补齐当前目标资产；已发布版本禁止覆盖，修复需新版本。

手动触发：不创建或修改 Release，各目标上传 Actions artifacts，保留 7 天。成功目标可独立下载，不因另一个目标失败而消失；整体工作流仍报告失败。安装器已有压缩，artifact 上传不额外压缩。

GitHub artifact 下载解压后，Linux AppImage 可能需要先执行 `chmod +x AudioLabel*.AppImage` 再启动；DMG 和 Windows 安装包按各系统常规方式打开。

Windows 当前未配置可信发行者签名，macOS 使用 ad-hoc 签名且未启用公证。应用内更新另用 Tauri 签名。公开分发前需另行接入签名凭据并完成各系统实机安装、升级、卸载与音频/文件验收。产物不会包含用户 WAV、TSV 或配置目录。

## 应用内更新

本仓库已经在 `src-tauri/tauri.conf.json` 中固定更新公钥。发布时沿用原密钥。独立发行的分支首次配置时，按 [Tauri 更新签名指南](https://v2.tauri.app/plugin/updater/) 在受限目录生成一对长期使用的专用密钥。使用项目锁定的 CLI 运行 `npm run tauri -- signer generate -w <仓库外的私钥路径>`，按提示设置密码。请加密备份密钥与密码。丢失私钥后，已安装的客户端无法信任另一对密钥签发的新包。不要把私钥或密码写进工作流、提交、构建日志或发布附件。

在仓库 **Settings → Secrets and variables → Actions** 下设置以下项目。详见 [GitHub Actions Secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets)。

| 名称 | 存储位置 | 用途 |
| --- | --- | --- |
| `AUDIOLABEL_UPDATER_PUBLIC_KEY` | Variables | `.pub` 文件的完整内容，必须与客户端配置中的 `plugins.updater.pubkey` 一致。 |
| `AUDIOLABEL_SIGNING_PRIVATE_KEY` | Secrets | 私钥文件的完整内容。仅在版本标签的签名上传步骤中注入。 |
| `AUDIOLABEL_SIGNING_PRIVATE_KEY_PASSWORD` | Secrets | 解锁签名私钥。 |

限制对发布标签、工作流及打包脚本的写权限。能修改并运行受信任工作流的人可能访问其引用的 Secret。普通检查和手动打包无需私钥。调试构建只能检查更新。首个内置公钥的版本需要用户手动安装。

标签上传使用 `tauri signer sign --app-version` 绑定版本，签名写入对应的 `build-info-<target>.json`。Windows 使用 NSIS，Linux 分别签署 AppImage 和 DEB，macOS 在 DMG 外额外生成以 AudioLabel.app 为根的分架构 .app.tar.gz。四个目标完成后生成一个包含五项平台映射、版本和双语发行说明的 `latest.json`，校验上传结果后发布 Release。仓库访问权限保持不变。缺少签名配置、客户端公钥不一致、缺少平台签名或版本不匹配都会停止发布。

默认源匿名访问 [GitHub 最新正式版 API](https://api.github.com/repos/ushio2026-alt/audiolabel/releases/latest)。若该版本包含 `latest.json`，客户端从同一版本的发行附件读取清单和更新包。无需安装 GitHub CLI 或登录账号。遇到限流时请稍后重试或切换更新源。

自定义更新源填入 HTTPS 清单的完整 URL，不含用户名、密码、查询参数或片段。可将 `latest.json` 与更新包放到同一站点，调整清单中的下载地址并保留版本和签名。也可保留公开的官方 GitHub Release 下载地址。

## 打包工具下载

Windows NSIS 与插件、Linux AppRun 与 linuxdeploy 的官方资产 ID、大小和 SHA-256 固定在 `packaging/tools.json`，与 npm 锁定的 Tauri CLI 版本一起维护。来源与缓存布局对应 [Tauri CLI 2.11.5 的 bundler 实现](https://github.com/tauri-apps/tauri/tree/tauri-cli-v2.11.5/crates/tauri-bundler/src/bundle)。Windows/Linux 配置启用 `useLocalToolsDir`，工具仅写入当前 Cargo target 下的 `.tauri` 缓存，不进入 Release 上传列表。已有下载必须重新校验后才能复用。

CI 在原生编译前单独准备工具，仅该步骤获得用于下载的 GitHub 令牌；令牌只用于官方 API，不随重定向传给下载 CDN，也不传给后续 npm/Rust 构建步骤。本地入口调用相同准备逻辑，无令牌也可下载公开资产。下载最多尝试 4 次，每次请求和正文合计限时 120 秒，等待总计 21 秒；只重试临时 HTTP/传输失败，大小/哈希错误立即停止。文件验证成功后才替换下载缓存，单资产最多 32 MiB。升级 CLI 时需同时核对并更新工具清单，不能静默使用不匹配的工具。


Windows ZIP 解压使用 Windows PowerShell 的 .NET `ZipFile.ExtractToDirectory` 双参数接口，避免继承 PowerShell 7 的 `PSModulePath` 时加载与 .NET Framework 不兼容的 Archive 模块。路径通过环境变量传入，解压仅写入空暂存目录，失败仍中止打包。Windows CI 在准备工具前实际运行回归测试，覆盖不兼容模块、带空格／引号／方括号的路径和无效 ZIP；其它平台跳过这项原生测试。

### Windows 安装范围与权限

使用 Tauri 的标准 NSIS `both` 模式，由 MultiUser 安装向导管理权限与注册表位置，不通过修改目录 ACL 绕过系统保护。旧 `currentUser` 安装重装时选择“仅当前用户”并保留旧目录；改用“所有用户”应先卸载旧范围的安装（不要勾选清除用户数据），再安装到 `Program Files` 或其他目标目录。配置、模板和日志仍按应用的用户数据路径保存，不跟随程序安装目录。

`both` 的权限提示与选择步骤由 Tauri 提供；参见 [Windows 安装模式](https://v2.tauri.app/distribute/windows-installer/#install-modes)。管理员权限不保证能够写入只读介质、受其他 ACL 限制的目录或正被运行进程占用的文件。Windows runner 验证安装器构建，真实 UAC、旧版重装和自定义目录仍需 Windows 实机验收。
