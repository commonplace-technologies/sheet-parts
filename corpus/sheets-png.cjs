// Rasterizes corpus/out/compare/*.svg (the sheets) to PNG for the comparison page.
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
(async () => {
  const dir = process.argv[2] ?? path.join(__dirname, "out", "compare"); const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1220, height: 920 }, deviceScaleFactor: 1 });
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.svg'))) {
    const svg = fs.readFileSync(path.join(dir, f), 'utf8');
    await p.setContent(`<html><body style="margin:0;background:#fff">${svg.replace('<svg', '<svg width="1220" height="920"')}</body></html>`);
    await p.screenshot({ path: path.join(dir, f.replace(/\.svg$/, '.png')), clip: { x: 0, y: 0, width: 1220, height: 920 } });
  }
  await b.close();
})();
