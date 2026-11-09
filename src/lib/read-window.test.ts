import { expect, it, vi } from "vitest";
import { readWindow } from "./read-window";

it("starts the next bounded read before publishing a result to a slow UI consumer", async () => {
  let active = true;
  const finish: ((value: number) => void)[] = [];
  const read = vi.fn(() => new Promise<number>(resolve => finish.push(resolve)));
  const stream = readWindow([1, 2, 3], read, () => active, 1);
  const first = stream.next();
  expect(read).toHaveBeenCalledTimes(1);
  finish[0](10);
  expect((await first).value).toEqual({ item: 1, value: 10 });
  // The consumer may synchronously render or await before asking for another result.
  expect(read).toHaveBeenCalledTimes(2);
  active = false;
  finish[1](20);
  expect((await stream.next()).done).toBe(true);
  expect(read).toHaveBeenCalledTimes(2);
});
