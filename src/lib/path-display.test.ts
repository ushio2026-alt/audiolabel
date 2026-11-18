import { expect, it } from "vitest";
import { displayPath } from "./path-display";
it("displays Windows canonical drive and UNC paths without changing Chinese characters", () => {
  expect(displayPath(String.raw`\\?\C:\用户\中文录音 & 实验`)).toBe(String.raw`C:\用户\中文录音 & 实验`);
  expect(displayPath(String.raw`\\?\UNC\机器\共享\中文.wav`)).toBe(String.raw`\\机器\共享\中文.wav`);
  expect(displayPath("/录音/100%20真的.wav")).toBe("/录音/100%20真的.wav");
  expect(displayPath(String.raw`C:\音频\中文.wav`)).toBe(String.raw`C:\音频\中文.wav`);
});
