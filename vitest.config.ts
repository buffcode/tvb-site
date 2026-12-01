import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'schema/tests/**/*.test.ts',
      'site/tests/**/*.test.ts',
      'mcp/tests/**/*.test.ts',
      'poc/tests/**/*.test.ts',
    ],
  },
});
