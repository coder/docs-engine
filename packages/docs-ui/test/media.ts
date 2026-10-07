// Counts play() and pause() on every <video>, since jsdom implements neither; call restore() after each test.
export function stubMediaPlayback() {
  const { play, pause } = HTMLMediaElement.prototype;
  const stub = {
    plays: 0,
    pauses: 0,
    restore() {
      HTMLMediaElement.prototype.play = play;
      HTMLMediaElement.prototype.pause = pause;
    },
  };
  HTMLMediaElement.prototype.play = () => {
    stub.plays += 1;
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = () => {
    stub.pauses += 1;
  };
  return stub;
}
