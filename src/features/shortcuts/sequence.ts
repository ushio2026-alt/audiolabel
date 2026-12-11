/** Bounded keyboard sequence state. No timers or listeners survive its owner. */
export class ShortcutSequence {
  private prefix = "";
  private last = 0;
  reset() {
    this.prefix = "";
  }
  isPending(now: number) {
    if (now - this.last > 1500) this.reset();
    return !!this.prefix;
  }
  feed<T extends string>(
    chord: string,
    bindings: readonly { id: T; binding: string }[],
    now: number,
    allowRestart = true,
  ): { handled: boolean; action?: T } {
    if (now - this.last > 1500) this.reset();
    if (this.prefix && chord === "Escape") {
      this.reset();
      return { handled: true };
    }
    const candidate = this.prefix ? `${this.prefix} ${chord}` : chord;
    const match = (key: string) =>
      bindings.filter(
        (b) => b.binding === key || b.binding.startsWith(`${key} `),
      );
    let key = candidate,
      options = match(candidate);
    if (!options.length && this.prefix && allowRestart) {
      key = chord;
      options = match(chord);
    }
    this.reset();
    if (!options.length) return { handled: false };
    const complete = options.find((b) => b.binding === key);
    if (complete) return { handled: true, action: complete.id };
    this.prefix = key;
    this.last = now;
    return { handled: true };
  }
}
