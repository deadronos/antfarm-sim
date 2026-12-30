/**
 * Deterministic 32-bit Mulberry32 PRNG for reproducible colony simulations.
 */
export type RngFn = () => number;

export interface StatefulRngFn extends RngFn {
  getState(): number;
  setState(nextState: number): void;
}

export function createMulberry32(seed: number): StatefulRngFn {
  let state = seed >>> 0;
  const fn = (() => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as StatefulRngFn;
  fn.getState = () => state >>> 0;
  fn.setState = (nextState: number) => {
    state = nextState >>> 0;
  };
  return fn;
}

export function createDefaultSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}
