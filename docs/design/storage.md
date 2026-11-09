# 用户数据与临时文件

应用标识 `com.vbot.audiolabel` 为现有安装的数据兼容标识。安装路径不决定用户数据位置；不应在补丁版本中随意更换该标识。

| 内容 | Windows | macOS | Linux 默认位置 |
| --- | --- | --- | --- |
| 配置与模板 | `%APPDATA%\com.vbot.audiolabel\` | `~/Library/Application Support/com.vbot.audiolabel/` | `~/.config/com.vbot.audiolabel/` |
| 数据库 | `%APPDATA%\com.vbot.audiolabel\` | `~/Library/Application Support/com.vbot.audiolabel/` | `~/.local/share/com.vbot.audiolabel/` |
| 日志 | `%LOCALAPPDATA%\com.vbot.audiolabel\logs\` | `~/Library/Logs/com.vbot.audiolabel/` | `~/.local/share/com.vbot.audiolabel/logs/` |

Linux 遵循 `XDG_CONFIG_HOME` / `XDG_DATA_HOME` 覆盖。目录来自 Tauri 的 app_config_dir、app_data_dir 与 app_log_dir。

- settings.json：用户设置；templates.json：当前模板库；template.json：旧模板迁移来源。
- index.sqlite3：数据目录中的文件索引、最近标注定位及操作历史（最多 1000 条）；focus.sqlite3：配置目录中的专注记录。SQLite 的 WAL/SHM 文件位于数据库旁，由 SQLite 管理。
- runtime.YYYY-MM-DD.jsonl：按日轮转的日志，默认最多保留 7 个文件。日志等级与保留数量重启生效。导出的 .log 写入用户选定的位置。
- 标注文件位于音频旁或用户配置的标注目录，独立于安装程序和用户配置目录；原始音频只读。

保存配置、模板、标注或导出日志时，临时文件创建在目标文件的同一目录，成功后原子替换。正常退出会清理临时文件，异常终止可能遗留。音频解码/分析缓存目前在内存中；WebView 可能另有其系统管理的缓存。

升级前保存工作并退出应用。Windows NSIS 默认先卸载旧程序再安装新版；保留应用数据，不勾选删除应用数据。配置格式迁移由应用负责，安装器不提供数据格式迁移或事务回滚保证。

标注成功落盘后，操作历史记录文件身份、名称、路径、操作名称、时间和标注数；每个文件的最近保存顺序独立保留，不因历史列表裁剪而丢失。工作区重新导入时只查询该工作区包含的文件。数据库更新失败会提示“文件已保存，但操作历史持久化失败”，不能把已完成的文件写入当作失败回滚。旧索引只恢复每个文件最后一次已知保存，缺失的详细历史不能重建。

显式模板格式修复会在标注文件同目录创建 `<原扩展名>.backup-<唯一标识>` 备份，然后原子替换。备份不自动删除。检查和预览不写文件；普通模板更新不迁移历史文件。配置的保存路径或模板修订在确认后发生变化时，旧确认不能覆盖新的目标文件。

文件状态图标使用可选 `settings.json.fileStatusIcons`。静态图片裁剪结果为 128×128 PNG data URL，每项最多 100000 字符；仅允许四个已知状态。动态图配置为 `{asset, fit, poster}`，其中 `asset` 是 SHA-256 内容哈希加 `.gif`/`.webm`，`fit` 为 contain/cover/fill，`poster` 为同样有界的 128px PNG。原动画副本放在配置目录的 `status-icons/`，不保存用户选择的原始路径。原子写入、按内容去重，读取时校验标识、大小与哈希，不接受路径穿越或符号链接。

可选 `fileStatusIconSize` 为 12–24 的整数，省略时显示 16px，旧配置无需迁移。前端和 Rust 共用 schema 校验；改大小只更新显示偏好，不重写图像或动画资源。失败时保留已保存尺寸及可重试草稿。

替换/恢复图标不自动删除旧动画副本，以兼容其他窗口仍持有的配置及失败后的重试。复制配置到另一台机器时，可同时复制 `status-icons/`；缺少副本时仍有封面与文字。浏览器演示只保留当前页面的内存资源，不承诺刷新后持久化。每个动态图文件上限 15MiB，内存 blob URL 由可见消费者共享并在最后一个消费者离开时释放。

## 标注锁文件

标注旁的 `文件名.audiolabel.lock` 是跨进程文件锁载体，供保存、格式转换、字段同步和删除等操作协调访问。锁的占用由操作系统管理，不通过文件内容或“文件是否存在”判断；操作结束释放系统锁，但保留旁文件。长文件名使用带摘要的有界旁文件名。

应用运行时不要删除锁文件：删除再创建可能使不同进程锁住不同文件对象，破坏并发保护。残留旁文件不是标注记录或备份，也不表示永久锁定，无需日常清理。应用的“删除匹配的标注文件”只删除确认的标注真源，保留锁文件、已有备份和原始音频。
