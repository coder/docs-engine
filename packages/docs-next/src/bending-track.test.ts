import assert from "node:assert/strict";
import test from "node:test";
import { bendingTrack } from "./bending-track.js";

const lineX = (depth: number) => 12 * depth - 2;

/** The path's commands, each as its letter and numbers. */
function commands(path: string): { op: string; args: number[] }[] {
  return [...path.matchAll(/([MLC])\s*([-\d.\s]+)/g)].map(([, op = "", args = ""]) => ({
    op,
    args: args.trim().split(/\s+/).map(Number),
  }));
}

test("entries at the same depth are joined by a straight vertical run", () => {
  const track = bendingTrack(
    [
      { top: 8, height: 20, depth: 1 },
      { top: 46, height: 20, depth: 1 },
    ],
    lineX,
  );
  const ops = commands(track.path);
  assert.deepEqual(
    ops.map((c) => c.op),
    ["M", "L", "C", "L"],
  );
  const join = ops[2]?.args ?? [];
  const xs = join.filter((_, i) => i % 2 === 0);
  assert.deepEqual(xs, [10.5, 10.5, 10.5], "no bend: every point of the join is on one line");
});

test("a deeper entry steps in on a curve and a shallower one steps back out", () => {
  const track = bendingTrack(
    [
      { top: 8, height: 20, depth: 1 },
      { top: 46, height: 20, depth: 2 },
      { top: 84, height: 20, depth: 1 },
    ],
    lineX,
  );
  const ops = commands(track.path);
  assert.deepEqual(
    ops.map((c) => c.op),
    ["M", "L", "C", "L", "C", "L"],
  );
  // In: from the upper entry's bottom at depth 1 to the lower entry's top at depth 2.
  assert.deepEqual(ops[2]?.args, [10.5, 42, 22.5, 32, 22.5, 46]);
  assert.deepEqual(ops[3]?.args, [22.5, 66]);
  // Out again.
  assert.deepEqual(ops[4]?.args, [22.5, 80, 10.5, 70, 10.5, 84]);
  assert.deepEqual(
    track.spans.map((s) => s.x),
    [10.5, 22.5, 10.5],
  );
  assert.equal(track.width, 30.5);
  assert.equal(track.height, 104);
});

test("each section starts its own run instead of joining the one above", () => {
  const track = bendingTrack(
    [
      { top: 8, height: 20, depth: 1, section: 0 },
      { top: 46, height: 20, depth: 2, section: 0 },
      { top: 200, height: 20, depth: 1, section: 1 },
    ],
    lineX,
  );
  assert.deepEqual(
    commands(track.path).map((c) => c.op),
    ["M", "L", "C", "L", "M", "L"],
  );
});

test("an empty list has no track", () => {
  assert.deepEqual(bendingTrack([], lineX), { width: 0, height: 0, path: "", spans: [] });
});
