import { expect, it } from "vitest";
import { channelAtPosition } from "./AudioTracks";

it("hits actual unequal lanes rather than dividing total height by channel count", () => {
  const bounds = [
    { top: 100, bottom: 436 },
    { top: 443, bottom: 696 },
  ];
  expect(channelAtPosition(420, bounds)).toBe(0);
  expect(channelAtPosition(450, bounds)).toBe(1);
  expect(channelAtPosition(0, bounds)).toBe(0);
  expect(channelAtPosition(1000, bounds)).toBe(1);
});
it("handles vertical scrolling, divider gaps and out-of-bounds gesture extension", () => {
  const bounds = [
    { top: -200, bottom: -56 },
    { top: -49, bottom: 251 },
    { top: 258, bottom: 500 },
  ];
  expect(channelAtPosition(20, bounds)).toBe(1);
  expect(channelAtPosition(254, bounds)).toBe(2);
  expect(channelAtPosition(450, bounds)).toBe(2);
  expect(channelAtPosition(-300, bounds)).toBe(0);
});
