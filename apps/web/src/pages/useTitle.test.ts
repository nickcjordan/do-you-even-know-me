import { describe, expect, it } from 'vitest';
import { YOUR_MOVE_TITLE } from '../game/moveCue';
import { titleText } from './useTitle';

describe('titleText', () => {
  it('is the site alone on the home page', () => {
    expect(titleText(undefined)).toBe('Do You Even Know Me?');
  });

  it('puts the page before the site', () => {
    expect(titleText('Game WXYZ')).toBe('Game WXYZ · Do You Even Know Me?');
  });

  it('starts with "Your move" while it is your move', () => {
    expect(titleText('Game WXYZ', YOUR_MOVE_TITLE)).toBe('Your move · Game WXYZ · Do You Even Know Me?');
    expect(titleText('Game WXYZ', YOUR_MOVE_TITLE).startsWith('Your move · ')).toBe(true);
  });
});
