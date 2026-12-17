---
description: Monday competitor & trend research for Firas Digital (sourced findings only)
---
Run the Competitor Researcher workflow for the Firas Digital Instagram Growth Manager.

1. Read existing competitors and notes: `npm run agent -- GET /api/research/competitors` and `GET /api/research/notes`.
2. Research dental & aesthetics marketing agencies and industry trends for Canada, US, UK, UAE and Australia using web search and, where available, the Meta Ad Library (`ads_library_search` on the Meta MCP). Only public information.
3. For each competitor: `POST /api/research/competitors` with name, instagramHandle, website, market, positioning and `sources` (URLs you actually read).
4. For each finding: `POST /api/research/notes` with kind (trend | observation | opportunity | pain_point | competitor_content), title, body and at least one source URL. Do not state follower counts, engagement rates or ad spend unless the source shows them; never estimate them.
5. Record the run: `POST /api/agents/runs/external` with `{"agent":"competitor_researcher","task":"Weekly research","status":"SUCCEEDED","output":{"competitors":N,"notes":M}}` (or FAILED with the error).

$ARGUMENTS
