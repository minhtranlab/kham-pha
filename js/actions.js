// js/actions.js – what a part does when it is tapped.
// Ticket #1: only "glow" exists. Every other type in a config (open, spin, blink,
// press, steer, swing, shake) falls back to glow until it is written (ticket #2).
// An action type is { update(t, objects, action), stop(objects, action) }, t in seconds.

export const AMBER = 0xffb400;

// Amber pulse for 1.6 s, then a steady soft glow while the part stays selected.
export function glowLevel(t) {
  return t < 1.6 ? 0.45 + 0.35 * Math.sin(t * 8) : 0.4;
}

const TYPES = {
  glow: {},
};

// objects: the three.js objects of the tapped unit. Returns { update(now) → glow level, stop() }.
export function startAction(action, objects) {
  const type = TYPES[action?.type] || TYPES.glow;
  const t0 = performance.now();
  return {
    update(now) {
      const t = (now - t0) / 1000;
      type.update?.(t, objects, action);
      return glowLevel(t);
    },
    stop() {
      type.stop?.(objects, action);
    },
  };
}
