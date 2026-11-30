// 3D 纸雕路书三端截图取证：桌面 / 平板 / 手机
// 用法：node scripts/rb_shot.mjs
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const PW =
  process.env.PLAYWRIGHT_CORE ||
  'C:/Users/admin/.workbuddy/binaries/node/workspace/node_modules/playwright-core/index.js';
const pw = await import(pathToFileURL(PW).href);
const chromium = pw.chromium ?? pw.default?.chromium;

const BASE = pathToFileURL(`${process.cwd()}\\dist\\linkr-world.html`).href;
mkdirSync('qa', { recursive: true });

const VIEWS = [
  { name: 'desktop', w: 1440, h: 950 },
  { name: 'tablet', w: 834, h: 1112 },
  { name: 'mobile', w: 390, h: 844 },
];

const browser = await chromium.launch({
  args: ['--no-proxy-server', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
});
const errors = [];
for (const v of VIEWS) {
  const c = await browser.newContext({ viewport: { width: v.w, height: v.h } });
  const p = await c.newPage();
  p.on('pageerror', (e) => errors.push(`${v.name}: ${e.message}`));
  await p.goto(BASE, { waitUntil: 'networkidle' });
  await p.getByTestId('wm-skip-form').click();
  await p.locator('#wish').fill('腾冲丽江 5 天，想看火山和温泉与古城，慢慢走');
  await p.locator('.departure .btn-primary').click();
  await p.waitForSelector('.workbench-bar', { timeout: 30000 });
  await p.waitForTimeout(500);
  await p.getByTestId('open-3d-roadbook').click();
  await p.waitForSelector('[data-testid=roadbook-drawer]', { timeout: 15000 });
  await p.waitForTimeout(1800);
  await p.screenshot({ path: `qa/rb-3d-${v.name}.png` });
  console.log(`${v.name}: qa/rb-3d-${v.name}.png`);
  await c.close();
}
await browser.close();
console.log('errors:', errors.length ? errors : 'none');
