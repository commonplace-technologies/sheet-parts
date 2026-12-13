import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
    root: path.resolve(__dirname, 'src'),
    base: './',
    publicDir: false,
    build: { outDir: path.resolve(__dirname, 'dist'), emptyOutDir: true, target: 'es2022' },
    // Module workers, so the pipeline worker can load the kernel on first use (a split chunk).
    worker: { format: 'es' },
    server: { port: 3320 },
    preview: { port: 3321 },
    test: { root: __dirname, include: ['src/**/*.test.ts'] },
});
