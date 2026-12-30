/** Fixed-window counter keyed by client. Windows are pruned so memory stays bounded. */
export class WindowLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();
  constructor(private readonly windowMs: number) {}

  /** Records one hit; returns false when the caller is over `max`. */
  take(key: string, max: number): boolean {
    const now = Date.now();
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
    const cur = this.hits.get(key);
    if (!cur || cur.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }
    cur.count++;
    return cur.count <= max;
  }
  isOver(key: string, max: number): boolean {
    const cur = this.hits.get(key);
    return !!cur && cur.resetAt > Date.now() && cur.count >= max;
  }
  clear(key: string) { this.hits.delete(key); }
}

export class Counters {
  rateLimited = 0; invalidRequests = 0; rejectedConnections = 0; failedAdminLogins = 0; failedSignIns = 0;
  connectionErrors = 0; replaysRejected = 0; failedJoins = 0; relayedEnvelopes = 0;
  roomsCreated = 0; roomsClosed = 0;
}
