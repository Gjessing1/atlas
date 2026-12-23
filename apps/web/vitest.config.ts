import { defineConfig } from 'vitest/config';

/**
 * Component tests, in the gate. `globals: true` is what lets Testing Library unmount after each
 * test (see packages/app-hooks/vitest.config.ts). jsdom does no layout: a test here proves what is
 * in the page and what a control does, never that it is drawn, reachable or on top. That is what
 * the browser suite (`e2e/`) and screenshots are for, so `e2e/` is Playwright's and not run here.
 */
export default defineConfig({
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/testing/setup.ts'],
  },
});
