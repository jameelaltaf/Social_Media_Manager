/** Turns approved-for-production copy into real media files (no AI needed: deterministic brand templates). */
import sharp from "sharp";
import type { Actor } from "../../lib/actor.js";
import { badRequest } from "../../lib/errors.js";
import { getContent, updateContent } from "../content.js";
import { getMedia, readMediaFile, storeMedia } from "../media.js";
import { getBrand } from "../render/brand.js";
import { assembleReel } from "../render/reel.js";
import { renderReelFrames, renderSlides, type SlideSpec } from "../render/slides.js";

export async function renderCreative(actor: Actor, contentId: string, opts: { audioMediaId?: string } = {}) {
  const item = await getContent(contentId);
  const brand = await getBrand();
  const fallbackCover: SlideSpec = { kind: "cover", headline: item.hook || item.title, body: "" };
  const media: { mediaId: string; role: "image" | "slide" | "video" | "cover" }[] = [];
  const meta = { renderer: "brand-templates", provisionalBrand: brand.provisional };

  if (item.format === "IMAGE" || item.format === "STORY") {
    const slide = item.slides?.[0] ?? fallbackCover;
    const [buf] = await renderSlides(brand, [slide], item.format === "STORY" ? { width: 1080, height: 1920 } : {});
    const m = await storeMedia({ data: buf, mime: "image/jpeg", source: "render", meta }, actor);
    media.push({ mediaId: m.id, role: "image" });
  } else if (item.format === "CAROUSEL") {
    if (!item.slides || item.slides.length < 2) throw badRequest("Carousel needs at least 2 slides of copy before rendering");
    const bufs = await renderSlides(brand, item.slides);
    for (const b of bufs) media.push({ mediaId: (await storeMedia({ data: b, mime: "image/jpeg", source: "render", meta }, actor)).id, role: "slide" });
  } else {
    const sb = item.storyboard;
    if (!sb?.scenes?.length) throw badRequest("Reel needs a storyboard before rendering");
    const frames = await renderReelFrames(brand, sb.scenes, sb.hook);
    let audio: Buffer | undefined;
    if (opts.audioMediaId) {
      const a = await getMedia(opts.audioMediaId);
      if (!a.mime.startsWith("audio/")) throw badRequest("Audio track must be an uploaded audio file");
      audio = await readMediaFile(a);
    }
    const video = await assembleReel(frames, sb.scenes.map((s) => Math.max(1.5, s.durationSeconds)), audio);
    const v = await storeMedia({ data: video, mime: "video/mp4", source: "render", meta: { ...meta, kind: "motion-graphics reel from storyboard", licensedAudio: Boolean(audio) } }, actor);
    const cover = await sharp(frames[0]).jpeg({ quality: 90 }).toBuffer();
    const c = await storeMedia({ data: cover, mime: "image/jpeg", source: "render", meta }, actor);
    media.push({ mediaId: v.id, role: "video" }, { mediaId: c.id, role: "cover" });
  }
  await updateContent(contentId, { media }, actor);
  return media;
}
