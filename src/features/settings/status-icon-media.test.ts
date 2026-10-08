import { expect, it } from "vitest";
import { cropBounds, iconImportLimit, loadIconMedia, rasterDimensions, svgDimensions } from "./status-icon-media";
it("keeps a square crop inside wide and tall sources through pan and zoom", () => {
  expect(cropBounds(600, 200, { x: 300, y: 100, zoom: 1 })).toMatchObject({ left: 200, top: 0, size: 200 });
  expect(cropBounds(200, 600, { x: -10, y: 700, zoom: 2 })).toMatchObject({ left: 0, top: 500, size: 100 });
  expect(cropBounds(128, 128, { x: NaN, y: Infinity, zoom: NaN })).toMatchObject({ left: 0, top: 0, size: 128 });
});
it("checks PNG size before decoding and rejects malformed or oversized raster inputs", () => {
  const bytes = new Uint8Array(24); bytes.set([137,80,78,71,13,10,26,10]);
  const view = new DataView(bytes.buffer); view.setUint32(16, 128); view.setUint32(20, 128);
  expect(rasterDimensions(bytes, "png")).toEqual({ width: 128, height: 128 });
  view.setUint32(16, 9000); expect(() => rasterDimensions(bytes, "png")).toThrow("8192");
  view.setUint32(16, 5000); view.setUint32(20, 5000); expect(() => rasterDimensions(bytes, "png")).toThrow("1600");
  expect(() => rasterDimensions(new Uint8Array([255,216,255,192,0,2]), "jpeg")).toThrow("无法读取");
  expect(() => rasterDimensions(new Uint8Array([255,216,255,255,255,255]), "jpeg")).toThrow("无法读取");
});
it("rejects empty, oversized and unsupported files before creating a decoder", async () => {
  const signal = new AbortController().signal;
  await expect(loadIconMedia(new File([], "empty.png"), signal)).rejects.toThrow("非空");
  await expect(loadIconMedia(new File([new Uint8Array(iconImportLimit + 1)], "large.png"), signal)).rejects.toThrow("15MB");
  await expect(loadIconMedia(new File(["text"], "text.txt"), signal)).rejects.toThrow("支持 PNG");
});
it("preserves SVG viewBox proportions for relative or omitted dimensions before cropping", () => {
  const size = svgDimensions("100%", "100%", "0 0 600 200");
  expect(size).toEqual({ width: 600, height: 200 });
  expect(cropBounds(size.width, size.height, { x: size.width / 2, y: size.height / 2, zoom: 1 }))
    .toMatchObject({ left: 200, top: 0, size: 200 });
  expect(svgDimensions(null, null, "-10, -20, 600, 200")).toEqual(size);
  expect(svgDimensions("300px", "100%", "0 0 600 200")).toEqual({ width: 300, height: 100 });
  expect(svgDimensions("auto", "100px", "0 0 600 200")).toEqual({ width: 300, height: 100 });
  expect(svgDimensions(null, null, null)).toEqual({ width: 300, height: 150 });
});
it("converts physical SVG units to CSS pixels and enforces the decoded size bounds", () => {
  for (const length of ["1in", "2.54cm", "25.4mm", "101.6q", "72pt", "6pc", "9.6e1px"])
    expect(svgDimensions(length, "96", null)).toEqual({ width: 96, height: 96 });
  expect(svgDimensions("1in", "25.4mm", "0 0 600 200")).toEqual({ width: 96, height: 96 });
  expect(() => svgDimensions("100in", "1in", null)).toThrow("8192");
  expect(() => svgDimensions("100%", "100%", "0 0 5000 5000")).toThrow("1600");
});
it("rejects unresolved SVG units and malformed sizes instead of silently changing geometry", () => {
  for (const length of ["1em", "1rem", "10vw", "50vh", "calc(100% - 10px)", "10garbage", "0", "-1", "1e999px"])
    expect(() => svgDimensions(length, "100", "0 0 600 200")).toThrow("SVG 尺寸无效");
  for (const viewBox of ["", "0 0 100", "0 0 0 100", "0 0 -100 100", "0 0 NaN 100", "0 0 100 100 100"])
    expect(() => svgDimensions(null, null, viewBox)).toThrow("SVG 尺寸无效");
});
