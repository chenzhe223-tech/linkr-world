// 复现：新建「昆明，腾冲」行程为何不显示
import { pathToFileURL } from 'node:url';
const PW =
  process.env.PLAYWRIGHT_CORE ||
  'C:/Users/admin/.workbuddy/binaries/node/workspace/node_modules/playwright-core/index.js';
const pw = await import(pathToFileURL(PW).href);
const chromium = pw.chromium ?? pw.default?.chromium;
const b = await chromium.launch({ args: ['--no-proxy-server'] });
const p = await b.newPage({ viewport: { width: 1440, height: 950 } });
const errors = [];
p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
await p.goto(pathToFileURL(`${process.cwd()}\\dist\\linkr-world.html`).href, { waitUntil: 'networkidle' });
await p.getByTestId('wm-skip-form').click();
await p.locator('#wish').fill('昆明，腾冲 5 天，想看滇池和火山温泉，慢慢走');
await p.locator('.departure .btn-primary').click();
await p.waitForTimeout(2500);
const snap = await p.evaluate(() => {
  const q = (s) => document.querySelector(s);
  const qa = (s) => [...document.querySelectorAll(s)];
  return {
    hasWorkbench: !!q('.workbench-bar'),
    title: q('.trip-title')?.innerText ?? null,
    dayTabs: qa('[role="tab"]').map((t) => t.textContent?.trim()),
    tlItems: qa('.timeline .tl-item:not(.add-slot)').map((li) => ({
      cls: li.className,
      name: li.querySelector('.pname')?.textContent ?? li.innerText.slice(0, 40),
    })),
    dayTheme: q('.day-head h2')?.innerText ?? null,
    placeList: qa('.place-list li .pr-name').map((e) => e.textContent).slice(0, 8),
    spare: qa('.block-title').map((e) => e.textContent).filter((t) => t && t.includes('还有')),
    bodyHead: document.body.innerText.slice(0, 600),
  };
});
console.log(JSON.stringify(snap, null, 1));
console.log('errors=', JSON.stringify(errors.slice(0, 5)));
await p.screenshot({ path: 'qa/p0-kunming-repro.png', fullPage: true });
await b.close();
process.exit(0);
