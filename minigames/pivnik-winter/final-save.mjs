// A local convenience bookmark. No score, balance, ticket or caller-supplied
// combat state is accepted from storage. Each difficulty has its own unlock.
export function finalBookmarks(storage = () => globalThis.localStorage) {
  const memory = new Map();
  const key = (mode) => 'pivnik-winter-tree-v1-' + mode;
  function read(mode) {
    const known = memory.get(mode) ?? -1;
    try {
      const saved = storage().getItem(key(mode));
      if (['0', '1', '2', '3', '4'].includes(saved)) return Math.max(known, Number(saved));
    } catch {}
    return known;
  }
  function record(s) {
    if (s.chapter !== 3 || s.road) return false;
    const unlocked = read(s.mode);
    // A retry can reveal a later practice phase, but can never create the initial bookmark.
    if (!s.stats.roadTicks && unlocked < 0) return false;
    const phase = Math.max(unlocked, s.phase);
    memory.set(s.mode, phase);
    try {
      storage().setItem(key(s.mode), String(phase));
      return true;
    } catch {
      return false;
    }
  }
  return { read, record };
}
