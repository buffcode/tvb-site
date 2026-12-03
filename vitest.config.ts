import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./vitest.global-setup.ts'],
    include: [
      'schema/tests/**/*.test.ts',
      'site/tests/**/*.test.ts',
      'mcp/tests/**/*.test.ts',
      'poc/tests/**/*.test.ts',
      'deploy/tests/**/*.test.ts',
    ],
  },
});
