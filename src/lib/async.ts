export async function mapLimit<T, R>(
  items: readonly T[], limit: number, map: (item: T, index: number) => Promise<R>, signal?: AbortSignal,
): Promise<R[]> {
  const queue = items.entries();
  const results: R[] = [];
  async function worker() {
    for (const [index, item] of queue) {
      signal?.throwIfAborted();
      results[index] = await map(item, index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  signal?.throwIfAborted();
  return results;
}
