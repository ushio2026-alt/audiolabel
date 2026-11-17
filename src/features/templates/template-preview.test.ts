import { expect, it } from "vitest";
import raw from "../../../config/templates/wake-word.json";
import { defaults } from "../../lib/annotation";
import { parseTemplate } from "./template-model";
import { reconcileTemplatePreview } from "./template-preview";

it("updates changed defaults and retains unrelated trial input through layout edits and key renames", () => {
  const before = parseTemplate(raw), next = structuredClone(before);
  next.fields[0].default = "new default";
  const speaker = next.fields.find(field => field.key === "speaker_type")!;
  speaker.identity = speaker.key; speaker.key = "speaker";
  next.ui!.groups[0].label = "renamed group";
  const row = reconcileTemplatePreview(before, next, { ...defaults(before), wake_word: "trial", speaker_type: "成年女", note: "keep trial" });
  expect(row).toMatchObject({ wake_word: "new default", speaker: "成年女", note: "keep trial" });
  expect(row).not.toHaveProperty("speaker_type");
});

it("resets incompatible choices and changed types, initializes added fields and removes deleted preview values", () => {
  const before = parseTemplate(raw), next = structuredClone(before);
  const speaker = next.fields.find(field => field.key === "speaker_type")!;
  speaker.options = [{ value: "new", label: "New" }]; speaker.default = "new";
  Object.assign(next.fields[0], { kind: "boolean", default: "no" });
  next.fields = next.fields.filter(field => field.key !== "note");
  next.fields.push({ key: "extra", label: "Extra", kind: "text", required: false, default: "added" });
  const row = reconcileTemplatePreview(before, next, { ...defaults(before), speaker_type: "成年女", note: "removed" });
  expect(row).toMatchObject({ wake_word: "no", speaker_type: "new", extra: "added" });
  expect(row).not.toHaveProperty("note");
});
