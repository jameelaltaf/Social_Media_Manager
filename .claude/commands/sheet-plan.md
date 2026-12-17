---
description: No-hosting mode, Tuesday/Wednesday. Plan next week's 5 posts into the Google Sheet with Canva designs
---
Plan next week's Instagram posts for @firasdigital_dental in no-hosting mode (see `docs/NO_HOSTING.md`).

Sheet: `1StHGa6zDXZ9xY-B7tOr9RCobdkF-CSeUMhy1yuljQis`, tab `Posts`
(columns A–Q: Post ID | Week of | Planned date | Format | Content pillar | Hook (first line) | Caption | Hashtags | Call to action | Media | Media link | Treatment claim | Clinician check | Sources | Status | Posted on | Notes).

1. Read `'Posts'!A:Q`, `'Research'!A:G` and `'Results'!A:L`. Learn from posted results only where Meta numbers are filled in; ignore blanks. If the `EXAMPLE` row is still there, leave it for the person to delete.
2. Plan 5 posts for the week starting next Monday: Mon Reel, Tue carousel, Wed single image, Thu carousel, Fri Reel. Audience: dental and aesthetics clinic owners. Tone: professional, educational, conversion-focused.
3. For each post, append a row: Post ID `YYYY-Www-N` (ISO week, N = 1–5), Week of = that Monday, Planned date, Format, pillar, hook, caption, up to 30 hashtags, CTA, Sources (Research URLs used; also put the Post ID in that Research row's *Used in post*). Write dates as `yyyy-mm-dd`.
4. Media:
   - Carousels and single images: design in Canva (check `list-brand-kits` first; the brand is provisional until the original assets arrive), put the Canva link in *Media link*, set *Media* to `Canva design ready`.
   - Reels: prefer a motion-graphics Reel built from a template in `motion/reels/` (see `motion/README.md`: chaptered story, UI cards, word-by-word captions; write the voiceover script, and sync it once the person records it). For quick text-only Reels, use a format from the Research tab ("this vs that", POV, recap, skit, case study) with the hook in the first 1–2 seconds. Render a text-and-motion MP4 with `npm run reel -- spec.json out.mp4` (spec: `{"scenes":[{"text":"…","seconds":2.6}]}`), check a frame, upload it to the Drive folder `Firas Digital – Instagram Reels` (ID `1-_YZkSbOe8C-60bY9zg4KGN7hM4mqZtL`), link it in *Media link* and set *Media* to `Video file ready`. Videos are silent: note that the person adds a sound in the Instagram app. Also put a short filmable version in *Notes*. Don't use Higgsfield unless the person asks.
   - If a post needs real clinic footage or photos, set `Needs photo or video from clinic`.
5. Claims: no invented statistics, treatment benefits or testimonials; no guaranteed patients or revenue. Any treatment-related claim: *Treatment claim* `Yes`, *Clinician check* `Pending`. Otherwise `No` and `Not needed`.
6. Status: `Ready for review` when finished, `Draft` if anything is missing (say what in *Notes*). Never set Approved, Scheduled in Meta or Posted.
7. Verify with `get_values`, then report the 5 posts (date, format, hook) and anything that needs the person or a clinician.

$ARGUMENTS
