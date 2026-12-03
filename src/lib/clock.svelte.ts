/** One shared ticking clock, so every card and timer on screen updates together. */
class Clock {
  now = $state(new Date());

  constructor() {
    if (typeof window !== "undefined") {
      setInterval(() => (this.now = new Date()), 1000);
    }
  }
}

export const clock = new Clock();
