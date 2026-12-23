# Git 与开发约定

AudioLabel 是独立仓库；上一级 Utilities 仓库不属于本项目的修改范围。

提交身份使用项目维护者身份或 GitHub 提供的 noreply 邮箱，不在仓库内记录个人邮箱、设备路径、令牌或本机配置。开发在功能分支完成，通过检查后才纳入 main。

## 线性历史

- main 不直接开发、不创建 merge commit。
- 功能使用 `feature/codex-<topic>`，修复使用 `bugfix/<topic>`；本轮分支承担初始开发/设计工作，不另设长期 develop 集成层。
- main 只通过 rebase 或 cherry-pick 接收经过评审与检查的提交。
- rebase 之前保持工作区干净；共享分支上的历史改写须先协调，不默认 force push。
- 建议本地配置 `pull.rebase=true`、`merge.ff=only`、`rebase.autoStash=false`。这些只是默认行为，不能替代服务器分支保护。禁止直接在 main 开发，禁止强推 main；发布只推送明确指定的分支和标签，不使用 `--mirror` 或 `--all` 上传本地归档历史。

## 整分支纳入 main

先在 feature 分支上 rebase main，解决冲突并运行本阶段检查，再在 main 上 rebase 已评审的 feature。后一操作在 main 仍是 feature 祖先时只前移 main：

```sh
git switch feature/codex-example
git rebase main
# 运行相应检查并完成评审
git switch main
git rebase feature/codex-example
```

集成前若 main 已变化，重新执行同步和检查。不要用 `git merge --no-ff`，也不要使用 squash merge 替代约定。

## 选择提交

```sh
git switch main
git cherry-pick <oldest-commit> <next-commit>
```

cherry-pick 后重新运行相关检查。已摘取的开发分支后续应从新 main 建分支，避免重复集成。接入远端时启用线性历史、禁止 main 强推、必需检查，并核对托管平台的合并方式只允许符合约定的 rebase；远端权限由仓库管理员设置。

## 后续应用实现约定

- Rust 负责文件、数据校验、音频处理与持久化；React + TypeScript 负责交互和展示。
- UI 通过设计变量、基础控件和工作区布局配置扩展，不散落硬编码样式。
- 每项旧功能完成后更新功能矩阵并附相应验收证据；不能把“计划”标记为“已支持”。
- 本机验证、截图、调研、参考脚本和废弃原型只保留本地，不纳入提交。维护文档不得依赖这些本地资料的链接。

## 发布

版本号固定为 `0.0.PATCH`，每次发版只递增补丁号。版本号同步 `package.json`、`package-lock.json`、`Cargo.toml` 与 `Cargo.lock`，并在 `docs/releases/v<版本>.md` 记录本版新增功能、修复与优化。发行说明不重复通用功能、安装方式或未变化的限制；只有本版引入的兼容性变化才单独说明。Tauri 从 package.json 读取版本。

发布文案遵循[发行说明规范与模板](docs/releases/README.md)，按新增功能、体验优化和问题修复分组，中英文共用平台下载与校验表。

完成公共检查、各平台原生检查和 release 编译后，标签流水线将安装器、SHA-256 与构建元数据上传到草稿 Release；四个构建目标全部成功且资产校验通过后才发布。手动构建不发布 Release。详见 [打包说明](packaging/README.md)。

推送前检查整个待推送历史；从当前版本移除敏感文件并不能清除历史。敏感原始历史只能保留在本地，不得作为发布分支的祖先。

## 提交格式

使用 Conventional Commits：`type(scope): description`，例如 `feat(timeline): add viewport spectrogram`。设计、基础模块与 UI 分阶段提交，提交前检查暂存 diff，保持每次变化可独立审阅。
