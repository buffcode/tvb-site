/**
 * Waits until a URL answers, then exits. Used to start the second e2e build only after the first
 * build is done and served: both builds share Astro's and Vite's caches in site/.
 */
import process from 'node:process';

const [url, timeoutSeconds = '300'] = process.argv.slice(2);
if (!url) {
  console.error('usage: node e2e/wait-for-url.ts <url> [timeout-seconds]');
  process.exit(2);
}
const deadline = Date.now() + Number(timeoutSeconds) * 1000;
while (Date.now() < deadline) {
  try {
    await fetch(url);
    process.exit(0);
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
console.error(`timed out waiting for ${url}`);
process.exit(1);
