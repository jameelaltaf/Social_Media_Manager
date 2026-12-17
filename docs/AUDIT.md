# Firas Digital – AI Instagram Growth Manager: Initial Audit

Date: 2026-12-17. Read-only inspection; nothing was changed or published.

## 1. Existing project
- Repository `jameelaltaf/adminngstudio` holds only a one-line `README.md` (one commit).
- No code, dependencies, `.mcp.json`, or project-level MCP configuration. This is a new build.

## 2. Reference / brand assets
- No reference folder in the repository.
- Google Drive folder **"Firas Digital"** (shared by another user) contains only a candidate's design-test
  files: `Yashika_keyvisual_StudioNoor.png`, `Yashika_keyvisual_Willow&Wren.png` and two matching MP4s.
  These are **not** Firas Digital logos or brand guidelines.
- A file called `logo with white background` exists, owned by another account, in an unrelated folder; its brand is unconfirmed.
- **The original Firas Digital logo, typography and colour palette have not been found.**

## 3. Connected MCP servers (relevant ones)
| Server | What it can actually do for this project |
|---|---|
| **Meta_ABR** (Meta Ads MCP, official) | Lists ad accounts; lists IG accounts linked to an ad account; lists *advertisable* IG media; boosts IG posts; ad insights. |
| Higgsfield | Image generation, video generation (real MP4 files), audio/voice. Uses credits. |
| Canva | Design creation, brand kits, image generation, video, export. |
| Adobe (Express/Firefly) | HTML→Express designs, fonts, image edits, video resize/quick-cut. |
| Google Drive / Sheets | Read brand assets; existing "Design & Video Content Tracker" sheet. |
| Neon | Serverless Postgres (persistent database). |
| Railway / Vercel | Hosting for backend and dashboard. |

### Instagram accounts found (via Meta_ABR, ad account "Firas Digital" 1067526712645858)
- `@digitalfiras` (IG id 17841449560666825, Page 1414584941732718)
- `@firasdigital_dental` (IG id 17841423846852472, Page 1610947328757553)

## 4. Critical gap: there is no Instagram *publishing* MCP server
The only Meta integration is the **Ads** MCP. Its tool list has **no** tools to:
- create or publish organic feed posts, carousels, Reels or Stories (Content Publishing API);
- read organic account insights (followers, reach, profile visits, saves, shares, Reel plays).

So acceptance criteria 2, 9, 10 and 11 **cannot be met with the current connectors.** Boosting a post
is a paid ad, not organic publishing, and would not be used as a substitute.

### Official route that closes the gap
Meta's **Instagram Graph API** (official, token-based, no passwords or scraping):
- Publishing: `POST /{ig-user-id}/media` (container) → `POST /{ig-user-id}/media_publish`; carousels via child
  containers; Reels via `media_type=REELS`. Media must be at a **public HTTPS URL**.
- Insights: `GET /{ig-user-id}?fields=followers_count,media_count`, `/{ig-user-id}/insights`, `/{media-id}/insights`.
- Needs: a Meta developer app, the IG account as a Business/Creator account linked to its Page, permissions
  `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights`, `pages_show_list`,
  `pages_read_engagement`, and a long-lived token stored only as a server secret.
- Network: `graph.facebook.com` is **not** on this cloud session's allowlist yet.

## 5. Other constraints found
- MCP tools (Higgsfield, Canva, Meta) can only be called by Claude in a session, not by a deployed web
  server. Design consequence: the dashboard/backend owns data and the approval gate; Claude Code agent runs
  (manual or scheduled) do research/creative generation and write results into the backend via its API.
- Competitor research: the Meta Ad Library tool (`ads_library_search`) is an authorised source for competitor
  ads; web search is available. No private competitor analytics are available and none will be invented.
