/**
 * Renders on-brand creatives (carousel slides, single images, story frames, reel frames) to real JPEG/PNG files.
 * Layouts are built as satori element trees, rasterised with resvg, and encoded with sharp.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";
import type { Brand } from "./brand.js";
import { getMedia, readMediaFile } from "../media.js";

type El = { type: string; props: Record<string, any> };
const h = (type: string, style: Record<string, any>, ...children: any[]): El => ({
  type,
  props: { style: { display: "flex", ...style }, children: children.length === 1 ? children[0] : children },
});
const img = (src: string, style: Record<string, any>): El => ({ type: "img", props: { src, style } });

const here = path.dirname(fileURLToPath(import.meta.url));
function fontDir() {
  const env = process.env.BRAND_FONT_DIR;
  const candidates = [env, path.resolve(here, "../../../assets/fonts"), path.resolve(here, "../../../../assets/fonts")].filter(Boolean) as string[];
  for (const c of candidates) if (fs.existsSync(path.join(c, "Inter-Regular.otf"))) return c;
  throw new Error("Brand fonts not found (assets/fonts)");
}
let fontsCache: { name: string; data: Buffer; weight: 400 | 500 | 600 | 700 | 800; style: "normal" }[] | null = null;
function fonts() {
  if (!fontsCache) {
    const dir = fontDir();
    const f = (file: string, weight: 400 | 500 | 600 | 700 | 800) => ({ name: "Brand", data: fs.readFileSync(path.join(dir, file)), weight, style: "normal" as const });
    fontsCache = [f("Inter-Regular.otf", 400), f("Inter-Medium.otf", 500), f("Inter-SemiBold.otf", 600), f("Inter-Bold.otf", 700), f("Inter-ExtraBold.otf", 800)];
  }
  return fontsCache;
}

async function logoSrc(brand: Brand): Promise<string | null> {
  if (!brand.logoMediaId) return null;
  try {
    const m = await getMedia(brand.logoMediaId);
    return `data:${m.mime};base64,${(await readMediaFile(m)).toString("base64")}`;
  } catch {
    return null;
  }
}

function brandMark(brand: Brand, logo: string | null, size = 34): El {
  if (logo) return img(logo, { height: size * 1.6 });
  return h(
    "div",
    { alignItems: "center", gap: 14 },
    h("div", { width: size, height: size, borderRadius: size / 3.5, backgroundColor: brand.colors.primary }),
    h("div", { fontSize: size * 0.8, fontWeight: 800, letterSpacing: 3, color: brand.colors.text }, brand.name.toUpperCase()),
  );
}

export interface SlideSpec {
  kind: "cover" | "point" | "list" | "cta";
  headline: string;
  body?: string;
  bullets?: string[];
}

function frame(brand: Brand, logo: string | null, w: number, hgt: number, inner: El, footer: { index?: number; total?: number }): El {
  const c = brand.colors;
  const inner_w = w - 168;
  inner.props.style.width = inner_w;
  return h(
    "div",
    {
      width: w, height: hgt, flexDirection: "column", justifyContent: "space-between", padding: 84, boxSizing: "border-box",
      backgroundColor: c.background, color: c.text, fontFamily: "Brand",
      backgroundImage: `radial-gradient(circle at 85% 8%, ${c.primary}33 0%, transparent 42%), radial-gradient(circle at 0% 100%, ${c.surface} 0%, transparent 55%)`,
    },
    h("div", { width: inner_w, justifyContent: "space-between", alignItems: "center" },
      brandMark(brand, logo),
      h("div", { fontSize: 22, fontWeight: 600, color: c.muted, letterSpacing: 1.5 }, brand.page.toUpperCase()),
    ),
    inner,
    h("div", { width: inner_w, justifyContent: "space-between", alignItems: "center", fontSize: 26, color: c.muted },
      h("div", { fontWeight: 600 }, brand.handle),
      footer.total ? h("div", { gap: 10, alignItems: "center" },
        ...Array.from({ length: footer.total }, (_, i) =>
          h("div", { width: i === footer.index ? 38 : 12, height: 12, borderRadius: 6, backgroundColor: i === footer.index ? c.primary : `${c.muted}66` }))) : h("div", {}, ""),
    ),
  );
}

function slideBody(brand: Brand, s: SlideSpec, index: number, total: number, tall: boolean): El {
  const c = brand.colors;
  const big = tall ? 96 : 84;
  if (s.kind === "cover") {
    return h("div", { flexDirection: "column", gap: 34 },
      h("div", { fontSize: 28, fontWeight: 700, color: c.primary, letterSpacing: 4 }, "FOR CLINIC OWNERS"),
      h("div", { fontSize: s.headline.length > 60 ? big - 14 : big, fontWeight: 800, lineHeight: 1.05, letterSpacing: -2 }, s.headline),
      s.body ? h("div", { fontSize: 36, lineHeight: 1.35, color: c.muted, maxWidth: 820 }, s.body) : h("div", {}, ""),
      total > 1 ? h("div", { fontSize: 28, fontWeight: 600, color: c.accent, marginTop: 10 }, "Swipe →") : h("div", {}, ""),
    );
  }
  if (s.kind === "cta") {
    return h("div", { flexDirection: "column", gap: 36 },
      h("div", { fontSize: big - 10, fontWeight: 800, lineHeight: 1.08, letterSpacing: -1.5 }, s.headline),
      s.body ? h("div", { fontSize: 36, lineHeight: 1.4, color: c.muted }, s.body) : h("div", {}, ""),
      h("div", { alignSelf: "flex-start", padding: "22px 40px", borderRadius: 999, backgroundColor: c.primary, color: c.background, fontSize: 34, fontWeight: 800 },
        `Follow ${brand.handle}`),
      h("div", { fontSize: 28, color: c.accent, fontWeight: 600 }, brand.tagline),
    );
  }
  const num = String(index).padStart(2, "0");
  return h("div", { flexDirection: "column", gap: 30 },
    h("div", { fontSize: 120, fontWeight: 800, color: `${c.primary}`, lineHeight: 1, letterSpacing: -4 }, num),
    h("div", { fontSize: s.headline.length > 50 ? 62 : 72, fontWeight: 800, lineHeight: 1.1, letterSpacing: -1.5 }, s.headline),
    s.body ? h("div", { fontSize: 36, lineHeight: 1.42, color: c.muted }, s.body) : h("div", {}, ""),
    ...(s.bullets?.length
      ? [h("div", { flexDirection: "column", gap: 18 },
          ...s.bullets.map((b) => h("div", { gap: 18, fontSize: 34, lineHeight: 1.35 },
            h("div", { width: 14, height: 14, borderRadius: 7, backgroundColor: c.primary, marginTop: 16, flexShrink: 0 }),
            h("div", { flex: 1 }, b))))]
      : []),
  );
}

async function rasterise(tree: El, w: number, hgt: number): Promise<Buffer> {
  const svg = await satori(tree as any, { width: w, height: hgt, fonts: fonts() });
  const png = new Resvg(svg, { fitTo: { mode: "width", value: w } }).render().asPng();
  return Buffer.from(png);
}

export async function renderSlides(brand: Brand, slides: SlideSpec[], opts: { width?: number; height?: number } = {}) {
  const w = opts.width ?? 1080;
  const hgt = opts.height ?? 1350;
  const logo = await logoSrc(brand);
  const out: Buffer[] = [];
  for (const [i, s] of slides.entries()) {
    const tree = frame(brand, logo, w, hgt, slideBody(brand, s, i, slides.length, hgt > 1500), {
      index: i, total: slides.length > 1 ? slides.length : undefined,
    });
    const png = await rasterise(tree, w, hgt);
    out.push(await sharp(png).jpeg({ quality: 92, mozjpeg: true }).toBuffer());
  }
  return out;
}

/** 1080x1920 PNG frames for each reel scene (on-screen text over branded background). */
export async function renderReelFrames(brand: Brand, scenes: { onScreenText: string }[], hook: string) {
  const logo = await logoSrc(brand);
  const c = brand.colors;
  const frames: Buffer[] = [];
  for (const [i, s] of scenes.entries()) {
    const text = (i === 0 && !s.onScreenText ? hook : s.onScreenText) || " ";
    const inner = h("div", { flexDirection: "column", gap: 40 },
      h("div", { fontSize: 30, fontWeight: 700, color: c.primary, letterSpacing: 4 }, `${String(i + 1).padStart(2, "0")} / ${String(scenes.length).padStart(2, "0")}`),
      h("div", { fontSize: text.length > 70 ? 80 : 104, fontWeight: 800, lineHeight: 1.06, letterSpacing: -2 }, text),
    );
    frames.push(await rasterise(frame(brand, logo, 1080, 1920, inner, {}), 1080, 1920));
  }
  return frames;
}
