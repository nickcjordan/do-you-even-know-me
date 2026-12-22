import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The dev server's port comes from the package script (5173, strict), so `npm run dev` at the
// repo root always pairs it with the WebSocket server on 8787.
export default defineConfig({
  plugins: [react()],
});
