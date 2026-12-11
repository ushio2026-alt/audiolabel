// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TooltipProvider } from "../../components/ui/controls";
import { AnnotationHistory } from "./AnnotationHistory";
it("exposes the full filename, copies it and navigates through the guarded workspace callback", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const copy = vi.fn(async () => {}); vi.stubGlobal("navigator", { clipboard: { writeText: copy } });
  const host = document.createElement("div"), root = createRoot(host); document.body.append(host);
  const item = { id: 1, fileId: "a", ordinal: 17, fileName: "very-long.take.02.WAV", path: "/fixture/a.wav", action: "新增标注", time: "2026-01-01T00:00:00Z", rows: 1 };
  const navigate = vi.fn(async () => true).mockResolvedValueOnce(false);
  try {
    await act(async () => root.render(<TooltipProvider><AnnotationHistory activity={[item]} undo={[]} locked={false} onNavigate={navigate} /></TooltipProvider>));
    await act(async () => host.querySelector<HTMLButtonElement>(".history-file-name")!.click());
    expect(document.querySelector(".history-file-card strong")?.textContent).toBe("#17 very-long.take.02.WAV");
    const buttons = document.querySelectorAll<HTMLButtonElement>(".history-card-actions button");
    await act(async () => buttons[0].click());
    expect(copy).toHaveBeenCalledExactlyOnceWith("very-long.take.02");
    await act(async () => buttons[1].click());
    expect(navigate).toHaveBeenCalledExactlyOnceWith(item);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("跳转失败");
    expect(document.querySelector(".history-file-card")).not.toBeNull();
    await act(async () => document.querySelectorAll<HTMLButtonElement>(".history-card-actions button")[1].click());
    expect(navigate).toHaveBeenCalledTimes(2);
    expect(document.querySelector(".history-file-card")).toBeNull();
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("filters the full history before paging, scopes by exact file path and resets the page", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"), root = createRoot(host); document.body.append(host);
  const activity = Array.from({length: 125}, (_, i) => ({id:125-i,fileId:`id-${i}`,fileName:`record-${i}.wav`,path:i===124?"/other/target.wav":"/current/a.wav",action:i===124?"删除标注":"新增标注",time:"2026-11-16T01:02:03Z",rows:i}));
  const navigate = vi.fn(async () => true);
  const render = (path = "/current/a.wav") => root.render(<TooltipProvider><AnnotationHistory activity={activity} undo={[]} locked={false} currentFile={{name:"a.wav",path}} onNavigate={navigate} /></TooltipProvider>);
  const input = () => host.querySelector<HTMLInputElement>("input")!;
  const type = async (value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input(),value); input().dispatchEvent(new Event("input",{bubbles:true})); });
  try {
    await act(async () => render()); expect(host.querySelectorAll(".history-record")).toHaveLength(50);
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="下一页"]')!.click());
    expect(host.querySelector(".history-file-name")?.textContent).toBe("record-50.wav");
    await type("/OTHER 删除");
    expect(host.querySelectorAll(".history-record")).toHaveLength(1);
    expect(host.querySelector(".history-file-name")?.textContent).toBe("record-124.wav");
    await act(async () => host.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click());
    expect(host.textContent).toContain("没有匹配的操作记录");
    await act(async () => render("/other/target.wav")); expect(host.querySelectorAll(".history-record")).toHaveLength(1);
    await type("");
    await act(async () => host.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click());
    expect(host.querySelector(".history-file-name")?.textContent).toBe("record-0.wav");
    expect(host.querySelectorAll(".history-day")).toHaveLength(1);
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("shows bounded before/after details and keeps guarded navigation errors retryable", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"), root = createRoot(host); document.body.append(host);
  const row = {start:"1.000",end:"2.000",fields:[{key:"wake_word",label:"标注词",value:"before"}],truncated:false};
  const item = {id:1,fileId:"a",fileName:"a.wav",path:"/a.wav",action:"修改标注",time:"invalid",rows:1,changes:{before:1,after:1,removed:{count:1,rows:[row]},added:{count:4,rows:[{...row,fields:[{...row.fields[0],value:"after"}],truncated:true}]}}};
  const navigate = vi.fn(async () => true).mockRejectedValueOnce({message:"文件已移除"});
  const render = (locked: boolean) => root.render(<TooltipProvider><AnnotationHistory activity={[item]} undo={[{label:"新增标注",applied:true},{label:"修改标注",applied:false}]} locked={locked} onNavigate={navigate} /></TooltipProvider>);
  try {
    await act(async () => render(true));
    const jump = () => host.querySelector<HTMLButtonElement>('[aria-label="跳转到文件：a.wav"]')!;
    expect(jump().disabled).toBe(true);
    await act(async () => jump().click()); expect(navigate).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('.history-changes > button')!.click());
    expect(host.textContent).toContain("before"); expect(host.textContent).toContain("after");
    expect(host.textContent).toContain("另有 3 条未展开"); expect(host.textContent).toContain("字段摘要已截断");
    expect(host.textContent).toContain("时间未知");
    await act(async () => host.querySelector<HTMLButtonElement>('.history-undo-trigger')!.click());
    expect(host.textContent).toContain("可撤销"); expect(host.textContent).toContain("可重做");
    await act(async () => render(false)); await act(async () => jump().click());
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("文件已移除");
    await act(async () => jump().click()); expect(navigate).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
