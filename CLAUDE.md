# Firas Digital – AI Instagram Growth Manager

Backend (Express + Postgres) owns all data and the approval gate. Frontend is a Vite/React dashboard in `web/`.

## Non-negotiable rules for any Claude session working on this project
- Never publish, approve or schedule. Only a signed-in human can, from the dashboard. Agent tokens (`fdat_…`) are refused by the server for those actions — do not try to work around it.
- Instagram access is only through Meta's official Graph API in `server/services/instagram/graph.ts`. No passwords, cookies, private APIs or scraping.
- Never print, log or commit tokens or secrets. Credentials live in environment variables only.
- Research must cite public source URLs. Never invent competitor statistics or claim private analytics.
- Never invent metrics. If Meta does not return a metric, it is "unavailable", not zero.
- Never invent treatment benefits, medical statistics or testimonials. No guarantees of patients or revenue. Treatment-related claims are flagged for clinician review.
- A Reel storyboard is not a video. Only say a video exists when an actual file is attached.

## Working with the API from Claude Code
Use `npm run agent -- <METHOD> /api/<path> [json|@file]` with `FD_API_URL` and `FD_AGENT_TOKEN` set. Record MCP-based work with `POST /api/agents/runs/external` so it appears in the AI Agents panel.

## Commands
- `npm run dev` — server (tsx watch) + Vite dev server
- `npm test` — vitest (needs `TEST_DATABASE_URL`, see `tests/setup.ts`)
- `npm run typecheck`, `npm run build`
