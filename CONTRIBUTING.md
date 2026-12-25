# 参与 AudioLabel

欢迎报告问题、提出功能建议、改进文档或提交代码。开始前请搜索[已有 Issue](https://github.com/ushio2026-alt/audiolabel/issues) 和 [Pull Request](https://github.com/ushio2026-alt/audiolabel/pulls)。如果已有相关讨论，可以直接补充复现步骤、测试结果或使用场景。

## 提交 Issue

在[新建 Issue](https://github.com/ushio2026-alt/audiolabel/issues/new/choose) 页面选择合适的表单。每个 Issue 聚焦一个问题，标题写清触发条件和现象，例如「双声道 WAV 切换输出设备后无法继续播放」。

- 报告**缺陷**时，请提供 AudioLabel 版本、运行环境、最短复现步骤、预期和实际结果。音频问题可补充采样率和声道数，标注问题可补充文件格式和保存位置设置。
- 提出**功能建议**时，请描述你想完成的任务、当前做法的局限，以及怎样判断改进有效。

公开内容请使用虚构样例。请勿上传私人录音、真实标注数据或凭据，分享日志和截图前请遮盖用户名、文件路径等敏感信息。

## 准备改动

项目采用 [GPL-3.0-only](LICENSE)。提交前请确认你有权按该许可证提供改动。引入第三方代码或素材时，请注明来源并保留其许可声明。

文档勘误和范围明确的小修复可以直接提交 PR。新增功能、交互调整或涉及已有标注兼容性的改动，建议先在 Issue 中讨论预期行为和影响范围。

1. 没有仓库写入权限时，先 [Fork AudioLabel](https://github.com/ushio2026-alt/audiolabel/fork)，再克隆自己的 Fork。
2. 从上游最新的 `main` 创建分支。功能和文档使用 `feature/codex-<topic>`，修复使用 `bugfix/<topic>`。环境准备和同步步骤见[本地开发指南](docs/development.md)。
3. 每个 PR 聚焦一个目标，避免混入无关格式化、依赖升级或本机文件。行为变更请补充测试，修复缺陷时尽量让测试能复现修复前的问题。
4. 提交前用 `git diff --cached` 检查暂存内容，移除个人路径和凭据。扫描方法见[敏感信息检查](docs/development.md#敏感信息检查)。按可独立审阅的改动拆分提交，遵循 Conventional Commits，格式为 `type(scope): description`，例如 `fix(playback): resume after switching devices`。

## 验证改动

按改动范围选择检查。涉及多类改动时，请分别验证，并在 PR 中列出实际结果、失败或未运行的项目及原因。

| 改动范围 | 提交前检查 |
| --- | --- |
| 文档或 GitHub 模板 | 预览 Markdown，核对链接和示例命令。修改 Issue 表单时检查 YAML 和表单字段。 |
| 前端、配置或打包脚本 | 运行 `npm run check:common`，覆盖类型、配置、前端测试、打包规则和快捷键构建。 |
| Rust 或 Tauri | 运行 `npm run check:native`，覆盖 Clippy、Rust 测试和文档测试。 |
| 界面或交互 | 对照[产品布局](docs/product/workspace.md)和[样式规范](STYLE.md)，检查深浅主题、900×640 和 1280×720、长名称、空白/加载/失败状态、键盘焦点和输入法。 |
| 音频、文件或标注保存 | 用 `npm run desktop` 在目标系统复测。涉及保存时检查旧数据往返、外部冲突、失败保留草稿和撤销。 |

`npm run dev` 仅提供浏览器内存演示。请将浏览器结果与桌面端真实文件、音频设备的验证结果分开记录。功能范围或兼容性有变化时，更新[功能矩阵](docs/design/feature-parity.md)，并在[实现说明](docs/design/implementation.md)中记录验证结果与限制。

## 创建 Pull Request

将分支推送到自己的远端，打开[分支比较页](https://github.com/ushio2026-alt/audiolabel/compare)。目标分支选择 `ushio2026-alt/audiolabel` 的 `main`，来源分支选择你的工作分支。使用 Fork 时，点击 **compare across forks** 选择自己的仓库。确认差异只包含本次改动后，点击 **Create pull request**。尚需讨论或验证时可以先创建 Draft PR。

- 用**标题**概括改动，建议沿用提交格式。
- 在**正文**中按 [PR 模板](.github/pull_request_template.md)说明动机、改动前后的行为和影响范围。完整解决某个 Issue 时写 `Closes #123`，仅关联时写 `Refs #123`。
- 列出**复测步骤和结果**。界面变化可在 PR 正文附脱敏前后截图。涉及格式、配置或存储时，说明旧数据能否继续使用、是否需要迁移以及如何恢复。

提交到 `main` 的 PR 会运行[自动检查](docs/development.md#pr-自动检查)。在 **Checks** 中查看失败的任务和步骤，修复后推送到原分支即可重跑。PR 检查无需配置发布密钥。

## 跟进评审

请在原分支追加修改，回复评审意见，并更新 PR 中的验证结果。出现冲突时，同步最新的上游 `main` 后重新运行相关检查。改写共享分支历史前请先与协作者协调。

维护者在评审和相关检查通过后按[线性历史约定](docs/development.md#线性历史)集成。普通贡献无需修改版本号、创建标签或发布安装包。
