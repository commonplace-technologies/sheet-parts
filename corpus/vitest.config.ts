import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: { root: path.resolve(__dirname, '..'), include: ['corpus/**/*.test.ts'], testTimeout: 600_000, hookTimeout: 600_000 },
});
