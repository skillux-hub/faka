import assert from "node:assert/strict";
import test from "node:test";
import { fenToYuan, yuanToFen } from "./index.js";

test("yuan and fen convert without float drift", () => {
  assert.equal(yuanToFen("158.00"), 15800);
  assert.equal(yuanToFen("158"), 15800);
  assert.equal(yuanToFen("0.01"), 1);
  assert.equal(yuanToFen("10.2"), 1020);
  assert.equal(fenToYuan(15800), "158.00");
  assert.equal(fenToYuan(1020), "10.20");
  assert.throws(() => yuanToFen("10.201"));
  assert.throws(() => yuanToFen("1e2"));
});
