import { cp, rm } from 'node:fs/promises';

/** Copies the content template and adds the full navigation.yaml and home.yaml of the e2e scenario. */
const target = process.argv[2];
if (!target) throw new Error('Usage: node e2e/prepare-content.ts <target-dir>');
await rm(target, { recursive: true, force: true });
await cp('../content-template', target, { recursive: true });
await cp('e2e/custom-content', target, { recursive: true });
