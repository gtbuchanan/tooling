/**
 * Runs `task` over `items` with at most `limit` running at once, resolving
 * their results in the order of `items`.
 * @remarks
 * Each worker takes the next item as it finishes one, so a slow item holds up
 * one slot rather than a whole batch.
 */
export const mapConcurrent = async <Item, Result>(
  items: readonly Item[],
  limit: number,
  task: (item: Item) => Promise<Result>,
): Promise<readonly Result[]> => {
  const results: Result[] = [];
  // One iterator for every worker, so each item runs once
  const queue = items.entries();
  const drain = async (): Promise<void> => {
    const step = queue.next();
    if (step.done === true) {
      return;
    }
    const [index, item] = step.value;
    results[index] = await task(item);
    await drain();
  };
  const workers = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: workers }, drain));
  return results;
};
