# 用户数据与临时文件

应用标识 `com.vbot.audiolabel` 为现有安装的数据兼容标识。安装路径不决定用户数据位置；不应在补丁版本中随意更换该标识。

| 内容 | Windows | macOS | Linux 默认位置 |
| --- | --- | --- | --- |
| 配置与模板 | `%APPDATA%\com.vbot.audiolabel\` | `~/Library/Application Support/com.vbot.audiolabel/` | `~/.config/com.vbot.audiolabel/` |
| 数据库 | `%APPDATA%\com.vbot.audiolabel\` | `~/Library/Application Support/com.vbot.audiolabel/` | `~/.local/share/com.vbot.audiolabel/` |
| 日志 | `%LOCALAPPDATA%\com.vbot.audiolabel\logs\` | `~/Library/Logs/com.vbot.audiolabel/` | `~/.local/share/com.vbot.audiolabel/logs/` |

Linux 遵循 `XDG_CONFIG_HOME` / `XDG_DATA_HOME` 覆盖。目录来自 Tauri 的 app_config_dir、app_data_dir 与 app_log_dir。

- settings.json：用户设置；templates.json：当前模板库；template.json：旧模板迁移来源。
- index.sqlite3：数据目录中的索引；focus.sqlite3：配置目录中的专注记录。SQLite 的 WAL/SHM 文件位于数据库旁，由 SQLite 管理。
- runtime.YYYY-MM-DD.jsonl：按日轮转的日志，默认最多保留 7 个文件。日志等级与保留数量重启生效。导出的 .log 写入用户选定的位置。
- 标注文件位于音频旁或用户配置的标注目录，独立于安装程序和用户配置目录；原始音频只读。

保存配置、模板、标注或导出日志时，临时文件创建在目标文件的同一目录，成功后原子替换。正常退出会清理临时文件，异常终止可能遗留。音频解码/分析缓存目前在内存中；WebView 可能另有其系统管理的缓存。

升级前保存工作并退出应用。Windows NSIS 默认先卸载旧程序再安装新版；保留应用数据，不勾选删除应用数据。配置格式迁移由应用负责，安装器不提供数据格式迁移或事务回滚保证。
