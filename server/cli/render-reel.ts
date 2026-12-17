/**
 * Renders a text-and-motion Reel (1080x1920 H.264 MP4, silent) from a JSON spec, without a database.
 * Used in no-hosting mode: `npm run reel -- spec.json out.mp4`
 *
 * spec.json: { "scenes": [{ "text": "Hook line", "seconds": 2.6 }, ...], "colors"?: { ...brand colour overrides } }
 * Sound is left out on purpose: add it in the Instagram app so music licensing is handled there.
 */
import fs from "node:fs/promises";
import { z } from "zod";
import { brandSchema } from "../services/render/brand.js";
import { renderReelFrames } from "../services/render/slides.js";
import { assembleReel } from "../services/render/reel.js";

// Provisional no-hosting palette, matching the Canva designs, until the official brand assets arrive.
const NAVY = { background: "#1F3864", surface: "#16294B", primary: "#8FB8E8", accent: "#FFFFFF", text: "#FFFFFF", muted: "#C9D6E8" };

const specSchema = z.object({
  scenes: z.array(z.object({ text: z.string().min(1), seconds: z.number().min(1).max(15) })).min(1).max(20),
  colors: z.record(z.string(), z.string()).optional(),
});

async function main() {
  const [specPath, outPath] = process.argv.slice(2);
  if (!specPath || !outPath) throw new Error("usage: npm run reel -- spec.json out.mp4");
  const spec = specSchema.parse(JSON.parse(await fs.readFile(specPath, "utf8")));
  const brand = brandSchema.parse({ colors: { ...NAVY, ...spec.colors } });
  const frames = await renderReelFrames(brand, spec.scenes.map((s) => ({ onScreenText: s.text })), spec.scenes[0].text);
  const mp4 = await assembleReel(frames, spec.scenes.map((s) => s.seconds));
  await fs.writeFile(outPath, mp4);
  const total = spec.scenes.reduce((a, s) => a + s.seconds, 0);
  console.log(`wrote ${outPath} (${spec.scenes.length} scenes, ~${total.toFixed(1)}s, ${mp4.length} bytes)`);
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
