# 本地开发与维护

提交 Issue 和 Pull Request 的流程见[贡献指南](../CONTRIBUTING.md)。克隆完成后，请在 AudioLabel 仓库根目录运行开发命令。

## 准备工作分支

首次使用 Fork 时，将自己的仓库克隆为 `origin`，再添加上游仓库。将 `YOUR-USERNAME` 替换为你的 GitHub 用户名。

```sh
git clone https://github.com/YOUR-USERNAME/audiolabel.git
cd audiolabel
git remote add upstream https://github.com/ushio2026-alt/audiolabel.git
git fetch upstream
git switch --no-track -c bugfix/playback-device upstream/main
```

有写入权限且直接克隆了上游仓库时，跳过添加远端的步骤，在其余命令中用 `origin` 替换 `upstream`。

已有工作分支需要同步时，先确认工作区干净，在该分支执行 `git fetch upstream` 和 `git rebase upstream/main`。完成提交和检查后，用 `git push -u origin HEAD` 首次推送当前工作分支。

## 运行与检查

安装 Node.js 22.12+、Rust stable、Clippy 和 [Tauri 平台依赖](https://v2.tauri.app/start/prerequisites/)。执行 `npm ci` 安装锁定的依赖，再选择启动方式。

| 命令 | 用途 |
| --- | --- |
| `npm run desktop` | 启动 Tauri 桌面应用，验证真实文件、系统菜单和音频设备。 |
| `npm run dev` | 启动浏览器内存演示。两个启动命令默认都使用 1420 端口，请勿同时运行。 |
| `npm test` | 运行前端测试。 |
| `npm run check:common` | 运行打包规则、类型、配置、前端测试和快捷键构建检查。 |
| `npm run check:native` | 运行 Clippy、Rust 测试和文档测试。 |

完整命令见 [package.json](../package.json)。请使用测试数据验证写入、迁移和恢复。

## PR 自动检查

[CI 工作流](../.github/workflows/ci.yml) 在面向 `main` 的 PR 和 `main` 更新时运行。向同一 PR 追加提交会取消旧检查。检查使用 Linux 环境，不签名或发布安装包。发布前仍须按目标系统完成原生验证。

| Checks 中的任务 | 范围与复现方式 |
| --- | --- |
| `Frontend` | `npm run check:frontend` 运行类型检查、配置校验、前端测试和三平台快捷键构建。 |
| `Packaging` | `npm run check:packaging` 校验版本、打包脚本和三平台 Tauri 配置，运行打包脚本测试。 |
| `Rust` | `npm run check:native` 使用锁定的依赖运行 Clippy、工作区测试和文档测试。 |
| `Gitleaks` | 扫描检出目录和 `HEAD` 可达的提交历史，日志脱敏。见[敏感信息检查](#敏感信息检查)。 |
| `CodeQL` | 分别扫描 GitHub Actions、JavaScript/TypeScript、Rust 和 C/C++。在 GitHub 的代码扫描页面查看告警。 |

本地执行 `npm run check:common` 可一次运行 Packaging 和 Frontend。修改工作流时，可在仓库根目录运行 [actionlint](https://github.com/rhysd/actionlint)。维护者可在 `main` 的 Ruleset 中按实际任务名选择必需检查，另用代码扫描规则指定 CodeQL 的告警阈值。

## 线性历史

所有命令及提交均限定在 AudioLabel 仓库内。

维护者使用项目提交身份，外部贡献者可使用自己的 GitHub noreply 邮箱。不要在仓库内记录个人邮箱、设备路径、令牌或本机配置。

- 不在 `main` 上直接开发、创建 merge commit 或强制推送。
- 功能和文档使用 `feature/codex-<topic>`，修复使用 `bugfix/<topic>`。不另设长期 develop 集成层。
- `main` 只通过 rebase 或 cherry-pick 接收经过评审与检查的提交。
- rebase 之前保持工作区干净。改写共享分支历史须先协调，不默认强制推送。
- 建议本地配置 `pull.rebase=true`、`merge.ff=only`、`rebase.autoStash=false`。本地配置不能替代服务器分支保护。
- 发布只推送明确指定的分支和标签，不使用 `--mirror` 或 `--all` 上传本地归档历史。

### 维护者集成整个分支

先将工作分支变基到最新的 `main`，解决冲突并重新检查。评审通过后，确认 `main` 仍是工作分支的祖先，再将 `main` 快进到工作分支的最新提交。

```sh
git switch feature/codex-example
git rebase main
# 运行相应检查并完成评审
git switch main
git rebase feature/codex-example
```

集成前若 main 已变化，重新执行同步和检查。不要用 `git merge --no-ff`，也不要使用 squash merge 替代约定。

### 维护者选取部分提交

```sh
git switch main
git cherry-pick <oldest-commit> <next-commit>
```

cherry-pick 后重新运行相关检查。后续工作从更新后的 `main` 创建分支，避免重复集成。仓库管理员负责设置线性历史、禁止 `main` 强推和必需检查，并核对托管平台只允许符合约定的 rebase 合并方式。

## 应用实现约定

- Rust 负责文件、数据校验、音频处理与持久化。React + TypeScript 负责交互和展示。
- UI 通过设计变量、基础控件和工作区布局配置扩展，不散落硬编码样式。
- 每项旧功能完成后更新[功能矩阵](design/feature-parity.md)并附相应验收证据，不能把“计划”标记为“已支持”。
- 验证截图、原始日志、调研资料和废弃原型只保留在本地。README 展示用截图统一放在 `docs/assets/screenshots/`，使用演示数据，检查两种语言的文案和可读性，避免出现个人路径、真实录音或标注。

## 发布

正式版本采用 `MAJOR.MINOR.PATCH`，对应标签为 `vMAJOR.MINOR.PATCH`。三个分量均为无前导零的非负整数，发布入口不接受预发布后缀。版本号同步 `package.json`、`package-lock.json`、`Cargo.toml` 与 `Cargo.lock`，并在 `docs/releases/v<版本>.md` 记录本版新增功能、修复与优化。发行说明不重复通用功能、安装方式或未变化的限制。只有本版引入的兼容性变化才单独说明。Tauri 从 package.json 读取版本。

发布文案遵循[发行说明规范与模板](releases/README.md)，按新增功能、体验优化和问题修复分组，中英文共用平台下载与校验表。

标签流水线通过公共检查后创建草稿 Release。四个目标各自完成原生检查、编译和打包，在上传步骤签署更新包。最终任务核对安装器、SHA-256 清单和构建元数据，生成并上传含五项平台映射的 `latest.json`，校验通过后发布。手动构建只留存 Actions 产物。详见[打包说明](../packaging/README.md#应用内更新)。

## 敏感信息检查

提交前检查暂存区，推送前检查分支的完整历史。安装 [Gitleaks](https://github.com/gitleaks/gitleaks) 8.30.1 后，在仓库根目录运行以下命令。

```sh
gitleaks git --staged --redact=100 .
gitleaks git --log-opts="HEAD --full-history" --redact=100 .
```

如需检查本地归档分支和标签，把 `HEAD` 换成 `--all`。逐项确认来源，避免在 Issue、PR 或日志中重贴匹配内容。另行检查截图、诊断日志、个人邮箱与设备路径。发现真实凭据时先撤销或轮换，再协调处理受影响的提交。仅删除当前文件无法清除历史记录。
