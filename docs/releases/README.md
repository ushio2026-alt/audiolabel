# AudioLabel 发行说明规范

每个版本只维护一份 `docs/releases/v<版本>.md`，标签流水线会将全文作为 GitHub Release 正文。标题由流水线生成，格式为 `AudioLabel vMAJOR.MINOR.PATCH`。正文参考 [Winc v0.3.1030](https://github.com/DEEIX-AI/Winc/releases/tag/v0.3.1030) 的分类、变更引用和平台下载表。

历史版本文件记录对应标签的功能和限制。草稿或缺少附件的版本仍可保留本地说明，实际可下载的版本以 [GitHub Releases](https://github.com/ushio2026-alt/audiolabel/releases) 为准。

## 写作规则

1. **确定范围。** 对照上一次正式发布与本次候选提交，只收录用户能感知的变化。按「✨ 新增功能」「⚡ 体验优化」「🐛 问题修复」排序，跳过空组。新操作归入新增，已有流程的改进归入优化，行为偏离预期归入修复。
2. **一条讲清一件事。** 先写用户执行的操作或遇到的问题，再写结果。优先说明默认行为、快捷键、设置路径及数据影响。仅在受影响的平台前标注系统名。合并同一问题的多次修补，略去内部重构、构建日志和通用安装说明。
3. **提供依据。** 条目末尾优先链接相关 PR，没有 PR 时可用短提交号链接完整提交。同版所有条目来自同一提交时，用页尾的完整变更链接即可。仅引用已核实的编号和测量数据。
4. **中英对应。** 中文直接展示，英文放在展开区，分类、顺序、条数、数值和引用保持一致。按该版本实际界面翻译设置名。保留模板中的 `<details>` 和 `</details>`，标签前后各留空行。更新弹窗按这两个标签区分语言，以纯文本展示所选语言的前 160 个非空内容行。中文写在展开区之前，英文写在展开区内，下载表放在展开区之后。
5. **共用下载表。** 每行列明系统和架构，链接该版本安装包及对应的 SHA-256 文件。同一架构的多种格式放在同一行。末尾链接上次正式版本与本次版本的比较页。`latest.json` 与 macOS 的 `.app.tar.gz` 供应用内更新使用，手动下载表仍链接 DMG。详见[签名发布流程](../../packaging/README.md#应用内更新)。

## 发布核对

- 复制下面的模板，将 `{version}`、`{previous}` 替换为不带 `v` 的三段版本号，替换示例内容和提交引用。可对照 [v0.0.13](v0.0.13.md) 和 [v0.0.14](v0.0.14.md)。
- 发布前核对标签范围、快捷键和配置默认值。上传后按 Release 附件的实际名称、架构和下载地址核对每个链接，平台调整时同步更新模板。
- 更正已发布的说明时，在主分支对应文件和 GitHub Release 同步正文，保留原标签、安装包和发布状态。核对两处正文一致，并确认最新版标记未变。应用内说明读取发布时写入 `latest.json` 的 `notes` 快照，编辑 Release 正文不会自动重建此附件。

## 可复制模板

```markdown
### ✨ 新增功能

- **功能名称**　说明如何使用，以及默认行为。 [`{short}`](https://github.com/ushio2026-alt/audiolabel/commit/{commit})

### ⚡ 体验优化

- 说明哪一步操作更方便了。 [`{short}`](https://github.com/ushio2026-alt/audiolabel/commit/{commit})

### 🐛 问题修复

- 修复在特定条件下出现的具体问题。 [`{short}`](https://github.com/ushio2026-alt/audiolabel/commit/{commit})

<details>
<summary>English release notes</summary>

### ✨ Features

- **Feature name** Explain the action and its default behavior. [`{short}`](https://github.com/ushio2026-alt/audiolabel/commit/{commit})

### ⚡ Improvements

- Describe the improvement to an existing workflow. [`{short}`](https://github.com/ushio2026-alt/audiolabel/commit/{commit})

### 🐛 Fixes

- Describe the issue and when it occurred. [`{short}`](https://github.com/ushio2026-alt/audiolabel/commit/{commit})

</details>

### ⏬ 下载 / Download

| 平台 / Platform | 安装包 / Installer | 校验 / Checksum |
| --- | --- | --- |
| macOS · Apple Silicon | [`AudioLabel_{version}_aarch64.dmg`](https://github.com/ushio2026-alt/audiolabel/releases/download/v{version}/AudioLabel_{version}_aarch64.dmg) | [SHA-256](https://github.com/ushio2026-alt/audiolabel/releases/download/v{version}/SHA256SUMS-aarch64-apple-darwin.txt) |
| macOS · Intel | [`AudioLabel_{version}_x64.dmg`](https://github.com/ushio2026-alt/audiolabel/releases/download/v{version}/AudioLabel_{version}_x64.dmg) | [SHA-256](https://github.com/ushio2026-alt/audiolabel/releases/download/v{version}/SHA256SUMS-x86_64-apple-darwin.txt) |
| Windows · x64 | [`AudioLabel_{version}_x64-setup.exe`](https://github.com/ushio2026-alt/audiolabel/releases/download/v{version}/AudioLabel_{version}_x64-setup.exe) | [SHA-256](https://github.com/ushio2026-alt/audiolabel/releases/download/v{version}/SHA256SUMS-x86_64-pc-windows-msvc.txt) |
| Linux · x86_64 | [`AudioLabel_{version}_amd64.AppImage`](https://github.com/ushio2026-alt/audiolabel/releases/download/v{version}/AudioLabel_{version}_amd64.AppImage) · [`AudioLabel_{version}_amd64.deb`](https://github.com/ushio2026-alt/audiolabel/releases/download/v{version}/AudioLabel_{version}_amd64.deb) | [SHA-256](https://github.com/ushio2026-alt/audiolabel/releases/download/v{version}/SHA256SUMS-x86_64-unknown-linux-gnu.txt) |

[完整变更 / Full changelog · v{previous} → v{version}](https://github.com/ushio2026-alt/audiolabel/compare/v{previous}...v{version})
```
