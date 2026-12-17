# No-hosting mode (current)

The Render deploy is on hold. Until it goes ahead, nothing is hosted and nothing posts automatically.
Claude Code sessions prepare the content and a person publishes it with Meta's own free tools.

## The pieces
| What | Where |
|---|---|
| Content plan, research log, results | Google Sheet **Firas Digital – Instagram content plan (@firasdigital_dental)**, ID `1StHGa6zDXZ9xY-B7tOr9RCobdkF-CSeUMhy1yuljQis` |
| Images and carousels | Canva (designs linked from the sheet's *Media link* column) |
| Reels | Text-and-motion MP4s rendered with `npm run reel`, stored in the Drive folder *Firas Digital – Instagram Reels* (ID `1-_YZkSbOe8C-60bY9zg4KGN7hM4mqZtL`). Silent: the person adds a sound in the Instagram app. |
| Scheduling and publishing | Meta Business Suite → Planner (business.facebook.com), done by a person |
| Stats | Meta Business Suite → Insights, copied by a person into the sheet's *Results* tab |

Sheet tabs: **How to use** (instructions and status meanings), **Posts**, **Research**, **Results**.

## Weekly rhythm (America/Toronto)
| When | Who | What | Playbook |
|---|---|---|---|
| Monday | Claude | Competitor and trend research, every finding with a public source URL | `/sheet-research` |
| Tuesday–Wednesday | Claude | Next week's 5 posts (Mon Reel, Tue carousel, Wed single image, Thu carousel, Fri Reel) | `/sheet-plan` |
| Thursday–Friday | Person | Review, set *Approved* or *Changes requested*, schedule approved posts in Meta Business Suite | — |
| Any time | Claude | Rework posts marked *Changes requested* | `/sheet-revise` |

## Rules (same as the hosted app)
- Claude writes only *Draft* or *Ready for review* in the Status column. *Approved*, *Scheduled in Meta* and *Posted* are set by a person. Claude never publishes.
- Posts with treatment-related claims get *Treatment claim = Yes* and *Clinician check = Pending*. They are not ready until a clinician approves them.
- No invented statistics, treatment benefits, testimonials or competitor numbers. No guaranteed patients or revenue.
- Claude never writes numbers into *Results*. Blank there means Meta did not show the number, not zero.
- A Reel storyboard is not a video. *Media* says *Video file ready* only when a real file is linked.
- The brand stays provisional until the original Firas Digital logo and brand assets are shared.

## Moving to hosting later
Nothing in the backend was removed. The Neon database `firas_ig` (project `shiny-night-83301200`, branch `br-sweet-king-aqwj0uqb`) exists and is empty.
Deploy with `render.yaml` as described in the README; the app applies the schema on first start.
