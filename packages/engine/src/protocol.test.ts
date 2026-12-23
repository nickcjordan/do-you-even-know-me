import { describe, expect, it } from 'vitest';
import { normalizePassword } from './protocol.js';

describe('normalizePassword', () => {
  it('ignores capitals, since phones capitalize the first letter on their own', () => {
    expect(normalizePassword('Goose Chase')).toBe('goose chase');
  });

  it('ignores spaces at the ends and extra spaces in the middle', () => {
    expect(normalizePassword('  goose   chase \n')).toBe('goose chase');
  });

  it('reads a curly apostrophe as a straight one', () => {
    expect(normalizePassword('don\u2019t know me')).toBe("don't know me");
  });

  it('keeps everything else as typed', () => {
    expect(normalizePassword('goose-chase 42!')).toBe('goose-chase 42!');
    expect(normalizePassword('')).toBe('');
  });
});
