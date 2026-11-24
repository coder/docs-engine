import { playgroundStub } from "./playground-stubs.js";

interface LoaderContext {
  resourcePath: string;
  async(): (error: Error | null, result?: string) => void;
}

/** A webpack and Turbopack loader that replaces a fumadocs-openapi playground module with its inert stub. */
export default function playgroundStubLoader(this: LoaderContext, source: string): void {
  const callback = this.async();
  playgroundStub(this.resourcePath, source).then(
    (stub) => callback(null, stub),
    (error: Error) => callback(error),
  );
}
