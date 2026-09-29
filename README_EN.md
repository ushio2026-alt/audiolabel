<p align="center"><img src="src-tauri/icons/icon.png" alt="AudioLabel" width="112" /></p>
<h1 align="center">AudioLabel</h1>
<p align="center">Browse, listen, annotate, and check audio datasets on your own computer.</p>
<p align="center">
  <a href="https://github.com/ushio2026-alt/audiolabel/releases"><img src="https://img.shields.io/badge/version-0.0.1-0891b2?style=flat-square" alt="Version 0.0.1" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-475569?style=flat-square" alt="Windows, macOS and Linux" />
  <img src="https://img.shields.io/badge/Tauri-2-24c8db?style=flat-square&amp;logo=tauri&amp;logoColor=white" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/Rust%20%2B%20React-local--first-6366f1?style=flat-square" alt="Rust and React, local first" />
</p>
<p align="center">
  <a href="https://github.com/ushio2026-alt/audiolabel/releases/latest">Download</a> ·
  <a href="#features">Features</a> · <a href="packaging/README.md">Build and release</a> ·
  <a href="README.md">简体中文</a>
</p>

AudioLabel is a cross-platform desktop workbench for speech annotation. Rust handles audio processing and file persistence locally; React provides waveforms, spectrograms, template forms, and an adjustable workspace. Source audio stays read-only, with annotations stored separately.

## Features

| Workflow | Available capabilities |
| --- | --- |
| Browse and organize | Open WAV files or directories, drag and drop, search and status filters, recent sources, isolated workspace tabs |
| Inspect audio | Waveform, spectrogram and combined views; zoom and pan, per-channel display, time selection, dividers and boundary snapping |
| Listen precisely | Native playback, output device selection, channel Solo/Mute, monitoring gain and pan, playback speed, boundary audition |
| Annotate with templates | Add, edit, delete, undo/redo; configurable fields and groups, template import/export, quick annotation presets |
| Save and check | TXT/TSV, CSV and JSON, custom annotation directories, raw file preview, time-boundary checks, conflict detection and atomic saves |
| Analyze and focus | Background grouped statistics, linked file filtering, focus timer and local records |
| Customize | Chinese/English, light/dark themes, fonts, resizable panels, platform shortcuts and log export |

**Current limits:** annotation editing targets mono audio; multichannel audio supports inspection and playback. AI annotation, remote tasks and cloud sync are not enabled. Quantitative PSD, complete migration of legacy settings, and persistent drafts are outside this release's complete support scope. See the [capability matrix](docs/design/feature-parity.md).

## Install and use

Download an installer from [GitHub Releases](https://github.com/ushio2026-alt/audiolabel/releases). This private repository requires a GitHub account with access.

| System | Architecture | Package |
| --- | --- | --- |
| Windows | x64 | NSIS `.exe` setup wizard |
| macOS | Apple Silicon / Intel | Separate ARM64 / x64 `.dmg` files |
| Linux | x64 | `.AppImage` or `.deb`, built on Ubuntu 22.04 |

Windows installs for the current user and downloads WebView2 if needed. macOS builds are ad-hoc signed, without Developer ID notarization; Windows installers do not have a trusted publisher signature. OS security policies may restrict first launch. AppImages may need executable permission after download.

1. Open a WAV file or directory and select a recording.
2. Find a region in the waveform or spectrogram, then listen to refine its boundaries.
3. Choose a template, fill in its fields and save; inspect checks or statistics as needed.

By default, annotations for `audio.wav` are saved beside it as `audio.txt`, using UTF-8 TSV with a header. Settings allow other formats and directories. Preferences, templates, logs and databases live in separate per-user locations; see [storage paths](docs/design/storage.md). Save your work and close the app before upgrading. On Windows, use the existing directory and default upgrade option, keeping application data.

## Develop locally

Install Node.js 22.12+, stable Rust, and the [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
npm ci
npm run desktop
```

`npm run dev` starts an in-memory browser demo, which does not validate native disk access or audio devices. The browser demo and desktop development use port 1420; run one at a time.

```sh
npm run check:common   # Static checks, schemas, full frontend tests, shortcut builds
npm run check:native   # Clippy, all Rust target tests and documentation tests
npm run build          # TypeScript and production frontend build
```

Run the packaging entry point on its target OS. For example, `node packaging/windows.mjs --check-env` checks prerequisites and `node packaging/windows.mjs` checks, compiles and packages the application. Equivalent macOS/Linux scripts share the same implementation. Missing prerequisites produce platform-specific installation commands without automatically changing the system. See [packaging](packaging/README.md).

## Releases and documentation

Changes enter `main` through rebase/cherry-pick from feature branches. A version tag triggers one common check job followed by native tests and builds on each platform. A release with feature notes is published only after every target and its assets pass validation. CI uploads native bundle outputs directly, without an extra out directory; manual builds retain Actions artifacts only.

- [Workspace](docs/product/workspace.md) · [Implementation](docs/design/implementation.md) · [Capabilities](docs/design/feature-parity.md)
- [Templates](docs/design/configurable-annotation-templates.md) · [Statistics](docs/design/annotation-statistics.md) · [Background tasks](docs/design/background-tasks.md)
- [Visual guidelines](STYLE.md) · [Contributing](CONTRIBUTING.md) · [v0.0.1 release notes](docs/releases/v0.0.1.md)

## Star History

![Star History snapshot](docs/assets/star-history.svg)

[Stars](https://github.com/ushio2026-alt/audiolabel/stargazers) · [Raw SVG](https://raw.githubusercontent.com/ushio2026-alt/audiolabel/main/docs/assets/star-history.svg) · [Live history if made public](https://www.star-history.com/#ushio2026-alt/audiolabel&Date)

This is a real initial snapshot (2026-09-29, 0 stars), not an automatically updated time series. Private raw links require access, and third-party dynamic badges and Star History cannot read the repository anonymously. The static Shields badges above need no token; image URLs contain no credentials.
