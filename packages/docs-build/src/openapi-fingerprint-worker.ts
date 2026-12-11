import { parentPort, workerData } from "node:worker_threads";
import { type FingerprintInput, revisionFingerprints } from "./openapi-reference.js";

const input = workerData as FingerprintInput;

parentPort?.on(
  "message",
  async ({ id, text, only }: { id: number; text: string; only: string[] }) => {
    try {
      const prints = await revisionFingerprints(input, text, new Set(only));
      parentPort?.postMessage({ id, entries: [...prints] });
    } catch (error) {
      parentPort?.postMessage({
        id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  },
);
