import type { NavHistoryLike } from "@/lib/nav-history";

interface Entry {
  state: unknown;
  url: string;
}

/** entries / idx を持ち、back / forward は flush まで遅らせる (ブラウザと同じく非同期) */
export class FakeHistory implements NavHistoryLike {
  entries: Entry[];
  idx: number;
  private queue: number[] = [];
  listeners: (() => void)[] = [];

  constructor(urls: string[]) {
    this.entries = urls.map((url) => ({ state: { __NA: true }, url }));
    this.idx = urls.length - 1;
  }
  get state() {
    return this.entries[this.idx].state;
  }
  get url() {
    return this.entries[this.idx].url;
  }
  pushState(data: unknown, _unused: string, url?: string) {
    this.entries.splice(this.idx + 1);
    this.entries.push({ state: structuredClone(data), url: url ?? this.url });
    this.idx += 1;
  }
  replaceState(data: unknown, _unused: string, url?: string) {
    this.entries[this.idx] = { state: structuredClone(data), url: url ?? this.url };
  }
  back() {
    this.queue.push(-1);
  }
  forward() {
    this.queue.push(1);
  }
  flush() {
    while (this.queue.length > 0) {
      const next = this.idx + this.queue.shift()!;
      if (next < 0 || next >= this.entries.length) continue;
      this.idx = next;
      for (const l of [...this.listeners]) l();
    }
  }
}
