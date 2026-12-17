/**
 * Measures public Instagram professional accounts through the official Business Discovery endpoint.
 *
 *   npm run scan -- accounts.csv out.json [--media 25]
 *
 * accounts.csv: username,group,market   (header row optional; group e.g. "agency" or "dental creator")
 * Needs: IG_USER_ID (our own professional account) and access to graph.facebook.com with a Meta token.
 * In a Claude Code cloud session the token is a network secret that the proxy adds to requests, so
 * META_ACCESS_TOKEN may be any placeholder there. The token is never printed or written to disk.
 * Meta limits calls per hour, so requests are paced; accounts that fail are reported with Meta's error.
 */
import fs from "node:fs/promises";
import { InstagramGraph, MetaApiError } from "../services/instagram/graph.js";
import { scanAccount, type AccountMetrics } from "../services/research/accountScan.js";

const args = process.argv.slice(2);
const [inPath, outPath] = args;
const mediaLimit = Number(args[args.indexOf("--media") + 1] || 25) || 25;
const PACE_MS = Number(process.env.SCAN_PACE_MS ?? 1500);

async function main() {
  if (!inPath || !outPath) throw new Error("usage: npm run scan -- accounts.csv out.json [--media 25]");
  const igUserId = process.env.IG_USER_ID;
  if (!igUserId) throw new Error("IG_USER_ID is not set (our own Instagram professional account ID)");
  const graph = new InstagramGraph({
    host: process.env.META_GRAPH_HOST ?? "graph.facebook.com",
    version: process.env.META_GRAPH_VERSION ?? "v23.0",
    token: process.env.META_ACCESS_TOKEN || "injected-by-proxy",
  });
  const rows = (await fs.readFile(inPath, "utf8"))
    .split(/\r?\n/)
    .map((l) => l.split(",").map((c) => c.trim()))
    .filter((c) => c[0] && c[0].toLowerCase() !== "username")
    .map(([username, group = "", market = ""]) => ({ username: username.replace(/^@/, ""), group, market }));
  const results: (AccountMetrics & { group: string; market: string })[] = [];
  const failures: { username: string; group: string; market: string; error: string }[] = [];
  for (const [n, r] of rows.entries()) {
    try {
      const { business_discovery: bd } = await graph.businessDiscovery(igUserId, r.username, mediaLimit);
      results.push({ ...scanAccount(bd, bd.media?.data ?? []), group: r.group, market: r.market });
      console.log(`${n + 1}/${rows.length} ok   @${r.username}`);
    } catch (e) {
      const msg = e instanceof MetaApiError ? `${e.message}${e.meta.code ? ` (code ${e.meta.code})` : ""}` : (e as Error).message;
      failures.push({ ...r, error: msg });
      console.log(`${n + 1}/${rows.length} fail @${r.username}: ${msg}`);
      if (e instanceof MetaApiError && [4, 17, 32, 613].includes(e.meta.code ?? -1)) {
        console.log("Meta rate limit reached: stopping early. Re-run later with the remaining accounts.");
        break;
      }
    }
    await new Promise((res) => setTimeout(res, PACE_MS));
  }
  const out = { scannedAt: new Date().toISOString(), mediaPerAccount: mediaLimit, accounts: results, failures };
  await fs.writeFile(outPath, JSON.stringify(out, null, 1));
  console.log(`done: ${results.length} measured, ${failures.length} failed -> ${outPath}`);
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
