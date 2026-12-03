/** A short-lived note shown under a card right after a one-tap log (with Undo and friends). */
export class SavedNote<T> {
  current = $state<T | null>(null);
  #timer: ReturnType<typeof setTimeout> | null = null;

  show(value: T, ms = 12_000) {
    this.current = value;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => (this.current = null), ms);
  }

  clear() {
    if (this.#timer) clearTimeout(this.#timer);
    this.current = null;
  }
}
