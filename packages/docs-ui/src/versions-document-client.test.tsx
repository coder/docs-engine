import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  type VersionsDocumentState,
  fetchVersionsDocument,
  resetVersionsDocumentCache,
  useVersionsDocument,
} from "./versions-document-client.js";

const good = {
  schemaVersion: 1,
  generatedAt: "2026-09-15T12:00:00.000Z",
  mainline: "2.37",
  lines: [],
  development: null,
  tags: [],
  banner: {
    enabled: true,
    legacyBase: "https://coder.com/docs",
    betaBase: "https://coder.com/beta-docs",
    message: null,
  },
};

function fakeFetch(handler: () => Promise<Response> | Response): typeof fetch {
  return async () => handler();
}

test("fetchVersionsDocument returns the document for a well-formed 200", async () => {
  const doc = await fetchVersionsDocument("/beta-docs/versions.json", {
    fetchImpl: fakeFetch(() => new Response(JSON.stringify(good), { status: 200 })),
  });
  assert.deepEqual(doc?.banner, good.banner);
});

test("fetchVersionsDocument returns null on a non-200, a network error, a malformed body, or a timeout", async () => {
  assert.equal(
    await fetchVersionsDocument("/x", {
      fetchImpl: fakeFetch(() => new Response("nope", { status: 404 })),
    }),
    null,
  );
  assert.equal(
    await fetchVersionsDocument("/x", {
      fetchImpl: fakeFetch(() => {
        throw new TypeError("network");
      }),
    }),
    null,
  );
  assert.equal(
    await fetchVersionsDocument("/x", {
      fetchImpl: fakeFetch(() => new Response("{not json", { status: 200 })),
    }),
    null,
  );
  assert.equal(
    await fetchVersionsDocument("/x", {
      fetchImpl: fakeFetch(
        () => new Response(JSON.stringify({ schemaVersion: 2, lines: [] }), { status: 200 }),
      ),
    }),
    null,
  );
  assert.equal(
    await fetchVersionsDocument("/x", {
      fetchImpl: fakeFetch(
        () =>
          new Response(JSON.stringify({ ...good, banner: { enabled: "yes" } }), { status: 200 }),
      ),
    }),
    null,
  );
  const never: typeof fetch = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () =>
        reject(new DOMException("aborted", "AbortError")),
      );
    });
  assert.equal(await fetchVersionsDocument("/x", { fetchImpl: never, timeoutMs: 10 }), null);
});

let container: HTMLElement;
let root: Root;
beforeEach(() => {
  resetVersionsDocumentCache();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

function Probe({
  url,
  fetchImpl,
  onState,
}: {
  url: string;
  fetchImpl: typeof fetch;
  onState: (s: VersionsDocumentState) => void;
}) {
  const state = useVersionsDocument(url, { fetchImpl });
  onState(state);
  return <span data-status={state.status} />;
}

test("useVersionsDocument goes loading then ready, and shares one fetch per url", async () => {
  let calls = 0;
  const fetchImpl = fakeFetch(() => {
    calls += 1;
    return new Response(JSON.stringify(good), { status: 200 });
  });
  const states: string[] = [];
  await act(async () => {
    root.render(
      <>
        <Probe
          url="/beta-docs/versions.json"
          fetchImpl={fetchImpl}
          onState={(s) => states.push(s.status)}
        />
        <Probe url="/beta-docs/versions.json" fetchImpl={fetchImpl} onState={() => {}} />
      </>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(states[0], "loading");
  assert.equal(states.at(-1), "ready");
  assert.equal(calls, 1);
  assert.equal(container.querySelectorAll('[data-status="ready"]').length, 2);
});

test("useVersionsDocument reports error and stays hidden-safe on failure", async () => {
  const fetchImpl = fakeFetch(() => new Response("x", { status: 500 }));
  await act(async () => {
    root.render(<Probe url="/broken.json" fetchImpl={fetchImpl} onState={() => {}} />);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(container.querySelector("span")?.getAttribute("data-status"), "error");
});

test(
  "useVersionsDocument does not loop when a consumer passes a fresh fetchImpl identity every render",
  { timeout: 5000 },
  async () => {
    let calls = 0;
    let renders = 0;
    function InlineProbe({ url }: { url: string }) {
      renders += 1;
      const state = useVersionsDocument(url, {
        // A new function identity on every render, on purpose: a hook that
        // depended on it would re-render forever. It is held in a ref instead.
        fetchImpl: async () => {
          calls += 1;
          return new Response(JSON.stringify(good), { status: 200 });
        },
      });
      return <span data-status={state.status} />;
    }
    await act(async () => {
      root.render(<InlineProbe url="/beta-docs/versions.json" />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.ok(renders < 5, `expected fewer than 5 renders, got ${renders}`);
    assert.equal(calls, 1);
  },
);

test("useVersionsDocument caches a failure: two consumers of a failing url share one fetch call and both report error", async () => {
  let calls = 0;
  const fetchImpl = fakeFetch(() => {
    calls += 1;
    return new Response("nope", { status: 500 });
  });
  await act(async () => {
    root.render(
      <>
        <Probe url="/failing.json" fetchImpl={fetchImpl} onState={() => {}} />
        <Probe url="/failing.json" fetchImpl={fetchImpl} onState={() => {}} />
      </>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(calls, 1);
  assert.equal(container.querySelectorAll('[data-status="error"]').length, 2);
});

test("fetchVersionsDocument forwards an AbortSignal that the timeout aborts", async () => {
  let observedSignal: AbortSignal | undefined;
  const fetchImpl: typeof fetch = (_url, init) => {
    observedSignal = init?.signal ?? undefined;
    assert.ok(observedSignal instanceof AbortSignal);
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () =>
        reject(new DOMException("aborted", "AbortError")),
      );
    });
  };
  const result = await fetchVersionsDocument("/x", { fetchImpl, timeoutMs: 10 });
  assert.equal(result, null);
  assert.equal(observedSignal?.aborted, true);
});

const noop = () => {};

test("unmounting mid-flight does not throw or update state after unmount", async () => {
  const localContainer = document.createElement("div");
  document.body.appendChild(localContainer);
  const localRoot = createRoot(localContainer);
  let resolveFetch: (response: Response) => void = noop;
  const fetchImpl: typeof fetch = () =>
    new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
  const errors: unknown[] = [];
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    errors.push(args);
  };
  const states: string[] = [];
  try {
    await act(async () => {
      localRoot.render(
        <Probe url="/late.json" fetchImpl={fetchImpl} onState={(s) => states.push(s.status)} />,
      );
    });
    await act(async () => {
      localRoot.unmount();
    });
    const rendersBeforeUnmount = states.length;
    assert.doesNotThrow(() => resolveFetch(new Response(JSON.stringify(good), { status: 200 })));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // React 19 no longer warns on a post-unmount setState, so the cleanup's
    // `cancelled` guard is pinned by counting renders, not console output.
    assert.equal(states.length, rendersBeforeUnmount, "no render after unmount");
  } finally {
    console.error = originalConsoleError;
    localContainer.remove();
  }
  assert.deepEqual(errors, []);
});

const withFeedback = (feedback: unknown) => ({ ...good, feedback });

async function feedbackOf(feedback: unknown) {
  const doc = await fetchVersionsDocument("/x", {
    fetchImpl: fakeFetch(
      () => new Response(JSON.stringify(withFeedback(feedback)), { status: 200 }),
    ),
  });
  assert.notEqual(doc, null);
  return doc?.feedback;
}

test("fetchVersionsDocument carries a well-formed feedback item", async () => {
  const feedback = { enabled: true, muted: ["/v2.37/admin/users/"], message: null };
  assert.deepEqual(await feedbackOf(feedback), feedback);
  const paused = { enabled: false, muted: [], message: "Paused." };
  assert.deepEqual(await feedbackOf(paused), paused);
});

test("fetchVersionsDocument reads an absent or null feedback as null", async () => {
  const doc = await fetchVersionsDocument("/x", {
    fetchImpl: fakeFetch(() => new Response(JSON.stringify(good), { status: 200 })),
  });
  assert.equal(doc?.feedback, null);
  assert.equal(await feedbackOf(null), null);
});

test("fetchVersionsDocument reads a feedback item of the wrong shape as null without rejecting the document", async () => {
  for (const bad of [
    "on",
    42,
    [],
    {},
    { enabled: "yes", muted: [], message: null },
    { enabled: true, muted: "/a/", message: null },
    { enabled: true, muted: [1], message: null },
    { enabled: true, muted: [], message: 5 },
    { enabled: true, message: null },
  ]) {
    assert.equal(await feedbackOf(bad), null);
  }
});
