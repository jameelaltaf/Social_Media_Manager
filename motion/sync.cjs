// node motion/sync.cjs REEL.html VO_AUDIO timing.json [noise_dB=-35] [min_gap_s=0.35]
// Finds the spoken lines in a voiceover (one line of the script per phrase, short pause between lines)
// and writes the timing the animation uses. Line texts come from the LINES list inside reel.html.
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs'); const path = require('path');
const [reel, vo, out, noise = '-35', gap = '0.35'] = process.argv.slice(2);
const html = fs.readFileSync(reel, 'utf8');
const texts = [...html.match(/let LINES = \[([\s\S]*?)\];/)[1].matchAll(/t:"((?:[^"\\]|\\.)*)"/g)].map(m => JSON.parse('"' + m[1] + '"'));
const dur = parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', vo]).toString());
const log = spawnSync('ffmpeg', ['-hide_banner', '-i', vo, '-af', `silencedetect=noise=${noise}dB:d=${gap}`, '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
const st = [...log.matchAll(/silence_start: ([\d.]+)/g)].map(m => +m[1]), en = [...log.matchAll(/silence_end: ([\d.]+)/g)].map(m => +m[1]);
// speech = complement of silence
let segs = []; let cur = 0;
st.forEach((s, i) => { if (s - cur > 0.15) segs.push({ s: cur, e: s }); cur = en[i] ?? dur; });
if (dur - cur > 0.15) segs.push({ s: cur, e: dur });
// merge the closest neighbours until the count matches the script
while (segs.length > texts.length) {
  let bi = 0, bg = Infinity; for (let i = 0; i < segs.length - 1; i++) { const g = segs[i + 1].s - segs[i].e; if (g < bg) { bg = g; bi = i; } }
  segs.splice(bi, 2, { s: segs[bi].s, e: segs[bi + 1].e });
}
if (segs.length < texts.length) { console.error(`found ${segs.length} spoken phrases but the script has ${texts.length} lines: leave a clear pause between lines, or lower min_gap`); process.exit(2); }
const timing = segs.map((g, i) => ({ s: +g.s.toFixed(3), e: +g.e.toFixed(3), t: texts[i] }));
fs.writeFileSync(out, JSON.stringify(timing, null, 1));
timing.forEach((l, i) => console.log(String(i + 1).padStart(2), l.s.toFixed(2), l.e.toFixed(2), l.t));
