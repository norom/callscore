import test from "node:test";
import assert from "node:assert/strict";

import { randomId, LINK_ID_LENGTH, KEY_LENGTH } from "./ids.js";

test("ids use the URL-safe alphabet, one character per byte", () => {
  assert.equal(randomId(3, (b) => b.set([0, 62, 255])), "A-_");
  assert.equal(randomId(LINK_ID_LENGTH).length, 20);
  assert.match(randomId(KEY_LENGTH), /^[A-Za-z0-9_-]{32}$/);
});
