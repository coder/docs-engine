import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { LocalVideoPlayer } from "./local-video.js";

let container: HTMLElement;
let root: Root;
let plays: number;
const originalPlay = HTMLMediaElement.prototype.play;
const originalMatchMedia = window.matchMedia;

function setSystemReducedMotion(reduce: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduce && query === "(prefers-reduced-motion: reduce)",
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
    onchange: null,
  })) as typeof window.matchMedia;
}

beforeEach(() => {
  plays = 0;
  HTMLMediaElement.prototype.play = () => {
    plays += 1;
    return Promise.resolve();
  };
  setSystemReducedMotion(false);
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
  HTMLMediaElement.prototype.play = originalPlay;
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

test("always renders controls and never puts autoplay in the markup", async () => {
  const video = await renderVideo(true);
  assert.ok(video.hasAttribute("controls"));
  assert.ok(!video.hasAttribute("autoplay"));
  assert.ok(video.hasAttribute("loop"));
});

test("renders controls when the source did not ask for autoplay", async () => {
  const video = await renderVideo(undefined);
  assert.ok(video.hasAttribute("controls"));
  assert.equal(plays, 0);
});

test("starts playback when autoplay was requested and motion is not reduced", async () => {
  await renderVideo(true);
  assert.equal(plays, 1);
});

test("does not autoplay when the system prefers reduced motion", async () => {
  setSystemReducedMotion(true);
  const video = await renderVideo(true);
  assert.equal(plays, 0);
  assert.ok(video.hasAttribute("controls"));
});

test("does not autoplay when the reader chose reduced motion on the site", async () => {
  document.documentElement.setAttribute("data-motion", "reduced");
  const video = await renderVideo(true);
  assert.equal(plays, 0);
  assert.ok(video.hasAttribute("controls"));
});

test("autoplays when the reader chose full motion despite the system setting", async () => {
  setSystemReducedMotion(true);
  document.documentElement.setAttribute("data-motion", "full");
  await renderVideo(true);
  assert.equal(plays, 1);
});
