if (typeof globalThis.window === "undefined") {
  Object.defineProperty(globalThis, "window", {
    value: {
      setTimeout: (handler: TimerHandler, timeout?: number): number => {
        if (typeof handler !== "function") {
          throw new TypeError("String timers are not supported in test setup");
        }
        return setTimeout(handler, timeout);
      },
      clearTimeout: (id?: number): void => {
        if (id !== undefined) {
          clearTimeout(id);
        }
      },
    },
    configurable: true,
    writable: true,
  });
}
