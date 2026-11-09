import { expect, it } from "vitest";
import { moveAnnotationBoundary as move } from "./annotation-boundary";
it("preserves opposite edges, minimum duration and the file bounds at sample precision", () => {
  expect(move([1,2],0,-2,10,16000,20)).toEqual([0,2]);
  expect(move([1,2],0,3,10,16000,20)).toEqual([1.98,2]);
  expect(move([1,2],1,0,10,16000,20)).toEqual([1,1.02]);
  expect(move([1,2],1,20,10,16000,20)).toEqual([1,10]);
  expect(move([1,2],0,.123456,10,16000,20)).toEqual([.1234375,2]);
});
