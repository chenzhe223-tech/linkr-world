// P0 三端截图 + 城市污染取证：腾冲＋丽江多城行程
// 用法：node scripts/p0_shot.mjs before|after
import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const PW =
  process.env.PLAYWRIGHT_CORE ||
  'C:/Users/admin/.workbuddy/binaries/node/workspace/node_modules/playwright-core/index.js';
const pw = await import(pathToFileURL(PW).href);
const chromium = pw.chromium ?? pw.default?.chromium;

const TAG = process.argv[2] || 'before';
const BASE =
  process.env.BASE_URL ||
  pathToFileURL(`${process.cwd()}\\dist\\linkr-world.html`).href;
mkdirSync('qa', { recursive: true });

const browser = await chromium.launch({ args: ['--no-proxy-server'] });

async function shoot(width, height, name) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);
  await page.getByTestId('wm-skip-form').click();
  await page.waitForTimeout(300);
  await page.locator('#wish').fill('腾冲丽江 5 天，想看火山和温泉与古城，慢慢走');
  await page.locator('.departure .btn-primary').click();
  await page.waitForSelector('.workbench-bar', { timeout: 20000 });
  await page.waitForTimeout(700);
  const title = await page.locator('.trip-title').innerText();
  await page.screenshot({ path: `qa/p0-${TAG}-${name}.png`, fullPage: name === 'desktop' });
  // 污染取证：整页文本里出现的无关城市 + 可选推荐标题
  const evidence = await page.evaluate(() => {
    const body = document.body.innerText;
    const foreign = ['上海', '无锡', '北京', '杭州', '苏州', '成都'].filter((w) => body.includes(w));
    const spareTitle = [...document.querySelectorAll('.block-title')]
      .map((el) => el.textContent || '')
      .filter((t) => t.includes('还有'));
    const chips = [...document.querySelectorAll('.place-list ~ * .chip, .block-title ~ div .chip')]
      .map((el) => (el.textContent || '').trim())
      .slice(0, 40);
    return { foreign, spareTitle, chips, bodyLen: body.length };
  });
  console.log(`[${name}] title=${title}`);
  console.log(`[${name}] evidence=${JSON.stringify(evidence)}`);
  console.log(`[${name}] errors=${JSON.stringify(errors)}`);
  await page.close();
  return { title, evidence, errors };
}

const r1 = await shoot(1440, 950, 'desktop');
const r2 = await shoot(834, 1100, 'tablet');
const r3 = await shoot(390, 844, 'mobile');
writeFileSync(`qa/p0-${TAG}-evidence.json`, JSON.stringify({ desktop: r1, tablet: r2, mobile: r3 }, null, 2));
console.log('saved qa/p0-' + TAG + '-{desktop,tablet,mobile}.png + evidence.json');
await browser.close();
process.exit(0);
