import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { git, readVersion, root } from "./lib.mjs";

export function verifyRef({ event, ref, cwd = root }) {
  const version = readVersion(cwd);
  const sha = git(["rev-parse", "HEAD"], cwd);
  if (event === "workflow_dispatch") {
    if (ref !== "refs/heads/main") throw new Error("Manual packaging must run from main.");
  } else if (event === "push") {
    if (ref !== `refs/tags/v${version}`) throw new Error(`Expected version tag refs/tags/v${version}, received ${ref}.`);
    if (git(["rev-parse", `${ref}^{commit}`], cwd) !== sha) throw new Error("Tag does not point to the checked-out commit.");
  } else {
    throw new Error(`Unsupported packaging event: ${event}`);
  }
  // A tag has no branch of its own; a branches filter cannot enforce this.
  git(["merge-base", "--is-ancestor", sha, "refs/remotes/origin/main"], cwd);
  return { version, sha };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = verifyRef({ event: process.env.GITHUB_EVENT_NAME, ref: process.env.GITHUB_REF });
    console.log(`Verified main release source: ${result.sha} (v${result.version})`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `sha=${result.sha}\nversion=${result.version}\n`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
