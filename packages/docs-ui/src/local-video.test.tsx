import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { stubMediaPlayback } from "../test/media.js";
import { LocalVideoPlayer } from "./local-video.js";

let container: HTMLElement;
let root: Root;
let media: ReturnType<typeof stubMediaPlayback>;
let systemReduced: boolean;
const systemListeners = new Set<EventListener>();
const originalMatchMedia = window.matchMedia;

function setSystemReducedMotion(reduce: boolean) {
  systemReduced = reduce;
  for (const listener of systemListeners) listener(new Event("change"));
}

beforeEach(() => {
  media = stubMediaPlayback();
  systemReduced = false;
  systemListeners.clear();
  window.matchMedia = ((query: string) => ({
    get matches() {
      return systemReduced && query === "(prefers-reduced-motion: reduce)";
    },
    media: query,
    addEventListener(_type: string, listener: EventListener) {
      systemListeners.add(listener);
    },
    removeEventListener(_type: string, listener: EventListener) {
      systemListeners.delete(listener);
    },
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
    onchange: null,
  })) as typeof window.matchMedia;
  document.documentElement.removeAttribute("data-motion");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  media.restore();
  window.matchMedia = originalMatchMedia;
  document.documentElement.removeAttribute("data-motion");
});

async function renderVideo(autoPlay: boolean | undefined) {
  await act(async () => {
    root.render(
      <LocalVideoPlayer autoPlay={autoPlay} loop muted playsInline>
        <source src="/demo.mp4" type="video/mp4" />
      </LocalVideoPlayer>,
    );
  });
  const video = container.querySelector("video");
  assert.ok(video, "the video renders");
  return video;
}

// MutationObserver callbacks run as microtasks, so the async act() flushes them.
async function setSiteMotion(value: "full" | "reduced" | null) {
  await act(async () => {
    if (value === null) document.documentElement.removeAttribute("data-motion");
    else document.documentElement.setAttribute("data-motion", value);
  });
}

async function setSystemMotion(reduce: boolean) {
  await act(async () => {
    setSystemReducedMotion(reduce);
  });
}

test("always renders controls and never puts autoplay in the markup", async () => {
  const video = await renderVideo(true);
  assert.ok(video.hasAttribute("controls"));
  assert.ok(!video.hasAttribute("autoplay"));
  assert.ok(video.hasAttribute("loop"));
});

test("renders controls when the source did not ask for autoplay", async () => {
  const video = await renderVideo(undefined);
  assert.ok(video.hasAttribute("controls"));
  assert.equal(media.plays, 0);
});

test("starts playback when autoplay was requested and motion is not reduced", async () => {
  await renderVideo(true);
  assert.equal(media.plays, 1);
});

test("does not autoplay when the system prefers reduced motion", async () => {
  setSystemReducedMotion(true);
  const video = await renderVideo(true);
  assert.equal(media.plays, 0);
  assert.ok(video.hasAttribute("controls"));
});

test("does not autoplay when the reader chose reduced motion on the site", async () => {
  document.documentElement.setAttribute("data-motion", "reduced");
  const video = await renderVideo(true);
  assert.equal(media.plays, 0);
  assert.ok(video.hasAttribute("controls"));
});

test("autoplays when the reader chose full motion despite the system setting", async () => {
  setSystemReducedMotion(true);
  document.documentElement.setAttribute("data-motion", "full");
  await renderVideo(true);
  assert.equal(media.plays, 1);
});

test("pauses when the reader picks reduced motion on the site after autoplay started", async () => {
  await renderVideo(true);
  await setSiteMotion("reduced");
  assert.equal(media.pauses, 1);
});

test("pauses when the system switches to reduced motion after autoplay started", async () => {
  await renderVideo(true);
  await setSystemMotion(true);
  assert.equal(media.pauses, 1);
});

test("does not pause when the site choice of full motion still overrides the system", async () => {
  document.documentElement.setAttribute("data-motion", "full");
  await renderVideo(true);
  await setSystemMotion(true);
  assert.equal(media.pauses, 0);
});

test("does not resume by itself when the reader switches back to full motion", async () => {
  await renderVideo(true);
  await setSiteMotion("reduced");
  await setSiteMotion("full");
  await setSiteMotion(null);
  assert.equal(media.plays, 1);
});

test("leaves a video the reader started alone when the source did not ask for autoplay", async () => {
  await renderVideo(undefined);
  await setSiteMotion("reduced");
  await setSystemMotion(true);
  assert.equal(media.pauses, 0);
});

test("stops listening for motion changes once unmounted", async () => {
  await renderVideo(true);
  await act(async () => {
    root.unmount();
  });
  root = createRoot(container);
  assert.equal(systemListeners.size, 0);
  await setSiteMotion("reduced");
  assert.equal(media.pauses, 0);
});
