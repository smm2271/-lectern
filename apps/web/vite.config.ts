import { defineConfig } from "vite";
export default defineConfig({
  server: {
    cors: {
      origin: ["null", "http://127.0.0.1:5173", "http://localhost:5173"],
    },
    proxy: {
      "/mcp": "http://127.0.0.1:8000",
      "/api": "http://127.0.0.1:8000",
      "/ws": { target: "ws://127.0.0.1:8000", ws: true },
    },
  },
});
