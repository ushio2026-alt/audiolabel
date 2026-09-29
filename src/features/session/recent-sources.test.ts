import { expect, it } from "vitest";
import { groupRecentSources, type RecentSource } from "./recent-sources";

it("caps directories and files independently while retaining newest-first order", () => {
  const history: RecentSource[] = Array.from({ length: 10 }, (_, index) => [
    { kind: "file" as const, name: `${index}.wav`, path: `/audio/${index}.wav` },
    { kind: "directory" as const, name: `${index}`, path: `/audio/${index}` },
  ]).flat();
  const groups = groupRecentSources(history);
  expect(groups.directories.map((source) => source.name)).toEqual(["0", "1", "2", "3", "4", "5"]);
  expect(groups.files.map((source) => source.name)).toEqual(["0.wav", "1.wav", "2.wav", "3.wav", "4.wav", "5.wav"]);
  expect(history).toHaveLength(20);
});

it("handles an empty history and a single available group", () => {
  expect(groupRecentSources([])).toEqual({ directories: [], files: [] });
  const directory: RecentSource = { kind: "directory", name: "audio", path: "/audio" };
  expect(groupRecentSources([directory])).toEqual({ directories: [directory], files: [] });
});
