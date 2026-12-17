// 最小 HTML5 音频替身，保留已卸载实例的事件以复现延迟回调。
export const Howler = {};

export class Howl {
  loaded = false;
  plays = 0;
  position = 0;
  active = false;

  constructor(options) { this.options = options; }
  load() {
    this.loaded = true;
    this.options.onload();
  }
  play() { this.plays++; this.active = true; }
  pause() { this.active = false; }
  playing() { return this.active; }
  seek(time) {
    if (time !== undefined) this.position = time;
    return this.position;
  }
  state() { return this.loaded ? "loaded" : "loading"; }
  duration() { return 180; }
  unload() { this.active = false; }
  volume(value) { this.options.volume = value; }
  rate(value) { this.options.rate = value; }
}
