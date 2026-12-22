import { randomInt } from 'node:crypto';

const RANGE = 2 ** 32;

/** Uniform in [0, 1), drawn from the operating system's secure source. Shuffles and the heart token flip use it. */
export function secureRandom(): number {
  return randomInt(RANGE) / RANGE;
}
