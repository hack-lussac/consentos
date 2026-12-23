/**
 * A tiny in-memory cache that forgets after a short time. It keeps the busiest, most repeated reads (such as the settings every website
 * visitor asks for) from hitting the database each time. If several callers ask for the same missing value at once, only one loads it.
 * Nothing sensitive is kept for long: values live for seconds, and the cache is emptied when the server restarts.
 */
export class TtlCache<T> {
  private readonly items = new Map<string, { at: number; value: T }>();
  private readonly loading = new Map<string, Promise<T>>();
  constructor(private readonly ttlMs: number, private readonly max = 1000, private readonly now: () => number = Date.now) {}

  /** The cached value, or the result of `load` (which is then kept). A load that throws or returns `skip` is not kept. */
  async get(key: string, load: () => Promise<T>, skip: (v: T) => boolean = () => false): Promise<T> {
    const hit = this.items.get(key);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.value;
    const running = this.loading.get(key);
    if (running) return running;
    const p = (async () => {
      try {
        const value = await load();
        if (!skip(value)) {
          if (this.items.size >= this.max) this.items.delete(this.items.keys().next().value as string);
          this.items.set(key, { at: this.now(), value });
        }
        return value;
      } finally { this.loading.delete(key); }
    })();
    this.loading.set(key, p);
    return p;
  }
  clear() { this.items.clear(); }
  get size() { return this.items.size; }
}
