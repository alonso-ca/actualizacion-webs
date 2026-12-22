import test from "node:test";
import assert from "node:assert/strict";
import { createDiff, extractReadableText } from "../src/monitor.js";

test("extracts readable text and ignores scripts, styles, and markup", () => {
  assert.equal(
    extractReadableText("<h1>News &amp; updates</h1><script>hidden()</script><p>First line</p><p>Second</p>", "text/html"),
    "News & updates\nFirst line\nSecond",
  );
});

test("reports added and removed lines in order", () => {
  assert.deepEqual(createDiff("Title\nOld item\nKeep", "Title\nNew item\nKeep\nExtra"), {
    added: ["New item", "Extra"],
    removed: ["Old item"],
  });
});

test("handles large diffs without allocating a quadratic matrix", () => {
  const before = Array.from({ length: 250 }, (_, i) => `Line ${i}`).join("\n");
  const after = before.replace("Line 120", "Updated 120");
  const diff = createDiff(before, after);
  assert.deepEqual(diff.added, ["Updated 120"]);
  assert.deepEqual(diff.removed, ["Line 120"]);
});
