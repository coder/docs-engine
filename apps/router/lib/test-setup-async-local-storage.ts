import { AsyncLocalStorage } from "node:async_hooks";

// Next's real server bootstrap exposes AsyncLocalStorage as a global before
// any of its request-handling modules are evaluated
// (`next/dist/server/node-environment-baseline.js` does exactly this).
// `next/dist/server/app-render/async-local-storage.js` reads that global
// exactly once, the moment it is first required, and falls back permanently
// to a `FakeAsyncLocalStorage` whose `run`/`enterWith`/`exit`/`disable`
// methods all throw "AsyncLocalStorage accessed in runtime where it is not
// available" if the global was not yet set at that moment.
// Importing `next/server` directly under node:test — never going through
// Next's real bootstrap — leaves the global unset, and some codepaths that
// go through Next's request-scoped storage (console.error while `next/server`
// is in play, in particular) fall onto that permanent fake and throw. This
// module must be the first thing a test file importing anything from `next`
// imports, so the global is set before Next's internals are ever evaluated.
if (typeof globalThis.AsyncLocalStorage !== "function") {
  globalThis.AsyncLocalStorage = AsyncLocalStorage;
}
