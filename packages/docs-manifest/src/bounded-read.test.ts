import assert from "node:assert/strict";
import { test } from "node:test";
import { readBlobTextWithLimit, readTextWithLimit } from "./bounded-read.js";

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

test("the stream is unlocked after an overflow, and a rejecting cancel is swallowed", async () => {
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new Uint8Array(1024));
    },
    cancel() {
      return Promise.reject(new Error("cancel failed"));
    },
  });
  assert.equal(await readTextWithLimit(stream, 100), null);
  assert.equal(stream.locked, false);
});

test("an overflow returns without waiting for a cancel that never settles", async () => {
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new Uint8Array(1024));
    },
    cancel() {
      return new Promise<void>(() => {});
    },
  });
  const timeout = new Promise<string>((resolve) => setTimeout(() => resolve("timed out"), 500));
  assert.equal(await Promise.race([readTextWithLimit(stream, 100), timeout]), null);
});

test("a limit that is not a non-negative safe integer is refused", async () => {
  for (const limit of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY]) {
    const stream = new Blob(["x".repeat(50 * 1024)]).stream();
    await assert.rejects(() => readTextWithLimit(stream, limit), RangeError, String(limit));
    await assert.rejects(
      () => readBlobTextWithLimit({ stream, size: 1 }, limit),
      RangeError,
      String(limit),
    );
  }
});

test("a blob whose reported size is over the limit is cancelled without being pulled", async () => {
  const pulled = { count: 0 };
  const cancelled = { value: false };
  const stream = chunked([new Uint8Array(10)], pulled, cancelled);
  assert.equal(await readBlobTextWithLimit({ stream, size: 4097 }, 4096), null);
  assert.equal(cancelled.value, true);
  assert.equal(pulled.count <= 1, true, `pulled ${pulled.count} chunks`);
});

test("a blob reported at exactly the limit is read", async () => {
  const stream = new Blob(["x".repeat(4096)]).stream();
  assert.equal(await readBlobTextWithLimit({ stream, size: 4096 }, 4096), "x".repeat(4096));
});

test("a blob whose reported size is 0, NaN or missing is still cut off at the limit", async () => {
  for (const size of [0, Number.NaN, undefined]) {
    const pulled = { count: 0 };
    const chunks = Array.from({ length: 1000 }, () => new Uint8Array(1024));
    const stream = chunked(chunks, pulled, { value: false });
    assert.equal(await readBlobTextWithLimit({ stream, size }, 4096), null, String(size));
    assert.equal(pulled.count < 20, true, `pulled ${pulled.count} chunks`);
  }
});
