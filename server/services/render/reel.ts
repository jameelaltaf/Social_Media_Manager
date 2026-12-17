/**
 * Assembles a real vertical MP4 (H.264/AAC, 1080x1920, 30fps) from rendered scene frames with subtle motion
 * and cross-fades. Audio is silent unless the user supplies their own licensed track (music or voiceover).
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const FPS = 30;
const FADE = 0.4;

export async function assembleReel(frames: Buffer[], durations: number[], audio?: Buffer): Promise<Buffer> {
  if (frames.length !== durations.length || !frames.length) throw new Error("frames and durations must match");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fd-reel-"));
  try {
    const args: string[] = ["-y", "-hide_banner", "-loglevel", "error"];
    for (const [i, f] of frames.entries()) {
      const p = path.join(dir, `f${i}.png`);
      await fs.writeFile(p, f);
      args.push("-loop", "1", "-t", String(durations[i] + FADE), "-i", p);
    }
    let audioIndex = frames.length;
    if (audio) {
      const a = path.join(dir, "audio");
      await fs.writeFile(a, audio);
      args.push("-i", a);
    } else {
      args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100");
    }
    const filters: string[] = [];
    frames.forEach((_, i) => {
      const d = Math.round((durations[i] + FADE) * FPS);
      filters.push(
        `[${i}:v]scale=1188:2112,zoompan=z='min(zoom+0.0007,1.08)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${d}:s=1080x1920:fps=${FPS},format=yuv420p,setsar=1[v${i}]`,
      );
    });
    let last = "v0";
    let offset = 0;
    for (let i = 1; i < frames.length; i++) {
      offset += durations[i - 1];
      const out = `x${i}`;
      filters.push(`[${last}][v${i}]xfade=transition=fade:duration=${FADE}:offset=${offset.toFixed(3)}[${out}]`);
      last = out;
    }
    const total = durations.reduce((a, b) => a + b, 0) + FADE;
    const outFile = path.join(dir, "reel.mp4");
    args.push(
      "-filter_complex", filters.join(";"),
      "-map", `[${last}]`, "-map", `${audioIndex}:a`,
      "-t", total.toFixed(3),
      "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(FPS),
      "-c:a", "aac", "-b:a", "128k", "-ar", "44100",
      "-movflags", "+faststart", outFile,
    );
    await run("ffmpeg", args, { maxBuffer: 10 * 1024 * 1024 });
    return await fs.readFile(outFile);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
