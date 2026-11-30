// 确认「杭州」出现位置（应只在出发/交通语境，不在推荐里）
import { pathToFileURL } from 'node:url';
const PW =
  process.env.PLAYWRIGHT_CORE ||
  'C:/Users/admin/.workbuddy/binaries/node/workspace/node_modules/playwright-core/index.js';
const pw = await import(pathToFileURL(PW).href);
const chromium = pw.chromium ?? pw.default?.chromium;
const b = await chromium.launch({ args: ['--no-proxy-server'] });
const p = await b.newPage({ viewport: { width: 1440, height: 950 } });
await p.goto(pathToFileURL(`${process.cwd()}\\dist\\linkr-world.html`).href, { waitUntil: 'networkidle' });
await p.getByTestId('wm-skip-form').click();
await p.locator('#wish').fill('腾冲丽江 5 天，想看火山和温泉与古城，慢慢走');
await p.locator('.departure .btn-primary').click();
await p.waitForSelector('.workbench-bar', { timeout: 20000 });
await p.waitForTimeout(700);
const hits = await p.evaluate(() => {
  const out = [];
  document.querySelectorAll('*').forEach((el) => {
    if (el.children.length === 0 && (el.textContent || '').includes('杭州')) {
      const cls = (el.className && typeof el.className === 'string') ? el.className : '';
      out.push({ cls, text: (el.textContent || '').trim().slice(0, 70) });
    }
  });
  return out;
});
console.log(JSON.stringify(hits, null, 1));
await b.close();
process.exit(0);
