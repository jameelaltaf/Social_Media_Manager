---
description: Turn an approved-for-production Reel storyboard into a real video file (Higgsfield), then attach it for approval
---
Produce video for Reel content item $ARGUMENTS.

1. `npm run agent -- GET /api/content/<id>` and read `item.storyboard` (scenes, generationPrompts, musicDirection).
2. Generate clips with the Higgsfield MCP (`generate_video`, 9:16). Follow the storyboard; no real patients, no before/after imagery, no clinical outcome claims, no on-screen guarantees. Get the user's go-ahead on credit cost first.
3. If generation is unavailable or fails, stop and report that — do not describe a video as created. The storyboard and prompts remain the deliverable.
4. Import each finished file: `POST /api/media/import` `{"url":"https://…","source":"higgsfield","prompt":"…"}`. For a single final cut, attach it: `PATCH /api/content/<id>` `{"media":[{"mediaId":"<video id>","role":"video"},{"mediaId":"<cover id>","role":"cover"}]}`.
5. Attaching media resets approval: the item returns to the Approval Center for a human decision. Never approve or publish.
6. Record the run with `POST /api/agents/runs/external` (agent `creative_director`).
