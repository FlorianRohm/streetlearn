import { defineConfig } from 'vite';

export default defineConfig({
  // relative base: works under https://user.github.io/<repo>/ without config
  base: './',
  build: { target: 'es2022', sourcemap: true },
  server: { port: 5173, strictPort: true },
});
