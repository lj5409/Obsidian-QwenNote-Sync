import { createRequire } from "node:module";

// Simulates the Electron renderer, where Obsidian desktop exposes Node's
// require on window. Mobile-simulation tests delete window.require.
const nodeRequire = createRequire(import.meta.url);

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
      require: nodeRequire,
    },
    configurable: true,
    writable: true,
  });
}
