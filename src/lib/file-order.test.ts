import { expect, it } from "vitest";
import { naturalCompare, orderFiles } from "./file-order";
it("gives the same ordinals for Windows and POSIX roots, discovery orders and Unicode forms", () => {
  const relative = ["b/same.wav", "a/same.wav", "é/2.wav", "a/10.wav", "a/02.wav", "a/2.wav", "a/A.wav", "a/a.wav", "中/语音.wav"];
  const catalog = (root: string, separator: string, reverse: boolean) => (reverse ? [...relative].reverse() : relative).map(path => ({ id: path, name: path.split("/").at(-1)!, path: root + separator + path.replaceAll("/", separator).normalize(reverse ? "NFD" : "NFC"), sourceId: "local" }));
  const linux = orderFiles(catalog("/data", "/", false), ["/data"]);
  const windows = orderFiles(catalog("C:\\recordings", "\\", true), ["C:\\recordings"]);
  expect(windows.map(f => f.id)).toEqual(linux.map(f => f.id));
  const extended = catalog("C:\\recordings", "\\", true).map(file => ({ ...file, path: "\\\\?\\" + file.path }));
  expect(orderFiles(extended, ["C:\\recordings"]).map(f => f.id)).toEqual(linux.map(f => f.id));
  expect(linux.filter(f => f.name === "same.wav").map(f => f.id)).toEqual(["a/same.wav", "b/same.wav"]);
  expect(naturalCompare("n99999999999999999999", "n100000000000000000000")).toBeLessThan(0);
});
