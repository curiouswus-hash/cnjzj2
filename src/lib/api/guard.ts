type GuardOptions = { limit: number; windowMs: number; maxBytes: number };

// Per warm instance only. Keep no body data or long-lived cleanup timers.
const windows = new Map<string, { times: number[]; expires: number }>();
const maxKeys = 4096;
let nextCleanup = 0;

export function resetRateLimitForTest() {
  windows.clear();
  nextCleanup = 0;
}

export function guardRequest(request: Request, name: string, { limit, windowMs, maxBytes }: GuardOptions): Response | null {
  const { headers } = request;
  const ip = headers.get('x-nf-client-connection-ip')?.trim()
    || headers.get('x-forwarded-for')?.split(',', 1)[0]?.trim()
    || headers.get('x-real-ip')?.trim();
  if (!ip) return null;
  if (Number(headers.get('content-length')) > maxBytes) {
    return Response.json({ error: '请求内容过大。' }, { status: 413 });
  }

  const now = Date.now();
  if (now >= nextCleanup) {
    for (const [key, entry] of windows) {
      if (entry.expires <= now) windows.delete(key);
    }
    nextCleanup = now + 60_000;
  }

  const key = `${name}:${ip}`;
  const times = windows.get(key)?.times.filter((time) => time > now - windowMs) ?? [];
  if (times.length >= limit) {
    const retryAfter = Math.ceil((times[0]! + windowMs - now) / 1000);
    return Response.json({ error: '请求过于频繁，请稍后再试。' }, {
      status: 429, headers: { 'Retry-After': String(retryAfter) },
    });
  }
  times.push(now);
  // Refresh insertion order so the least recently active key is evicted first.
  windows.delete(key);
  if (windows.size >= maxKeys) windows.delete(windows.keys().next().value!);
  windows.set(key, { times, expires: now + windowMs });
  return null;
}
