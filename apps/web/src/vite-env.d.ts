/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The WebSocket server, e.g. wss://ws.example.com. Defaults to port 8787 on the page's host. */
  readonly VITE_WS_URL?: string;
  /** "true" when the server wants the site's shared password. The deploy sets it. */
  readonly VITE_PASSWORD_REQUIRED?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
