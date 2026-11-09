import { expect, it } from "vitest";
import { ioCapabilities, ioConcurrency } from "./io-concurrency";
it.each([[1,1,1,1], [2,1,1,1], [8,7,4,2], [32,31,16,8], [64,63,32,16]])("derives limits from %s logical processors", (cores, max, catalog, check) => {
  const hardware = ioCapabilities(cores);
  expect(hardware.maxConcurrency).toBe(max);
  expect(ioConcurrency(undefined, hardware)).toEqual({catalogConcurrency:catalog,checkConcurrency:check,repairPreflightConcurrency:check});
  expect(ioConcurrency({performance:{catalogConcurrency:128}}, hardware).catalogConcurrency).toBe(max);
  expect(ioConcurrency({performance:{catalogConcurrency:1}}, hardware).catalogConcurrency).toBe(1);
});
