import { useEffect } from 'react';

const SITE = 'Do You Even Know Me?';

/** Sets the browser tab's title for a page. */
export function useTitle(page?: string): void {
  useEffect(() => {
    document.title = page ? `${page} · ${SITE}` : SITE;
  }, [page]);
}
