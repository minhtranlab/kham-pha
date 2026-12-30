// Shared bits for the Playwright tools. Playwright is NOT installed in this repo: point PW_DIR at a
// folder whose node_modules has playwright (on Minh's Mac: `source "~/Desktop/02 - Fun Academy/App Test/_cong-cu/pw-env.sh"`).
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function chromium() {
  const dir = process.env.PW_DIR;
  if (!dir) throw new Error('Set PW_DIR (see tools/pw.mjs)');
  const pw = await import(pathToFileURL(join(dir, 'node_modules/playwright/index.mjs')).href);
  const browser = await pw.chromium.launch({
    headless: true,
    ...(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {}), // another Chromium than Playwright's own
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'],
  });
  // Parent lock (#17 add-on): the tests open locked objects straight away – every page gets the parent hash in
  // localStorage (js/app.js TEST_KEY), unless it is made with { locked: true } (tools/test-lock.mjs).
  const KEY = 'khampha.parentHash', HASH = '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4';
  const unlock = ctx => ctx.addInitScript(([k, h]) => { try { localStorage.setItem(k, h); } catch (e) { /* about:blank */ } }, [KEY, HASH]);
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (opts = {}) => { const { locked, ...o } = opts; const c = await newContext(o); if (!locked) await unlock(c); return c; };
  browser.newPage = async (opts = {}) => { const { locked, ...o } = opts; const c = await newContext(o); if (!locked) await unlock(c); const pg = await c.newPage(); pg.on('close', () => c.close().catch(() => {})); return pg; };
  return browser;
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));
