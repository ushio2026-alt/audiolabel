<p align="center"><img src="src-tauri/icons/icon.png" alt="AudioLabel" width="88" /></p>
<h1 align="center">AudioLabel</h1>
<p align="center">Select, audition and label WAV clips while keeping your source audio read-only.</p>
<p align="center">
  <a href="https://github.com/ushio2026-alt/audiolabel/releases"><img src="https://img.shields.io/github/v/release/ushio2026-alt/audiolabel?style=flat-square" alt="Release" /></a>
  <img src="https://img.shields.io/badge/Windows%20%7C%20macOS%20%7C%20Linux-Tauri%202-24c8db?style=flat-square" alt="Desktop platforms" />
  <a href="https://github.com/ushio2026-alt/audiolabel/stargazers"><img src="https://img.shields.io/github/stars/ushio2026-alt/audiolabel?style=flat-square" alt="Stars" /></a>
</p>
<p align="center"><a href="README.md">简体中文</a> · <b>English</b></p>
<p align="center">
  <a href="https://github.com/ushio2026-alt/audiolabel/releases/latest"><strong>Download</strong></a> ·
  <a href="#your-first-annotation">Quick start</a> ·
  <a href="#workspace">Workspace</a> ·
  <a href="#development-and-contributing">Contribute</a> ·
  <a href="https://github.com/ushio2026-alt/audiolabel/issues/new/choose">Report an issue</a>
</p>

![Dark workspace with a WAV file list, the selected Hello Atlas segment, two annotation rows and a chart of label counts.](docs/assets/screenshots/workspace-en.png)

AudioLabel is a desktop tool for marking time ranges in speech recordings and wake-word datasets. Replay a phrase, record the speaker and acoustic setting, then select a group in the chart to review the matching files. Audio decoding, analysis and annotation storage all run on your computer.

## Download

Open the [latest GitHub release](https://github.com/ushio2026-alt/audiolabel/releases/latest) and choose an installer under **Assets**. For private releases, sign in to GitHub with an account that has repository access.

| System | File | Installation |
| --- | --- | --- |
| Windows x64 | `*_x64-setup.exe` | Run the installer. It downloads WebView2 if needed. |
| macOS Apple Silicon | `*_aarch64.dmg` | Open the disk image and drag AudioLabel into Applications. |
| macOS Intel | `*_x64.dmg` | Use the Intel build. |
| Linux x86_64 | `*_amd64.AppImage` or `*_amd64.deb` | Give the AppImage execute permission or install the DEB on Debian or Ubuntu. |

Each target includes a `SHA256SUMS-<target>.txt` file. The Windows installer has no trusted publisher signature. The macOS build uses ad hoc signing and has not been notarized. See the [packaging guide](packaging/README.md).

## Your first annotation

1. **Open a recording.** Choose **File → Open WAV files…** or drop a folder onto the file sidebar.
2. **Apply a template.** Click **Choose template** above the annotation table. Select the wake-word template and click **Apply to workspace**.
3. **Listen to a segment.** Drag across the waveform and press <kbd>Space</kbd> to listen. By default, <kbd>←</kbd> and <kbd>→</kbd> adjust the start. Hold <kbd>Shift</kbd> to adjust the end.
4. **Save the label.** Press <kbd>B</kbd> or click **Add**. Enter the label, speaker and acoustic setting, then click **Save annotation**. Select a saved row and press <kbd>E</kbd> to edit it.

<p align="center"><img src="docs/assets/screenshots/annotation-en.png" width="440" alt="Light theme annotation form for Hello Atlas from 1.21 to 2.87 seconds" /></p>

In the example, **Hello Atlas** runs from **1.210 s** to **2.870 s**, a duration of **1.660 s**. By default the desktop app writes the row to `wakeword_001.txt` beside `wakeword_001.wav` as UTF-8 tab-separated text with a header. The screenshots use sample labels in the browser demo, which keeps changes in memory only.

## Workspace

| Task | How to do it |
| --- | --- |
| Isolate a phrase | Switch between waveform, spectrogram and combined views. Solo or mute channels and loop the selection. A new multichannel annotation must include the configured channel, CH1 by default. |
| Label recurring events | Define fields, options and groups in **Annotation templates**. Save common combinations as quick annotations and assign shortcuts. |
| Find examples to review | Filter by file mark, status or annotation file modification date. Choose **+ → Annotation statistics** in the right sidebar. Group by field and click a chart segment to find matching files. |
| Check timing and columns | Run **+ → Annotation checks**. Review the changes before converting files. Conversion backs up originals and can remove columns outside the template. |
| Share a batch | **File → Export** copies new or edited annotations, all annotations, or marked recordings with matching annotations. Statistics filters do not limit the export. |

Under **Settings → Annotations**, choose TXT / TSV, CSV or JSON and set separate read and output locations. Ordinary saves preserve unknown columns and historical empty values. AudioLabel reports conflicts if a file changes externally. See [storage and backups](docs/design/storage.md) and [feature coverage](docs/design/feature-parity.md).

## App updates

The current source includes in-app updates. Check the [release notes](https://github.com/ushio2026-alt/audiolabel/releases) for the features in your installer. Older clients require a manual install of the first updater-enabled release.

- Choose **Settings menu → Check for updates**. Automatic checks run at startup and every six hours by default. The app downloads and verifies the package only after you select **Install and restart**.
- Open the icon to the left of Search for release notes. **Later** keeps the icon visible. **Skip this version** silences reminders for that release. A manual check still shows it.
- In **Settings → About AudioLabel → Software update**, disable checks, change the interval or choose a [custom HTTPS feed](packaging/README.md#应用内更新). The default source is GitHub Releases. Private releases require [GitHub CLI](https://cli.github.com/) signed in with repository access.

## Development and contributing

AudioLabel uses React, TypeScript, Vite and Tauri 2 with Rust. Install Node.js 22.12+, stable Rust, Clippy and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). Run these commands from the repository root.

```sh
npm ci
npm run desktop
```

For a UI tour, run `npm run dev` and select **Load demo workspace**. Both entry points default to port 1420. The browser demo has no audio output or filesystem writes.

The following guides are in Chinese.

- [Local development and checks](docs/development.md) · [Packaging and releases](packaging/README.md) · [Submitting a PR](CONTRIBUTING.md)
- [Workspace guide](docs/product/workspace.md) · [Visual style](STYLE.md) · [Templates](docs/design/configurable-annotation-templates.md) · [Statistics](docs/design/annotation-statistics.md) · [Implementation and testing](docs/design/implementation.md)

## License

AudioLabel is licensed under the [GNU General Public License v3.0](LICENSE) (`GPL-3.0-only`). Third-party components retain their own licenses, including the [MIT license for the Roseus colormap](src/features/timeline/roseus.LICENSE).

## Star History

[![Star History](https://api.star-history.com/svg?repos=ushio2026-alt/audiolabel&type=Date)](https://www.star-history.com/#ushio2026-alt/audiolabel&Date)
