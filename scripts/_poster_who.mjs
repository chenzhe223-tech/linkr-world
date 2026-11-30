// 定位海报溢出元素：复现 verify 里 page2 的上海 5 天行程海报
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
await p.locator('#wish').fill('一个人去上海 5 天，想逛书店，不赶路');
await p.locator('.departure .btn-primary').click();
await p.waitForSelector('.workbench-bar', { timeout: 20000 });
await p.waitForTimeout(600);
await p.locator('.poster-open-btn').first().click();
await p.waitForTimeout(1500);
const r = await p.evaluate(() => {
  const po = document.querySelector('.poster');
  if (!po) return { error: 'no poster' };
  const p = po.getBoundingClientRect();
  const offenders = [...po.querySelectorAll('*')].filter((el) => {
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') return false;
    const b = el.getBoundingClientRect();
    return b.height > 0 && (b.bottom > p.bottom + 1 || b.right > p.right + 1 || b.left < p.left - 1);
  });
  return {
    h: Math.round(p.height),
    count: offenders.length,
    who: offenders.slice(0, 6).map((el) => {
      const b = el.getBoundingClientRect();
      return {
        tag: el.tagName.toLowerCase(),
        cls: String(el.className && typeof el.className === 'string' ? el.className : '').slice(0, 60),
        text: (el.textContent || '').trim().slice(0, 24),
        over: {
          bottom: Math.round(b.bottom - p.bottom),
          right: Math.round(b.right - p.right),
          left: Math.round(p.left - b.left),
        },
      };
    }),
  };
});
console.log(JSON.stringify(r, null, 1));
await p.screenshot({ path: 'qa/poster-overflow-debug.png', fullPage: true });
await b.close();
process.exit(0);
