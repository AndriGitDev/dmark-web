export type RateLimitOptions = {
  limit: number;
  windowMs: number;
  /** Upper bound on retained keys so spoofed client addresses cannot grow memory without limit. */
  maxKeys?: number;
};

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
};

type Window = { count: number; resetAt: number };

export class FixedWindowRateLimiter {
  readonly limit: number;
  readonly windowMs: number;
  readonly maxKeys: number;
  private readonly windows = new Map<string, Window>();

  constructor({ limit, windowMs, maxKeys = 10_000 }: RateLimitOptions) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError("limit must be a positive integer");
    if (!Number.isFinite(windowMs) || windowMs < 1) throw new RangeError("windowMs must be positive");
    if (!Number.isInteger(maxKeys) || maxKeys < 1) throw new RangeError("maxKeys must be a positive integer");
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  consume(key: string, now = Date.now()): RateLimitResult {
    let window = this.windows.get(key);
    if (window && window.resetAt <= now) {
      this.windows.delete(key);
      window = undefined;
    }
    if (!window) {
      this.makeRoom(now);
      window = { count: 0, resetAt: now + this.windowMs };
      this.windows.set(key, window);
    } else {
      // Refresh insertion order so pruning removes the least recently used window first.
      this.windows.delete(key);
      this.windows.set(key, window);
    }

    const retryAfterSeconds = Math.max(1, Math.ceil((window.resetAt - now) / 1000));
    if (window.count >= this.limit) {
      return { allowed: false, limit: this.limit, remaining: 0, retryAfterSeconds };
    }
    window.count += 1;
    return {
      allowed: true,
      limit: this.limit,
      remaining: this.limit - window.count,
      retryAfterSeconds: 0,
    };
  }

  private makeRoom(now: number) {
    if (this.windows.size < this.maxKeys) return;
    this.windows.forEach((window, key) => {
      if (window.resetAt <= now) this.windows.delete(key);
    });
    while (this.windows.size >= this.maxKeys) {
      const oldest = this.windows.keys().next().value;
      if (oldest === undefined) break;
      this.windows.delete(oldest);
    }
  }
}

type LimiterRegistry = Map<string, FixedWindowRateLimiter>;
const registryKey = Symbol.for("dmark.rate-limit.registry");
const globalRegistry = globalThis as typeof globalThis & { [registryKey]?: LimiterRegistry };

/**
 * Returns one limiter per name for the lifetime of the Node process. Next may compile
 * each route handler into its own bundle, so the registry lives on globalThis.
 */
export function getRateLimiter(name: string, options: RateLimitOptions): FixedWindowRateLimiter {
  const registry = (globalRegistry[registryKey] ??= new Map());
  const existing = registry.get(name);
  if (existing) return existing;
  const limiter = new FixedWindowRateLimiter(options);
  registry.set(name, limiter);
  return limiter;
}

/** Reads a positive integer from the server environment, falling back on malformed values. */
export function positiveIntFromEnv(name: string, fallback: number): number {
  const value = process.env[name]?.trim();
  if (!value || !/^[1-9][0-9]{0,5}$/.test(value)) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}

const addressPattern = /^[0-9a-fA-F:.]{2,45}$/;

/**
 * Best-effort client address for throttling. Cloudflare supplies CF-Connecting-IP.
 * For direct requests the right-most X-Forwarded-For entry is the one appended by the
 * edge proxy, while earlier entries may be caller-supplied.
 */
export function clientAddress(request: Request): string {
  const cf = request.headers.get("cf-connecting-ip")?.trim();
  if (cf && addressPattern.test(cf)) return cf.toLowerCase();
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const parts = forwarded.split(",").map((part) => part.trim()).filter(Boolean);
    const last = parts.at(-1);
    if (last && addressPattern.test(last)) return last.toLowerCase();
  }
  return "unknown";
}
