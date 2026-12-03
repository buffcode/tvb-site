import { cp, rm } from 'node:fs/promises';

/**
 * Copies the content template and adds the files of an e2e scenario: by default the full
 * navigation.yaml and home.yaml (e2e/custom-content), or another fixture folder.
 */
const [target, fixture = 'e2e/custom-content'] = process.argv.slice(2);
if (!target) throw new Error('Usage: node e2e/prepare-content.ts <target-dir> [fixture-dir]');
await rm(target, { recursive: true, force: true });
await cp('../content-template', target, { recursive: true });
await cp(fixture, target, { recursive: true });
