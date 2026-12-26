// Shared bits for the Playwright tools. Playwright is NOT installed in this repo: point PW_DIR at a
// folder whose node_modules has playwright (on Minh's Mac: `source "~/Desktop/02 - Fun Academy/App Test/_cong-cu/pw-env.sh"`).
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function chromium() {
  const dir = process.env.PW_DIR;
  if (!dir) throw new Error('Set PW_DIR (see tools/pw.mjs)');
  const pw = await import(pathToFileURL(join(dir, 'node_modules/playwright/index.mjs')).href);
  return pw.chromium.launch({
    headless: true,
    ...(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {}), // another Chromium than Playwright's own
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'],
  });
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));
