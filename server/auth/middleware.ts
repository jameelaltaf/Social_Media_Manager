import type { NextFunction, Request, Response } from "express";
import { actorFromApiToken, actorFromSession } from "./users.js";
import type { Actor, Capability } from "../lib/actor.js";
import { can } from "../lib/actor.js";
import { forbidden, unauthorized } from "../lib/errors.js";

export const SESSION_COOKIE = "fd_session";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      actor?: Actor;
    }
  }
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.header("authorization");
    if (header?.startsWith("Bearer fdat_")) {
      req.actor = (await actorFromApiToken(header.slice(7))) ?? undefined;
    } else {
      const token = req.cookies?.[SESSION_COOKIE];
      if (token) {
        req.actor = (await actorFromSession(token)) ?? undefined;
        // CSRF defence for cookie-authenticated writes: require the dashboard header (SameSite=Strict also applies).
        if (req.actor && !["GET", "HEAD", "OPTIONS"].includes(req.method) && req.header("x-fd-client") !== "dashboard") {
          return next(forbidden("Missing client header"));
        }
      }
    }
    next();
  } catch (e) {
    next(e);
  }
}

export function requireActor(req: Request): Actor {
  if (!req.actor) throw unauthorized();
  return req.actor;
}

export function requireCap(req: Request, cap: Capability): Actor {
  const a = requireActor(req);
  if (!can(a, cap)) throw forbidden(`Requires permission: ${cap}`);
  return a;
}
