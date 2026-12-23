import { useEffect } from 'react';

const SITE = 'Do You Even Know Me?';

/** The tab's title: the page, then the site. A flag such as "Your move · " goes in front. */
export function titleText(page: string | undefined, flag = ''): string {
  return `${flag}${page ? `${page} · ${SITE}` : SITE}`;
}

// The page sets its name, and a screen inside it may set a flag. They are set by different
// components, in whichever order their effects run, so both are kept here and the title is
// written from the two together.
let currentPage: string | undefined;
const flags: string[] = [];

function show(): void {
  document.title = titleText(currentPage, flags[flags.length - 1] ?? '');
}

/** Sets the browser tab's title for a page. */
export function useTitle(page?: string): void {
  useEffect(() => {
    currentPage = page;
    show();
  }, [page]);
}

/** While `flag` is a string, the tab's title starts with it. null takes it away again. */
export function useTitleFlag(flag: string | null): void {
  useEffect(() => {
    if (flag === null) return;
    flags.push(flag);
    show();
    return () => {
      const at = flags.lastIndexOf(flag);
      if (at >= 0) flags.splice(at, 1);
      show();
    };
  }, [flag]);
}
