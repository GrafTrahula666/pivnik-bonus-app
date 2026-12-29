// The facade is cosmetic. Every run still uses the original street event,
// camera timing and replay inputs, even when the fire has already happened.
const key = 'winter-shrimp-burned-v1';

export function shrimpHistory(storage = () => globalThis.localStorage) {
  let burned = false;
  return {
    read() {
      if (!burned) {
        try {
          burned = storage().getItem(key) === '1';
        } catch {
          // A webview without storage still remembers the fire for this session.
        }
      }
      return burned;
    },
    remember() {
      if (burned) return;
      burned = true;
      try {
        storage().setItem(key, '1');
      } catch {
        // Keep the in-memory state when persistent storage is unavailable.
      }
    },
  };
}

export function scorchAlpha(previouslyBurned, tick) {
  return previouslyBurned ? 1 : Math.max(0, Math.min(1, (tick - 14) / 27));
}
export function blazeAlpha(previouslyBurned, tick) {
  if (previouslyBurned || !tick) return 0;
  return Math.max(0, Math.min(1, (94 - tick) / 32));
}
