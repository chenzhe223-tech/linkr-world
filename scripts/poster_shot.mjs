// 海报整图 QA 截图：多城行程（大理 → 丽江 → 腾冲 → 普洱）→ 生成行程图 → 元素级整图
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const PW =
  process.env.PLAYWRIGHT_CORE ||
  'C:/Users/admin/.workbuddy/binaries/node/workspace/node_modules/playwright-core/index.js';
const pw = await import(pathToFileURL(PW).href);
const chromium = pw.chromium ?? pw.default?.chromium;

const BASE =
  process.env.BASE_URL ||
  pathToFileURL(`${process.cwd()}\\dist\\linkr-world.html`).href;
mkdirSync('qa', { recursive: true });

const browser = await chromium.launch({ args: ['--no-proxy-server'] });
// 超高视口一次成像：避免元素截图在高于视口时的滚动拼接伪影
const page = await browser.newPage({ viewport: { width: 1440, height: 2600 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForTimeout(400);

// 世界地图游戏 → 直接填写
await page.getByTestId('wm-skip-form').click();
await page.waitForTimeout(300);
await page.locator('#wish').fill('大理丽江腾冲普洱 6 天，慢慢走');
await page.locator('.departure .btn-primary').click();
await page.waitForSelector('.workbench-bar', { timeout: 20000 });
await page.waitForTimeout(600);
console.log('trip title:', await page.locator('.trip-title').innerText());

// 生成行程图
await page.locator('.poster-open-btn').first().click();
await page.waitForTimeout(1200);
const poster = page.locator('.poster-mask .poster');
console.log('poster visible:', await poster.isVisible());
await page.screenshot({ path: 'qa/poster-4city-full.png' });
console.log('saved qa/poster-4city-full.png');

// 地图取景读数（回归信息）
const info = await page.evaluate(() => {
  const host = document.querySelector('.poster .po-map');
  const svg = host.querySelector('.cmap-svg');
  const vb = (svg?.getAttribute('viewBox') ?? '').split(/\s+/).map(Number);
  return {
    pins: [...host.querySelectorAll('.cmap-pin')].map((p) => p.getAttribute('title')),
    vb,
    chips: [...document.querySelectorAll('.poster .po-citychip b')].map((b) => b.textContent),
    tips: document.querySelectorAll('.poster .po-tip').length,
  };
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
process.exit(0);
