---
description: No-hosting mode, Monday. Competitor and trend research logged to the Google Sheet (sourced findings only)
---
Run the weekly research for @firasdigital_dental in no-hosting mode (see `docs/NO_HOSTING.md`).

Sheet: `1StHGa6zDXZ9xY-B7tOr9RCobdkF-CSeUMhy1yuljQis`, tab `Research` (columns: Date | Type | Title | Finding | Source URL | Market | Used in post).

1. Read the existing rows with `get_values` on `'Research'!A:G` so you don't repeat findings.
2. Research dental and aesthetics clinic marketing: competitor agencies' public Instagram content, platform changes, and trends in Canada, the US, the UK, the UAE and Australia. Use web search and, where available, the Meta Ad Library (`ads_library_search`). Public information only.
3. Append one row per finding with `append_values`. Date is today as `yyyy-mm-dd`. Type is one of Trend, Competitor content, Observation, Opportunity, Pain point. Source URL is a page you actually read. If the page could only be seen through web-search excerpts (this session's network may block direct page fetches), end the Finding with "Checked via search excerpt; page not opened directly." Leave *Used in post* blank.
4. Never state follower counts, engagement rates or ad spend unless the source shows them. Never estimate them.
5. Report how many rows you added and the three findings most useful for next week's posts.

$ARGUMENTS
