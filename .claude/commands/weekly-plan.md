---
description: Tuesday/Wednesday — plan and draft next week's posts as pending-approval items
---
Plan next week's Instagram content for @firasdigital_dental.

1. Read context: `GET /api/settings` (content_targets, posting, content_preferences), `GET /api/strategies`, recent `GET /api/research/notes`, last `GET /api/reports`.
2. Draft posts across the 10 pillars to roughly meet the weekly targets (targets, not quotas). For each: `POST /api/content` with title, pillar, format, audience, hook, caption, cta, hashtags (≤30), slides (carousel/image) or storyboard with generationPrompts (Reel), and suggestedPublishAt in the posting timezone.
3. Then `POST /api/content/<id>/render` to produce the image/carousel/motion Reel from the brand templates.
4. Copy rules: professional, educational, conversion-focused; no guaranteed patients or revenue; no invented statistics, treatment benefits or testimonials.
5. Everything stays PENDING_APPROVAL. Record the run (agent `content_strategist`).

$ARGUMENTS
