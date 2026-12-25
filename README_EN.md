<p align="center"><img src="src-tauri/icons/icon.png" alt="AudioLabel" width="112" /></p>
<h1 align="center">AudioLabel</h1>
<p align="center">A local audio workspace for listening, annotation, checks and statistics.</p>
<p align="center"><a href="https://github.com/ushio2026-alt/audiolabel/releases"><img src="https://img.shields.io/github/v/release/ushio2026-alt/audiolabel?style=flat-square" alt="Release" /></a> <img src="https://img.shields.io/badge/Windows%20%7C%20macOS%20%7C%20Linux-Tauri%202-24c8db?style=flat-square" alt="Desktop platforms" /></p>
<p align="center"><a href="README.md">简体中文</a> · <b>English</b></p>
<p align="center"><a href="#download">Download</a> · <a href="#features">Features</a> · <a href="#getting-started">Getting started</a> · <a href="#development">Development</a> · <a href="#documentation">Documentation</a></p>

Built with React, TypeScript and Rust / Tauri. Audio processing and annotation storage run locally; source audio remains read-only. This README describes the current source. Consult the corresponding release notes for features included in a published installer.

## Download

Download published installers from [GitHub Releases](https://github.com/ushio2026-alt/audiolabel/releases). A draft or failed build is not a completed release.

| Platform | Architecture | Installer |
| --- | --- | --- |
| Windows | x64 | NSIS `.exe` |
| macOS | Apple Silicon / Intel | Separate `.dmg` builds |
| Linux | x64 | `.AppImage` / `.deb` |

Windows downloads WebView2 if needed. Windows packages are not publisher-signed; macOS uses ad-hoc signing without Developer ID notarization. Linux uses an Ubuntu 22.04 build baseline; AppImages may need `chmod +x`. Save work and close the app before upgrading, retaining user data. See [packaging](packaging/README.md).

### App updates

The desktop app checks [GitHub Releases](https://github.com/ushio2026-alt/audiolabel/releases) at startup and every six hours by default. Use **Settings menu → Check for updates** to check manually. Change the schedule and source under **Settings → About AudioLabel → Software update**. Private releases require [GitHub CLI](https://cli.github.com/) signed in with repository access.

Select the update icon before Search to read the release notes. **Later** keeps the icon available. **Skip this version** suppresses automatic reminders for that release. Manual checks still show skipped versions. Only **Install and restart** downloads and verifies the package. Install the first updater-enabled release manually.

## Features

- [x] **Workspaces**: WAV files, folders and drag-and-drop; isolated tabs; search, status and annotation modification-date filters; recent sources and last-annotated navigation. Filtering preserves original list numbers.
- [x] **Multichannel views**: waveforms, spectrograms and combined views; channel order and individual view modes; wheel/modifier-wheel/pinch zoom, horizontal panning, vertical trackpad scrolling and selection focus.
- [x] **Listening**: native playback, output devices, channel selection, Solo/Mute, gain, pan, speed, looping and boundary audition.
- [x] **Template annotation**: mono/multichannel editing, undo/redo, fields, groups, defaults, live previews, revisions, JSON import/export and quick presets.
- [x] **Storage**: TXT/TSV, CSV and JSON; ordered read locations with independent depths and a separate save directory with optional parent-folder levels; preservation of unknown columns and historical empty values, conflict checks and atomic writes.
- [x] **Checks and statistics**: time/template checks, explicit backed-up repair, date and field filtering.
- [x] **Preferences**: Chinese/English, light/dark themes, fonts, shortcuts, sidebar widths, annotation dock height, operation history, focus timer, analysis budgets and log export.

## Getting started

1. Open WAV files or a folder, or drop them onto the file sidebar.
2. Select a template and explicitly apply it to the workspace. Browsing and playback work without a binding; annotation changes require one.
3. Select a time range and audition it. New multichannel annotations require the configured annotation channel in the selection (CH1 by default).
4. Save the fields. By default, `audio.wav` uses adjacent `audio.txt`: UTF-8 TSV with a header. Annotations remain file-level time segments without an added channel column.
5. Add a checks/statistics tab. Date filters use the annotation file's last modification date. File → Export copies new or edited annotation files, or all annotation files in the current workspace, without moving or rewriting originals.

Settings → Annotations provides ordered input locations, output and file-export options. Existing saved output takes priority over read locations; ambiguous matches report a conflict. File → Export copies new (previously saved by this app) or all annotation files in the current workspace. Each batch keeps the nearest parent folder by default, with configurable depth and collision checks. A single toast shows actual copy progress and the final result. See [storage](docs/design/storage.md).

## Development

Install Node.js 22.12+, Rust stable and [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
npm ci
npm run desktop
npm run check:common
npm run check:native
npm run package:windows
# On macOS/Linux: npm run package:macos / npm run package:linux
```

Run packaging on the target platform. `npm run dev` is an in-memory browser demo, not proof of native filesystem or audio behavior. The default development port is 1420; avoid starting two servers on it.

See the [local development guide](docs/development.md) for setup and branching. You can [report a bug or request a feature](https://github.com/ushio2026-alt/audiolabel/issues/new/choose). Please read the [contributing guide](CONTRIBUTING.md) before opening a pull request.

## Documentation

- [Product layout](docs/product/workspace.md) · [Style](STYLE.md)
- [Templates](docs/design/configurable-annotation-templates.md) · [Statistics](docs/design/annotation-statistics.md) · [Storage](docs/design/storage.md)
- [Feature scope](docs/design/feature-parity.md) · [Implementation and validation](docs/design/implementation.md)
- [Build/release rules](packaging/README.md) · [v0.0.14 notes](docs/releases/v0.0.14.md)

## Star History

[![Star History](https://api.star-history.com/svg?repos=ushio2026-alt/audiolabel&type=Date)](https://www.star-history.com/#ushio2026-alt/audiolabel&Date)
