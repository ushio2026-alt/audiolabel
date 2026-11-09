/** Bounded read-ahead, consumed in source order. Writes must not use this helper.
 * Errors are captured immediately, including replies arriving after cancellation.
 */
export async function* readWindow<T, R>(items: readonly T[], read: (item: T) => Promise<R>, active: () => boolean, width: number | (() => number) = 4) {
  type Reply = { ok: true; value: R } | { ok: false; error: unknown };
  const pending = new Map<number, Promise<Reply>>();
  let scheduled = 0;
  const fill = () => {
    const limit = typeof width === "function" ? width() : width;
    if (!Number.isInteger(limit) || limit < 1) throw new Error("读取并发数必须为正整数");
    while (active() && scheduled < items.length && pending.size < limit) {
      const index = scheduled++;
      pending.set(index, (async (): Promise<Reply> => {
        try { return { ok: true, value: await read(items[index]) }; }
        catch (error) { return { ok: false, error }; }
      })());
    }
  };
  fill();
  for (let index = 0; index < items.length && active(); index++) {
    const reply = await pending.get(index)!;
    if (!active()) return;
    pending.delete(index);
    if (!reply.ok) throw reply.error;
    // Refill before the UI consumes the reply, so rendering does not leave the
    // native I/O lane idle. Only read-only work may use this bounded window.
    fill();
    yield { item: items[index], value: reply.value };
    fill();
  }
}
