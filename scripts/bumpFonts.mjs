// 一次性字号放大脚本：按档位提升 global.css / 组件内联 font-size，移动端阅读优先
// 档位：<10.5→+2.5 · ≤12→+2 · ≤13.5→+1.75 · ≤15→+1.5 · <16→+1 · ≥16 不动
// 运行：node scripts/bumpFonts.mjs
import { readFileSync, writeFileSync } from 'fs';

function bump(n) {
  const v = Number(n);
  if (!(v < 16)) return n;
  let out;
  if (v <= 10.5) out = v + 2.5;
  else if (v <= 12) out = v + 2;
  else if (v <= 13.5) out = v + 1.75;
  else if (v <= 15) out = v + 1.5;
  else out = v + 1;
  return String(Math.round(out * 4) / 4);
}

// global.css
const cssPath = 'src/styles/global.css';
let css = readFileSync(cssPath, 'utf8');
let n1 = 0;
css = css.replace(/font-size:\s*([\d.]+)px/g, (m, num) => { n1++; return `font-size: ${bump(num)}px`; });
// clamp(Npx, Xvw, Mpx) —— 只动两端 px
css = css.replace(/font-size:\s*clamp\(([\d.]+)px,\s*([\d.]+vw),\s*([\d.]+)px\)/g, (m, a, mid, c) => {
  n1++;
  return `font-size: clamp(${bump(a)}px, ${mid}, ${bump(c)}px)`;
});
writeFileSync(cssPath, css, 'utf8');
console.log('global.css:', n1, 'values bumped');

// 组件内联 fontSize: 11.5 等
const files = [
  'src/components/ItemEditor.tsx',
  'src/components/ItineraryBoard.tsx',
  'src/components/JourneyClosure.tsx',
  'src/components/MemorySection.tsx',
];
let total = 0;
for (const f of files) {
  let s = readFileSync(f, 'utf8');
  let n = 0;
  s = s.replace(/fontSize:\s*([\d.]+)(?![\d.])/g, (m, num) => { n++; return `fontSize: ${bump(num)}`; });
  if (n) writeFileSync(f, s, 'utf8');
  total += n;
  console.log(f, ':', n);
}
console.log('inline total:', total);
