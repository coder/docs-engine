import { Worker } from "node:worker_threads";
import { type FingerprintInput, revisionFingerprints } from "./openapi-reference.js";

export interface FingerprintPool {
  fingerprints(text: string, only: ReadonlySet<string>): Promise<ReadonlyMap<string, string>>;
  close(): Promise<void>;
}

type Reply = { id: number; entries: [string, string][] } | { id: number; error: string };

// Tests run the TypeScript source, where the worker is a .ts file too.
const WORKER = new URL(
  import.meta.url.endsWith(".ts")
    ? "./openapi-fingerprint-worker.ts"
    : "./openapi-fingerprint-worker.js",
  import.meta.url,
);

/**
 * Fingerprints old revisions of the Swagger document on `size` worker threads,
 * since converting one is CPU-bound and a walk converts hundreds. With a size
 * of 0 or 1 it fingerprints on the calling thread.
 */
export function createFingerprintPool(input: FingerprintInput, size: number): FingerprintPool {
  if (size <= 1) {
    return {
      fingerprints: (text, only) => revisionFingerprints(input, text, only),
      close: async () => undefined,
    };
  }
  const workers = Array.from({ length: size }, () => new Worker(WORKER, { workerData: input }));
  const waiting = new Map<
    number,
    { resolve: (prints: Map<string, string>) => void; reject: (error: Error) => void }
  >();
  let broken: Error | undefined;
  const failAll = (error: Error) => {
    broken ??= error;
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
  };
  for (const worker of workers) {
    worker.on("message", (reply: Reply) => {
      const job = waiting.get(reply.id);
      waiting.delete(reply.id);
      if ("error" in reply) job?.reject(new Error(reply.error));
      else job?.resolve(new Map(reply.entries));
    });
    worker.on("error", failAll);
    worker.on("exit", (code) =>
      failAll(new Error(`a fingerprint worker exited with code ${code}`)),
    );
  }
  let next = 0;
  return {
    fingerprints: (text, only) =>
      new Promise((resolve, reject) => {
        if (broken) return reject(broken);
        const id = next++;
        waiting.set(id, { resolve, reject });
        workers[id % workers.length]?.postMessage({ id, text, only: [...only] });
      }),
    close: async () => {
      failAll(new Error("the fingerprint pool closed"));
      await Promise.all(workers.map((worker) => worker.terminate()));
    },
  };
}
