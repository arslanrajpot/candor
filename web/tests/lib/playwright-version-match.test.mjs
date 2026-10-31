// The hosted image installs exactly one browser build: the one the ROOT
// package's playwright version expects (Dockerfile.render). The web app
// launches its own browser for Apply through playwright-core, which looks for
// the build ITS version expects. A mismatch fails only in production, with
// "Executable doesn't exist at /ms-playwright/chromium_headless_shell-NNNN".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel) => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8"));

test("web playwright-core is pinned to the same exact version as the root playwright", () => {
  const root = read("../../../package.json");
  const web = read("../../package.json");
  const rootVersion = root.dependencies?.playwright ?? root.devDependencies?.playwright;
  const webVersion = web.dependencies?.["playwright-core"] ?? web.devDependencies?.["playwright-core"];
  assert.match(webVersion, /^\d+\.\d+\.\d+$/, "pin an exact version, not a range");
  assert.equal(webVersion, rootVersion);
});
