// Renders an HTML motion design (a page exposing window.render(t), window.TOTAL and window.READY) to a 1080x1920 30 fps MP4.
// node motion/capture.cjs REEL.html OUT.mp4 [--frames 1.5,4,9 (PNG stills instead of video)] [--timing timing.json] [--audio vo.wav]
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
(async () => {
  const args = process.argv.slice(2);
  const reel = path.resolve(args[0]);
  const out = args[1];
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  const stills = opt('--frames');
  const timing = opt('--timing');
  const audio = opt('--audio');
  const FPS = 30;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  if (timing) await page.addInitScript(`window.TIMING=${fs.readFileSync(timing, 'utf8')};`);
  await page.goto('file://' + reel);
  await page.waitForFunction(() => window.READY === true);
  const total = await page.evaluate(() => window.TOTAL);
  if (stills) {
    for (const s of stills.split(',').map(Number)) {
      await page.evaluate((t) => window.render(t), s);
      await page.screenshot({ path: `${out}_${s.toFixed(2)}.png` });
    }
    await browser.close();
    return;
  }
  const n = Math.round(total * FPS);
  const ff = ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-'];
  if (audio) ff.push('-i', audio); else ff.push('-f', 'lavfi', '-t', total.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
  ff.push('-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-r', String(FPS),
    '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out);
  const enc = spawn('ffmpeg', ff, { stdio: ['pipe', 'inherit', 'inherit'] });
  for (let f = 0; f < n; f++) {
    await page.evaluate((t) => window.render(t), f / FPS);
    const buf = await page.screenshot({ type: 'jpeg', quality: 94 });
    if (!enc.stdin.write(buf)) await new Promise((r) => enc.stdin.once('drain', r));
    if (f % 150 === 0) console.log(`frame ${f}/${n}`);
  }
  enc.stdin.end();
  await new Promise((r) => enc.on('close', r));
  await browser.close();
  console.log(`done ${out} ${total.toFixed(2)}s ${n} frames`);
})();
