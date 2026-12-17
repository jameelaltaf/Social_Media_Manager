---
description: No-hosting mode. Rework posts marked "Changes requested" in the Google Sheet
---
Rework requested changes for @firasdigital_dental in no-hosting mode (see `docs/NO_HOSTING.md`).

Sheet: `1StHGa6zDXZ9xY-B7tOr9RCobdkF-CSeUMhy1yuljQis`, tab `Posts`.

1. Read `'Posts'!A:Q` and find rows whose Status (column O) is `Changes requested`. The requested changes are in *Notes* (column Q).
2. Make the changes in the same row (and the same Canva design, so the link stays the same). Keep the person's note and add one line saying what you changed.
3. Apply the same claim rules as `/sheet-plan`. If the change adds a treatment-related claim, set *Treatment claim* `Yes` and *Clinician check* `Pending`.
4. Set Status back to `Ready for review`. Never set Approved, Scheduled in Meta or Posted.
5. Report which Post IDs you changed and how.

$ARGUMENTS
