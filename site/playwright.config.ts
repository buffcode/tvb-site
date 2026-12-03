import { defineConfig, devices } from '@playwright/test';

/** Own ports: 4321 may belong to something else, and an existing server must never be reused. */
const DEFAULT_PORT = 4391;
const CUSTOM_PORT = 4392;
const CUSTOM_CONTENT = '.e2e-content';
const CUSTOM_OUT = '.e2e-dist';
const NOTICE_PORT = 4393;
const NOTICE_CONTENT = '.e2e-notice-content';
const NOTICE_OUT = '.e2e-notice-dist';

export default defineConfig({
  testDir: './e2e',
  webServer: [
    {
      command: `npm run build && npm run preview -- --ignore-lock --port ${DEFAULT_PORT}`,
      url: `http://localhost:${DEFAULT_PORT}/`,
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      // Content template plus a full navigation.yaml and home.yaml, built into its own folder.
      // Starts after the default build is served, so the two builds never share the caches at once.
      command: `node e2e/wait-for-url.ts http://localhost:${DEFAULT_PORT}/ && node e2e/prepare-content.ts ${CUSTOM_CONTENT} && CONTENT_DIR=${CUSTOM_CONTENT} SITE_OUT_DIR=${CUSTOM_OUT} npm run build && CONTENT_DIR=${CUSTOM_CONTENT} SITE_OUT_DIR=${CUSTOM_OUT} npm run preview -- --ignore-lock --port ${CUSTOM_PORT}`,
      url: `http://localhost:${CUSTOM_PORT}/`,
      reuseExistingServer: false,
      timeout: 360_000,
    },
    {
      // Content template plus a visible global notice, with the default home page (hero first).
      // Starts after the custom build is served, for the same reason.
      command: `node e2e/wait-for-url.ts http://localhost:${CUSTOM_PORT}/ 600 && node e2e/prepare-content.ts ${NOTICE_CONTENT} e2e/notice-content && CONTENT_DIR=${NOTICE_CONTENT} SITE_OUT_DIR=${NOTICE_OUT} npm run build && CONTENT_DIR=${NOTICE_CONTENT} SITE_OUT_DIR=${NOTICE_OUT} npm run preview -- --ignore-lock --port ${NOTICE_PORT}`,
      url: `http://localhost:${NOTICE_PORT}/`,
      reuseExistingServer: false,
      timeout: 540_000,
    },
  ],
  projects: [
    {
      name: 'chromium',
      testIgnore: ['custom-content.spec.ts', 'notice-content.spec.ts'],
      use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${DEFAULT_PORT}` },
    },
    {
      name: 'custom-content',
      testMatch: 'custom-content.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${CUSTOM_PORT}` },
    },
    {
      name: 'notice-content',
      testMatch: 'notice-content.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${NOTICE_PORT}` },
    },
  ],
});
