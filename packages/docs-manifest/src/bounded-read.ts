function assertByteLimit(maxBytes: number): void {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError(`maxBytes must be a non-negative safe integer, not ${maxBytes}`);
  }
}

/**
 * Decode a byte stream as UTF-8 text, or return null once it has produced
 * more than `maxBytes` (the stream is cancelled at that point, so an oversized
 * body is never pulled in full).
 */
export async function readTextWithLimit(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<string | null> {
  assertByteLimit(maxBytes);
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        void reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return text + decoder.decode();
}

/**
 * `readTextWithLimit` for a store object: a reported `size` over the limit
 * returns null without reading, and a missing or wrong one (`@vercel/blob`
 * reports 0 or NaN) still stops at the limit while streaming.
 */
export async function readBlobTextWithLimit(
  { stream, size }: { stream: ReadableStream<Uint8Array>; size?: number },
  maxBytes: number,
): Promise<string | null> {
  assertByteLimit(maxBytes);
  if (size !== undefined && size > maxBytes) {
    void stream.cancel().catch(() => {});
    return null;
  }
  return readTextWithLimit(stream, maxBytes);
}
