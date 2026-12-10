import path from 'node:path';
import { defineConfig } from 'vitest/config';

// CORPUS_SUITE=sweep runs the baseline sweep instead of the report.
const suite = process.env.CORPUS_SUITE ?? 'corpus';

export default defineConfig({
    test: { root: path.resolve(__dirname, '..'), include: [`corpus/${suite}.test.ts`], testTimeout: 600_000, hookTimeout: 600_000 },
});
