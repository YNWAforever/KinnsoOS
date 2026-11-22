# Building the West Kowloon and Taipei walks

A traveller reading a destination article should be able to put the phone away, reach the next stop, and pick up where they left off. A creator supplies the route and directions. A shop owner maintains the facts for the branch at a particular stop.

| Release | Product change | Acceptance in both markets |
| --- | --- | --- |
| 1 · Follow a walk | Open a three-stop walk from Destinations in Kinnso OS, save it on this browser, and check off stops in any order. Resume from Destinations. A matching published article can also show the walk. | A fresh browser can read all directions. A returning browser restores the same stops after refresh. Removing a walk clears its progress. Each market keeps its own route. |
| 2 · Create the walk | In the existing creator guide editor, enter three stop names from the creator’s own article, add an entrance or wayfinding note, and preview the sequence on a phone. Bind the article card to the resulting published guide version. | Draft edits remain private. A published revision supplies the stop names, order, descriptions and creator credit displayed on the article. An unchanged stop retains its visit mark across a reorder. An unpublished or withdrawn revision cannot supply a new public card. |
| 3 · Maintain a shop stop | Let an authorised shop operator select their existing branch, update a visitor-facing detail and preview it at the linked route stop. Keep the creator’s walking directions separately editable. | The change appears on the linked branch only. Another branch’s operator cannot change it. An unresolved or expired availability update shows no availability claim. |
| 4 · Take a walk into a trip | Connect device-saved walks to the existing authenticated trip adoption flow. Show the destination trip and selected stops for confirmation. | Cancelling sign-in preserves the walk. Retrying adoption creates one copy. The traveller can edit that copy while the published route retains its credit and version. |

## Development and release checks

Build traveller, creator and shop features in `apps/journeys` and deploy its preview to the Vercel project `kinnso-os`. The editorial app in `apps/web` shares the walk data and controls. Browser saves are scoped to the origin on which the traveller saved them. Use the same mobile acceptance scenario in West Kowloon and Xinyi before shipping the next change. Test a fresh browser, a return visit, and a missing data source. Release each market behind its existing article pilot flag.

The first increment stores a walk and its visit marks in browser storage. Its source is the reviewed three-stop pilot configuration. For public rollout, verify the exact article and the published guide in each market and review the content with its creator. The Taipei transport article is a candidate pending editorial approval. The preview review pages can exercise the interaction while article publication is pending.

Measure first device saves per 1,000 eligible article sessions, followed by returns to a saved walk. Instrument only through the existing consented analytics path. Treat a checked stop as a traveller’s own progress. A verified shop visit or redemption requires a separate merchant event. For the creator and owner releases, measure time to first published route and time to first verified branch update respectively.
