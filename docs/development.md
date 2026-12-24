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

## 线性历史

AudioLabel 是独立仓库，上一级 Utilities 仓库不属于本项目的修改范围。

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
- 本机验证、截图、调研、参考脚本和废弃原型只保留本地，不纳入提交。维护文档不得依赖这些本地资料的链接。

## 发布

版本号固定为 `0.0.PATCH`，每次发版只递增补丁号。版本号同步 `package.json`、`package-lock.json`、`Cargo.toml` 与 `Cargo.lock`，并在 `docs/releases/v<版本>.md` 记录本版新增功能、修复与优化。发行说明不重复通用功能、安装方式或未变化的限制。只有本版引入的兼容性变化才单独说明。Tauri 从 package.json 读取版本。

发布文案遵循[发行说明规范与模板](releases/README.md)，按新增功能、体验优化和问题修复分组，中英文共用平台下载与校验表。

完成公共检查、各平台原生检查和 release 编译后，标签流水线将安装器、SHA-256 与构建元数据上传到草稿 Release。四个构建目标全部成功且资产校验通过后才发布。手动构建不发布 Release。详见[打包说明](../packaging/README.md)。

推送前检查整个待推送历史。从当前版本移除敏感文件并不能清除历史。敏感原始历史只能保留在本地，不得作为发布分支的祖先。
