/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The WebSocket server, e.g. wss://ws.example.com. Defaults to port 8787 on the page's host. */
  readonly VITE_WS_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
