import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { FONT_FILES, root } from "./shell.mjs";

const fontPaths = (file) =>
  readFileSync(path.join(root, file), "utf8").match(
    /\/fonts\/[\w.-]+\.woff2/g,
  ) ?? [];

// The font's name carries its version and appears in three files. A name left
// behind would fall back to a system font, or stop the service worker installing.
test("every font the app asks for exists", () => {
  for (const file of [
    "frontend/input.css",
    "frontend/shell.html",
    "frontend/sw.js",
  ]) {
    const used = fontPaths(file);
    assert.ok(used.length > 0, `${file} names no font`);
    for (const font of used)
      assert.ok(FONT_FILES.has(font), `${file}: ${font} is missing`);
  }
});
