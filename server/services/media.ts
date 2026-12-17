import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";
import { config } from "../config.js";
import { db } from "../db/pool.js";
import { sha256 } from "../auth/passwords.js";
import type { Actor } from "../lib/actor.js";
import { actorRef } from "../lib/actor.js";
import { badRequest, notFound } from "../lib/errors.js";
import { audit } from "./audit.js";

const run = promisify(execFile);

export type MediaSource = "render" | "upload" | "import" | "higgsfield" | "canva" | "adobe";

export interface MediaAsset {
  id: string;
  sha256: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  storage_key: string;
  source: MediaSource;
  generation_prompt: string | null;
  meta: Record<string, unknown>;
  created_at: string;
}

const EXT: Record<string, string> = { "image/jpeg": "jpg", "video/mp4": "mp4", "audio/mpeg": "mp3", "audio/mp4": "m4a" };
const MAX_IMAGE = 8 * 1024 * 1024; // Instagram image limit
const MAX_VIDEO = 300 * 1024 * 1024;

export function mediaDir() {
  return path.resolve(config().MEDIA_DIR);
}

export function publicUrl(a: Pick<MediaAsset, "storage_key">) {
  return `${config().PUBLIC_BASE_URL.replace(/\/$/, "")}/media/${a.storage_key}`;
}

async function probeVideo(file: string) {
  const { stdout } = await run("ffprobe", [
    "-v", "error", "-print_format", "json", "-show_streams", "-show_format", file,
  ]);
  const info = JSON.parse(stdout);
  const v = info.streams.find((s: any) => s.codec_type === "video");
  if (!v) throw badRequest("File has no video stream");
  return {
    width: Number(v.width),
    height: Number(v.height),
    duration: Number(info.format.duration),
    codec: v.codec_name as string,
    audio: info.streams.some((s: any) => s.codec_type === "audio"),
  };
}

/**
 * Store media bytes. Images are normalised to JPEG (the only image format Instagram's publishing API accepts).
 * Files are content-addressed by sha256 so the approval gate can verify bytes have not changed.
 */
export async function storeMedia(
  input: { data: Buffer; mime: string; source: MediaSource; prompt?: string; meta?: Record<string, unknown> },
  actor: Actor,
): Promise<MediaAsset> {
  let { data, mime } = input;
  let width: number | null = null;
  let height: number | null = null;
  let duration: number | null = null;
  const meta: Record<string, unknown> = { ...(input.meta ?? {}) };

  if (mime.startsWith("image/")) {
    const img = sharp(data, { failOn: "error" });
    const m = await img.metadata();
    if (!m.width || !m.height) throw badRequest("Unreadable image");
    if (mime !== "image/jpeg") {
      data = await img.flatten({ background: "#ffffff" }).jpeg({ quality: 92, mozjpeg: true }).toBuffer();
      meta.convertedFrom = mime;
      mime = "image/jpeg";
    }
    width = m.width;
    height = m.height;
    if (data.length > MAX_IMAGE) throw badRequest("Image exceeds Instagram's 8 MB limit");
  } else if (mime === "video/mp4" || mime === "video/quicktime") {
    if (data.length > MAX_VIDEO) throw badRequest("Video exceeds 300 MB limit");
    const tmp = path.join(mediaDir(), `.probe-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await fs.mkdir(mediaDir(), { recursive: true });
    await fs.writeFile(tmp, data);
    try {
      const p = await probeVideo(tmp);
      width = p.width;
      height = p.height;
      duration = p.duration;
      Object.assign(meta, { codec: p.codec, hasAudio: p.audio });
    } finally {
      await fs.rm(tmp, { force: true });
    }
    mime = "video/mp4";
  } else if (mime === "audio/mpeg" || mime === "audio/mp4") {
    // Licensed audio uploaded by the user for Reels.
  } else {
    throw badRequest(`Unsupported media type: ${mime}`);
  }

  const hash = sha256(data);
  const key = `${hash}.${EXT[mime]}`;
  await fs.mkdir(mediaDir(), { recursive: true });
  const file = path.join(mediaDir(), key);
  // Write unless an intact copy already exists; a corrupted/modified copy is replaced atomically.
  const existing = await fs.readFile(file).catch(() => null);
  if (!existing || sha256(existing) !== hash) {
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, file);
  }
  const r = await db().query(
    `insert into media_assets(sha256, mime, bytes, width, height, duration_seconds, storage_key, source, generation_prompt, meta, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
    [hash, mime, data.length, width, height, duration, key, input.source, input.prompt ?? null, JSON.stringify(meta), actorRef(actor)],
  );
  await audit(actor, "media.stored", "media", r.rows[0].id, { sha256: hash, mime, source: input.source, bytes: data.length });
  return r.rows[0];
}

/** Download media produced by an external generator (e.g. a Higgsfield or Canva export URL). */
export async function importMediaFromUrl(
  url: string,
  source: MediaSource,
  actor: Actor,
  prompt?: string,
): Promise<MediaAsset> {
  const u = new URL(url);
  if (u.protocol !== "https:") throw badRequest("Only https URLs can be imported");
  const res = await fetch(u, { redirect: "follow" });
  if (!res.ok) throw badRequest(`Download failed: HTTP ${res.status}`);
  const mime = (res.headers.get("content-type") ?? "").split(";")[0].trim();
  const data = Buffer.from(await res.arrayBuffer());
  return storeMedia({ data, mime, source, prompt, meta: { importedFrom: u.origin + u.pathname } }, actor);
}

export async function getMedia(id: string): Promise<MediaAsset> {
  const r = await db().query(`select * from media_assets where id=$1`, [id]);
  if (!r.rows[0]) throw notFound("Media not found");
  return r.rows[0];
}

export async function readMediaFile(a: MediaAsset): Promise<Buffer> {
  return fs.readFile(path.join(mediaDir(), a.storage_key));
}

/** Re-hash stored bytes; used by the publish gate to make sure the approved file is the file being published. */
export async function verifyMediaIntegrity(a: MediaAsset): Promise<boolean> {
  try {
    return sha256(await readMediaFile(a)) === a.sha256;
  } catch {
    return false;
  }
}
