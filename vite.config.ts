import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __KUROVEIL_WEB__: "false",
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  clearScreen: false,
});
