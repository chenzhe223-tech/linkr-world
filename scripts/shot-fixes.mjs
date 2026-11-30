// 补拍 2026-11-19 修复项截图：天数自由定义 / 城市选择省份折叠
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const PW =
  process.env.PLAYWRIGHT_CORE ||
  'C:/Users/admin/.workbuddy/binaries/node/workspace/node_modules/playwright-core/index.js';
const pw = await import(pathToFileURL(PW).href);
const chromium = pw.chromium ?? pw.default?.chromium;
const BASE = pathToFileURL(`${process.cwd()}\\dist\\linkr-world.html`).href;
const OUT = 'qa';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(BASE, { waitUntil: 'networkidle' });

// 1) 城市选择器：省份默认折叠
await page.getByTestId('wm-start').click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/fix-1-city-picker-collapsed.png` });

// 2) 省份展开（限高内滚）
await page.getByTestId('wm-prov-toggle').click();
await page.waitForTimeout(250);
await page.screenshot({ path: `${OUT}/fix-2-city-picker-provinces.png` });
await page.getByTestId('wm-prov-toggle').click();

// 3) 天数自由定义：10 天以上 → 具体天数 + 自定义输入
await page.locator('.wm-option', { hasText: '还没想好' }).click();
await page.locator('.wm-chip', { hasText: '休闲不赶路' }).click();
await page.locator('.wm-nav .btn-primary').click();
await page.waitForTimeout(250);
await page.locator('.wm-chip', { hasText: '10 天以上' }).click();
await page.waitForTimeout(250);
await page.screenshot({ path: `${OUT}/fix-3-days-free.png` });

// 4) 手机端工作台（375）：文案精简 + 排版整齐
const pageM = await browser.newPage({ viewport: { width: 375, height: 812 } });
await pageM.goto(BASE, { waitUntil: 'networkidle' });
await pageM.getByTestId('wm-skip-form').click();
await pageM.waitForTimeout(250);
await pageM.locator('#wish').fill('11月21号从杭州去苏州 3 天，园林和面馆');
await pageM.locator('.departure .btn-primary').click();
await pageM.waitForSelector('.workbench-bar', { timeout: 20000 });
await pageM.waitForTimeout(600);
await pageM.screenshot({ path: `${OUT}/fix-4-workbench-mobile.png` });

await browser.close();
console.log('done');
