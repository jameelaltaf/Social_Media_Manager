# Social_Media_Manager

**Firas Digital – AI Instagram Growth Manager** for the *Dental & Aesthetics Growth* page (@firasdigital_dental).
*We Grow Dental Practices. You Create Smiles.*

> **Current mode: no hosting.** The app isn't deployed yet. Claude Code prepares posts in a Google Sheet and a person publishes them through Meta Business Suite. See [`docs/NO_HOSTING.md`](docs/NO_HOSTING.md).

It runs the weekly loop **research → strategy → content creation → creative preview → approval → publishing → analytics**.
It does this with six AI agents and a dashboard. Nothing reaches Instagram without an explicit human approval of the exact post.

## What's in the box
| Area | Where |
|---|---|
| Dashboard sections A–H: Overview, Content Calendar (month/week, drag-and-drop), Approval Center, Content Studio, Competitor Research, Analytics, AI Agents, Settings | `web/` (Vite + React + Recharts) |
| API, auth, roles, audit log | `server/routes/api.ts`, `server/auth/`, `server/services/audit.ts` |
| Approval gate & publisher | `server/services/approval.ts`, `server/services/publisher.ts` |
| Instagram Graph API client (official API only) | `server/services/instagram/graph.ts` |
| Insights sync & reports (real Meta data only) | `server/services/insights.ts`, `server/services/reports.ts` |
| Agents (Claude API, structured outputs, web search) | `server/services/agents/`, `server/services/ai/claude.ts` |
| Creative rendering: carousel/image JPEGs, motion Reels (ffmpeg) | `server/services/render/` |
| Claim & clinical safety checks | `server/services/safety.ts` |
| Weekly automation schedule | `server/services/scheduler.ts` |
| Claude Code playbooks (MCP research, Higgsfield video) | `.claude/commands/`, `CLAUDE.md` |
| Postgres schema | `server/db/migrations/001_init.sql` |
| Tests (approval gate, duplicate prevention, tampering, insights, API auth) | `tests/` |

## How approval works
- New content always starts as **PENDING_APPROVAL**. The actions are Approve & Publish, Approve & Schedule, Request Changes, Reject and Save as Draft.
- An approval is bound to a SHA-256 **content hash**. The hash covers the account (IG user ID), format, the exact publish caption (caption plus hashtags), and the ordered media files, each by its own SHA-256. The approver's screen sends the hash and revision it showed. The server refuses the approval if anything differs.
- **Any change after approval** cancels it: caption, hashtags, media, account or scheduled date. The item must be approved again.
- Every file is re-hashed from disk just before publishing. A mismatch blocks the publish.
- Flagged claims must be acknowledged one by one. Treatment-related content needs a recorded **clinician review** of that exact version.
- Only signed-in owners and approvers can approve. Agent tokens and the scheduler can't. The scheduler only publishes items that have an *Approve & Schedule* approval whose time has come.
- **Duplicate prevention:** database unique indexes allow one successful publish per item and one in-flight attempt. The approval is consumed when publishing starts.
- An item is only marked PUBLISHED after Meta returns a media ID. The publisher stores the approving user, the timestamp, the media ID and the permalink.
- A failure records Meta's actual error. An ambiguous failure (a timeout during the final publish call) is marked **UNKNOWN** and can't be retried until *Check with Meta* reconciles it. This prevents double posting.
- `audit_log` is append-only: a database trigger rejects updates and deletes.

## Setup
### 1. Meta (Instagram Graph API)
1. @firasdigital_dental must be a Business or Creator account linked to its Facebook Page.
2. Create a Meta app (type *Business*) at developers.facebook.com. Add *Instagram Graph API* / *Facebook Login for Business*.
3. Generate a **long-lived** user or system-user token with these permissions: `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights`, `pages_show_list`, `pages_read_engagement`. A system-user token from Business Settings doesn't expire.
4. Store it as the `META_ACCESS_TOKEN` secret on the server. Never put it in the repo, in chat or in the dashboard. `IG_USER_ID` is `17841423846852472`.
5. Instagram downloads media from your server, so `PUBLIC_BASE_URL` must be the public **https** URL of the deployment.

### 2. Database (Neon)
Create a Neon project and copy its pooled connection string (with `sslmode=require`) into `DATABASE_URL`. Migrations run automatically on start.

### 3. App (Render)
The repo includes a Render Blueprint (`render.yaml`) and a `Dockerfile` with ffmpeg.
1. In Render, go to **New → Blueprint** and connect this GitHub repository and branch.
2. Render creates a **Starter** web service with a 5 GB disk at `/data`. Media files are kept there, and `SESSION_SECRET` is generated for you. The service must be always on, because the scheduler publishes due posts every 5 minutes and free instances sleep.
3. Enter the secrets when prompted. They are never stored in the repo:

| Variable | Notes |
|---|---|
| `DATABASE_URL` | Neon pooled connection string (`sslmode=require`) |
| `BOOTSTRAP_OWNER_EMAIL`, `BOOTSTRAP_OWNER_PASSWORD` | create the first owner on an empty database. Remove them after first sign-in. |
| `META_ACCESS_TOKEN` | long-lived Instagram Graph API token |
| `ANTHROPIC_API_KEY` | optional. Enables server-side agents. |

`PUBLIC_BASE_URL` defaults to Render's own `https://<service>.onrender.com` address. Set it only if you add a custom domain. Other hosts work too: build the Dockerfile, mount a persistent disk at `/data`, and set the variables in `.env.example`.

### 4. Users
Sign in as the owner. Then go to Settings → Users to add approvers, editors and viewers, and mark licensed clinicians as *clinical reviewers*. Create an **agent API token** for Claude Code sessions there too.

## Weekly automation (server timezone)
| When | Job |
|---|---|
| Mon 08:00 | Competitor research and the weekly performance report |
| Tue 08:00 | Growth strategy (month start) and next week's calendar |
| Wed 08:00 | Produce next week's items: copy, slides, Reel storyboards and motion renders |
| Thu 08:00 | Present for approval. Items are already pending; this logs the queue for the approver. |
| Every 5 min | Publish **only** items with a due *Approve & Schedule* approval |
| Daily 07:15 | Insights sync and publish-status checks |
| 1st of month 08:30 | Monthly report |

Server-side agents need `ANTHROPIC_API_KEY`. The model is `claude-opus-5-5` with server-side refusal fallback enabled. Some work needs MCP tools: Meta Ad Library research and Higgsfield AI video. For that, use the Claude Code commands `/research`, `/weekly-plan` and `/reel-video` with `FD_API_URL` and `FD_AGENT_TOKEN`.

## Video
The built-in Reel renderer produces a real MP4 (1080×1920, H.264). It's a motion-graphics edit of branded text frames, with silent audio unless you upload licensed audio. For filmed or AI-generated footage, the Creative Director writes a full storyboard with generation prompts. `/reel-video` turns that into clips with Higgsfield and imports them. The dashboard never presents a storyboard as a finished video.

## Brand
The original Firas Digital logo, colours and fonts have **not been supplied yet**. The renderer uses a provisional palette and Inter (OFL), and the dashboard shows this as provisional. When the brand files arrive, update Settings → Brand, upload the logo, and drop the brand fonts into `assets/fonts` (or set `BRAND_FONT_DIR`).

## Development
```bash
npm install
cp .env.example .env   # fill in local values
npm run dev            # API on :8080, dashboard on :5173
npm test               # needs TEST_DATABASE_URL (Postgres)
npm run typecheck && npm run build
```
