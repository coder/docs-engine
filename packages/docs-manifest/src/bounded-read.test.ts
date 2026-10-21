import assert from "node:assert/strict";
import { test } from "node:test";
import { readTextWithLimit } from "./bounded-read.js";

function chunked(chunks: Uint8Array[], pulled: { count: number }, cancelled: { value: boolean }) {
  let next = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled.count += 1;
      if (next < chunks.length) controller.enqueue(chunks[next++]);
      else controller.close();
    },
    cancel() {
      cancelled.value = true;
    },
  });
}

test("a body within the limit is decoded in full, including a character split across chunks", async () => {
  const bytes = new TextEncoder().encode("héllo");
  const stream = chunked([bytes.slice(0, 2), bytes.slice(2)], { count: 0 }, { value: false });
  assert.equal(await readTextWithLimit(stream, bytes.length), "héllo");
});

test("a body past the limit stops the read, cancels the stream and yields null", async () => {
  const pulled = { count: 0 };
  const cancelled = { value: false };
  const chunks = Array.from({ length: 1000 }, () => new Uint8Array(1024));
  assert.equal(await readTextWithLimit(chunked(chunks, pulled, cancelled), 4096), null);
  assert.equal(cancelled.value, true);
  assert.equal(pulled.count < 20, true, `pulled ${pulled.count} chunks`);
});
