// ESM loader hook: replace `next/navigation`'s router hooks with no-op stubs.
//
// `shell.test.tsx` renders the real `DocsShell`, which (via fumadocs' Next
// `RootProvider`) wraps children in `fumadocs-core`'s `FrameworkProvider` fed
// by `next/navigation`'s `usePathname`/`useRouter`/`useParams`. Outside an
// actual Next request (as in this `node:test` run under `renderToStaticMarkup`),
// those hooks read a request-scoped store that doesn't exist and suspend
// indefinitely instead of throwing, which `node:test` reports as "A component
// suspended while responding to synchronous input." Everything else exported
// by `next/navigation` (`notFound`, etc., used by `page.tsx`/`versioned.tsx`)
// passes through untouched via `export *`, re-exported from the real module
// under a `?realmod`-suffixed specifier so this hook's own `load` doesn't
// re-intercept it. `usePathname` reads jsdom's location, so a test sets the
// current page with history.replaceState.
const TARGET = /\/next\/navigation\.js$/;
const REAL_SUFFIX = "?realmod";

export async function resolve(specifier, context, nextResolve) {
  if (specifier.endsWith(REAL_SUFFIX)) {
    const bare = specifier.slice(0, -REAL_SUFFIX.length);
    const result = await nextResolve(bare, context);
    return { ...result, url: result.url + REAL_SUFFIX, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.endsWith(REAL_SUFFIX)) {
    return nextLoad(url.slice(0, -REAL_SUFFIX.length), context);
  }
  if (TARGET.test(url)) {
    const real = JSON.stringify(url + REAL_SUFFIX);
    const source = `
      export * from ${real};
      export function usePathname() { return globalThis.window?.location.pathname ?? "/"; }
      export function useRouter() {
        return {
          push() {},
          replace() {},
          back() {},
          forward() {},
          refresh() {},
          prefetch() {},
        };
      }
      export function useParams() { return {}; }
    `;
    return { format: "module", source, shortCircuit: true };
  }
  return nextLoad(url, context);
}
