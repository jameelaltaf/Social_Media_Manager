/**
 * Minimal client for Meta's official Instagram Graph API (Instagram API with Facebook Login).
 * Only token-based official endpoints are used. The access token is sent in the Authorization header
 * and is never returned, logged or stored outside the server environment.
 */
import { config, redact } from "../../config.js";

export class MetaApiError extends Error {
  constructor(
    message: string,
    public httpStatus: number,
    public meta: { code?: number; subcode?: number; type?: string; fbtrace_id?: string; message?: string } = {},
    public endpoint = "",
  ) {
    super(message);
  }
  toJSON() {
    return { message: this.message, httpStatus: this.httpStatus, endpoint: this.endpoint, meta: this.meta };
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface GraphOptions {
  host?: string;
  version?: string;
  token?: string;
  fetchImpl?: FetchLike;
}

export class InstagramGraph {
  private host: string;
  private version: string;
  private token: string;
  private fetchImpl: FetchLike;

  constructor(opts: GraphOptions = {}) {
    // Standalone CLIs pass every option and must not need the full server config (database etc.).
    const c = opts.host && opts.version && opts.token !== undefined ? null : config();
    this.host = opts.host ?? c!.META_GRAPH_HOST;
    this.version = opts.version ?? c!.META_GRAPH_VERSION;
    this.token = opts.token ?? c!.META_ACCESS_TOKEN;
    this.fetchImpl = opts.fetchImpl ?? ((u, i) => fetch(u, i));
  }

  get configured() {
    return Boolean(this.token);
  }

  private async call<T>(method: "GET" | "POST", path: string, params: Record<string, string | undefined> = {}): Promise<T> {
    if (!this.token) throw new MetaApiError("Instagram is not connected: META_ACCESS_TOKEN is not set on the server", 0);
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined)) as Record<string, string>;
    const base = `https://${this.host}/${this.version}/${path.replace(/^\//, "")}`;
    const url = method === "GET" && Object.keys(clean).length ? `${base}?${new URLSearchParams(clean)}` : base;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        },
        body: method === "POST" ? new URLSearchParams(clean).toString() : undefined,
      });
    } catch (e) {
      throw new MetaApiError(redact(`Network error calling Meta: ${(e as Error).message}`), 0, {}, path);
    }
    const text = await res.text();
    let body: any;
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      throw new MetaApiError(redact(`Meta returned non-JSON (HTTP ${res.status})`), res.status, {}, path);
    }
    if (!res.ok || body.error) {
      const e = body.error ?? {};
      throw new MetaApiError(
        redact(e.error_user_msg || e.message || `Meta API error (HTTP ${res.status})`),
        res.status,
        { code: e.code, subcode: e.error_subcode, type: e.type, fbtrace_id: e.fbtrace_id, message: e.message && redact(e.message) },
        path,
      );
    }
    return body as T;
  }

  // ---- Account ----
  getAccount(igUserId: string) {
    return this.call<{
      id: string;
      username: string;
      name?: string;
      biography?: string;
      website?: string;
      followers_count?: number;
      follows_count?: number;
      media_count?: number;
      profile_picture_url?: string;
    }>("GET", igUserId, {
      fields: "id,username,name,biography,website,followers_count,follows_count,media_count,profile_picture_url",
    });
  }

  getPublishingLimit(igUserId: string) {
    return this.call<{ data: { quota_usage: number; config?: { quota_total: number; quota_duration: number } }[] }>(
      "GET",
      `${igUserId}/content_publishing_limit`,
      { fields: "quota_usage,config" },
    );
  }

  /** Raw insights request; callers decide which metrics to ask for. */
  insights(objectId: string, params: Record<string, string>) {
    return this.call<{ data: { name: string; period: string; values?: { value: any; end_time?: string }[]; total_value?: { value: any } }[] }>(
      "GET",
      `${objectId}/insights`,
      params,
    );
  }

  /**
   * Business Discovery: public profile data and recent posts of another Instagram professional account,
   * read through our own account (official endpoint; needs instagram_basic + pages_read_engagement).
   * Meta does not return views for other accounts' media, and like_count is missing when the owner hides likes.
   */
  businessDiscovery(igUserId: string, username: string, mediaLimit = 25) {
    const media = `media.limit(${Math.min(50, Math.max(1, mediaLimit))}){id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count}`;
    return this.call<{
      business_discovery: {
        id: string;
        username: string;
        name?: string;
        biography?: string;
        website?: string;
        followers_count?: number;
        media_count?: number;
        media?: {
          data: {
            id: string;
            caption?: string;
            media_type: string;
            media_product_type?: string;
            permalink?: string;
            timestamp: string;
            like_count?: number;
            comments_count?: number;
          }[];
        };
      };
    }>("GET", igUserId, {
      fields: `business_discovery.username(${username.replace(/[^A-Za-z0-9._]/g, "")}){username,name,biography,website,followers_count,media_count,${media}}`,
    });
  }

  listMedia(igUserId: string, limit = 50, after?: string) {
    return this.call<{
      data: {
        id: string;
        caption?: string;
        media_type: string;
        media_product_type?: string;
        permalink?: string;
        timestamp: string;
        like_count?: number;
        comments_count?: number;
        thumbnail_url?: string;
        media_url?: string;
      }[];
      paging?: { cursors?: { after?: string }; next?: string };
    }>("GET", `${igUserId}/media`, {
      fields: "id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count,thumbnail_url,media_url",
      limit: String(limit),
      after,
    });
  }

  getMedia(mediaId: string) {
    return this.call<{ id: string; permalink?: string; timestamp?: string; media_type?: string; media_product_type?: string }>(
      "GET",
      mediaId,
      { fields: "id,permalink,timestamp,media_type,media_product_type" },
    );
  }

  // ---- Publishing (container → publish) ----
  createImageContainer(igUserId: string, p: { imageUrl: string; caption?: string; isCarouselItem?: boolean; story?: boolean }) {
    return this.call<{ id: string }>("POST", `${igUserId}/media`, {
      image_url: p.imageUrl,
      caption: p.isCarouselItem || p.story ? undefined : p.caption,
      is_carousel_item: p.isCarouselItem ? "true" : undefined,
      media_type: p.story ? "STORIES" : undefined,
    });
  }

  createVideoContainer(
    igUserId: string,
    p: { videoUrl: string; caption?: string; kind: "REELS" | "CAROUSEL_VIDEO" | "STORIES"; coverUrl?: string; shareToFeed?: boolean },
  ) {
    return this.call<{ id: string }>("POST", `${igUserId}/media`, {
      media_type: p.kind === "CAROUSEL_VIDEO" ? "VIDEO" : p.kind,
      video_url: p.videoUrl,
      is_carousel_item: p.kind === "CAROUSEL_VIDEO" ? "true" : undefined,
      caption: p.kind === "REELS" ? p.caption : undefined,
      cover_url: p.kind === "REELS" ? p.coverUrl : undefined,
      share_to_feed: p.kind === "REELS" ? String(p.shareToFeed ?? true) : undefined,
    });
  }

  createCarouselContainer(igUserId: string, p: { children: string[]; caption: string }) {
    return this.call<{ id: string }>("POST", `${igUserId}/media`, {
      media_type: "CAROUSEL",
      children: p.children.join(","),
      caption: p.caption,
    });
  }

  getContainerStatus(containerId: string) {
    return this.call<{ id: string; status_code?: "EXPIRED" | "ERROR" | "FINISHED" | "IN_PROGRESS" | "PUBLISHED"; status?: string }>(
      "GET",
      containerId,
      { fields: "status_code,status" },
    );
  }

  publishContainer(igUserId: string, creationId: string) {
    return this.call<{ id: string }>("POST", `${igUserId}/media_publish`, { creation_id: creationId });
  }
}

let shared: InstagramGraph | null = null;
export function graph(): InstagramGraph {
  if (!shared) shared = new InstagramGraph();
  return shared;
}
export function setGraphForTests(g: InstagramGraph | null) {
  shared = g;
}
