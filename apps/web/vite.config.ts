import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

/**
 * Fills in the site's own address in index.html, for the link-preview picture: a messaging
 * app wants the picture's whole address, and only the deploy knows what site this is
 * (infra/deploy-web.sh sets VITE_SITE_URL). With none set, as in local dev, the address
 * starts at "/", which a browser reads fine.
 */
function siteUrl(): Plugin {
  const site = (process.env.VITE_SITE_URL ?? '').replace(/\/+$/, '');
  return {
    name: 'dykm-site-url',
    transformIndexHtml: (html) => html.replaceAll('__SITE_URL__', site),
  };
}

// The dev server's port comes from the package script (5173, strict), so `npm run dev` at the
// repo root always pairs it with the WebSocket server on 8787.
export default defineConfig({
  plugins: [react(), siteUrl()],
});
