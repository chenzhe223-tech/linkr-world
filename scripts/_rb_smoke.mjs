// 3D 纸雕路书冒烟：生成行程 → 打开抽屉 → canvas/降级渲染 → 主题切换 → 导出按钮 → 关闭恢复
import { pathToFileURL } from 'node:url';

const PW =
  process.env.PLAYWRIGHT_CORE ||
  'C:/Users/admin/.workbuddy/binaries/node/workspace/node_modules/playwright-core/index.js';
const pw = await import(pathToFileURL(PW).href);
const chromium = pw.chromium ?? pw.default?.chromium;

const exe = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const b = await chromium.launch({
  args: ['--no-proxy-server', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
  executablePath: exe || undefined,
});
const page = await b.newPage({ viewport: { width: 1440, height: 950 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});

const url = 'file:///' + process.cwd().replace(/\\/g, '/') + '/dist/linkr-world.html';
await page.goto(url, { waitUntil: 'networkidle' });
await page.getByTestId('wm-skip-form').click();
await page.locator('#wish').fill('腾冲丽江 5 天，想看火山和温泉与古城，慢慢走');
await page.locator('.departure .btn-primary').click();
await page.waitForSelector('.workbench-bar', { timeout: 30000 });
await page.waitForTimeout(600);

const entry = await page.getByTestId('open-3d-roadbook').count();
console.log('entry button:', entry);

await page.getByTestId('open-3d-roadbook').click();
await page.waitForSelector('[data-testid=roadbook-drawer]', { timeout: 8000 });
console.log('drawer: open');

const hasCanvas = await page.locator('[data-testid=rb-canvas]').count();
const hasFallback = await page.locator('[data-testid=rb-fallback]').count();
console.log('canvas:', hasCanvas, 'fallback:', hasFallback);

if (hasCanvas) {
  await page.waitForTimeout(1200);
  await page.locator('[data-testid=rb-canvas]').screenshot({ path: 'qa/rb-smoke-canvas.png' });
}

await page.getByTestId('rb-theme-night-starlight').click();
await page.waitForTimeout(400);
console.log('theme switch: ok');

for (const t of ['rb-export-trip', 'rb-export-scene', 'rb-export-bundle', 'rb-play', 'rb-day-chip-0']) {
  const c = await page.getByTestId(t).count();
  console.log(`${t}: ${c}`);
}

const reportTxt = await page.getByTestId('rb-report').innerText().catch(() => '(no report)');
console.log('report:', reportTxt.slice(0, 160).replace(/\n/g, ' | '));

await page.getByTestId('rb-close').click();
await page.waitForTimeout(300);
const closed = await page.getByTestId('roadbook-drawer').count();
const bar = await page.locator('.workbench-bar').count();
console.log('after close → drawer:', closed, 'workbench:', bar);

// 海报入口
await page.locator('.poster-open-btn[title*="可分享"]').click();
await page.waitForSelector('.poster-mask', { timeout: 8000 });
const p3d = await page.getByTestId('rb-poster-3d').count();
console.log('poster 3D entry:', p3d);

console.log('ERRORS:', errors.length ? errors.slice(0, 5) : 'none');
await b.close();
