import { expect, it } from "vitest";
import { ChannelLayout } from "./channel-layout";

it("moves display lanes while retaining source identity and visual range selection", () => {
  const layout = new ChannelLayout(4, "waveform");
  layout.setMode(2, "spectrum");
  layout.move(2, "top");
  expect(layout.getSnapshot().order).toEqual([2, 0, 1, 3]);
  expect(layout.range(2, 0)).toEqual([0, 2]);
  expect(layout.range(0, 2)).toEqual([0, 2]);
  layout.move(0, "bottom");
  layout.move(3, "up");
  layout.move(2, "down");
  expect(layout.getSnapshot().order).toEqual([3, 2, 1, 0]);
  expect(layout.getSnapshot().modes).toEqual(["waveform", "waveform", "spectrum", "waveform"]);
});

it("keeps boundary moves harmless and applies global views without losing order", () => {
  const layout = new ChannelLayout(2, "both");
  const before = layout.getSnapshot();
  layout.move(0, "up"); layout.move(1, "bottom"); layout.move(4, "top");
  expect(layout.getSnapshot()).toBe(before);
  layout.move(1, "top"); layout.setMode(1, "spectrum");
  layout.configureMode("waveform");
  expect(layout.getSnapshot()).toEqual({ order: [1, 0], modes: ["waveform", "waveform"] });
  layout.setMode(0, "both"); layout.resetOrder();
  expect(layout.getSnapshot()).toEqual({ order: [0, 1], modes: ["both", "waveform"] });
  expect(new ChannelLayout(2, "both").getSnapshot().order).toEqual([0, 1]);
});
