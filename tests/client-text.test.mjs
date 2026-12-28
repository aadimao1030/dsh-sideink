import test from "node:test";
import assert from "node:assert/strict";
import { formatCommentsForComposer } from "../src/client/markdown.ts";
import { en, translator, zh } from "../src/client/locales.ts";

const comments = [
  {
    id: "c1",
    from: 4,
    to: 10,
    startLine: 3,
    endLine: 4,
    quote: "old phrase",
    text: "Make this clearer.",
    createdAt: 1,
  },
];

test("Chinese and English interface dictionaries expose the same keys", () => {
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  assert.equal(translator(zh)("toolbar.comments"), "批注");
  assert.equal(translator(en)("toolbar.comments"), "Comments");
});

test("comment handoff prompt is localized and preserves file, range, quote and comment", () => {
  const chinese = formatCommentsForComposer("/tmp/report.md", comments, translator(zh));
  assert.match(chinese, /请处理我在 SideInk 中添加的以下批注/);
  assert.match(chinese, /文件：\/tmp\/report\.md/);
  assert.match(chinese, /\[L3-L4\]/);
  assert.match(chinese, /原文：old phrase \| 批注：Make this clearer\./);

  const english = formatCommentsForComposer("/tmp/report.md", comments, translator(en));
  assert.match(english, /^Please address these comments I added in SideInk\./);
  assert.match(english, /File: \/tmp\/report\.md/);
  assert.match(english, /Before editing, re-read the latest content from disk/);
  assert.match(english, /\[L3-L4\] Quoted: old phrase \| Comment: Make this clearer\./);
  assert.equal(/[\u4e00-\u9fff]/.test(english), false, "English handoff has no hard-coded Chinese");
});
