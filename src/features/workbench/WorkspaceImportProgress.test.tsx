import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { WorkspaceImportProgress } from "./WorkspaceImportProgress";

it("reports discovered files while scanning without inventing a total or percentage", () => {
  const html = renderToStaticMarkup(<WorkspaceImportProgress name="目录" progress={{ phase: "scanning", completed: 850, discovered: 640, total: null }} />);
  expect(html).toContain("已检查 850 项，找到 640 个 WAV 文件");
  expect(html).not.toContain('role="progressbar"');
  expect(html).not.toContain("%");
});

it("shows stage-specific file counts and an accessible measured percentage", () => {
  const html = renderToStaticMarkup(<WorkspaceImportProgress progress={{ phase: "reading", completed: 600, total: 2400, discovered: 2400 }} />);
  expect(html).toContain("正在读取音频信息和标注…");
  expect(html).toContain("600/2400 个文件 · 25%");
  expect(html).toContain('aria-valuenow="25"');
});

it("switches to opening audio instead of leaving the entire import at 100 percent", () => {
  const html = renderToStaticMarkup(<WorkspaceImportProgress progress={{ phase: "opening", completed: 2400, total: 2400, discovered: 2400 }} />);
  expect(html).toContain("正在打开工作区音频…");
  expect(html).not.toContain('role="progressbar"');
  expect(html).not.toContain("100%");
});
