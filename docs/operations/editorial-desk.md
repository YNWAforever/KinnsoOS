# Journeys editorial desk

Open [Editorial desk](https://kinnso-os.vercel.app/en/ops/editorial) or [文章編輯室](https://kinnso-os.vercel.app/zh-HK/ops/editorial) with an active Operations account. The desk is shared by the Operations team. Visitors, creators and merchants do not gain access from those roles. The two interface languages are independent of the seven article languages.

## Editing and review

1. Choose **Source library** to find a migrated article by title or ID. **Workspace** lists stories being edited. **New article** starts an original. Choose a stable category and ID before the first save. Use the same identity for translations.
2. Save a draft before leaving. Unsaved text remains in the editor's memory. Changing languages opens the exact edition or starts an empty translation alongside its source. Saving any edition leaves the public version unchanged.
3. Use blank lines between paragraphs and separate lines starting with `## ` or `### ` for headings. The draft is plain text. Editing an imported body can remove inline formatting or links in the changed sections. Metadata-only changes preserve the original article blocks. Check the preview and the original before publication.
4. Choose a photo or upload a supported image up to 4 MB. Enter the credit, evidence or source, licence and usage confirmation. Supply alternative text in each language. Images are re-encoded as JPEG and metadata is stripped. Use only photos whose terms permit this processing. A privately uploaded image becomes publicly accessible when attached to a live edition. Retire unused photos in the library. Live use blocks rights changes and retirement. Remove the photo from any current drafts before retirement.
5. AI suggestions require opt-in on each request. The displayed text, task and target language go to the configured external provider. Do not send personal or restricted material. Requests may incur charges. Use passages up to 6,000 characters. Each operator has 30 attempts per hour, including failed calls. Check dates, claims, links, names and attribution before applying a suggestion. Applying changes the form only.
6. Save the complete edition, submit it for review and preview it. Confirm publication manually. The same operator can complete both steps. The publication keeps its own immutable revision while new work continues. A stale save conflicts rather than overwriting a colleague. Copy your work before loading the current version.
7. Withdraw an edition to remove it from readers, search and eligible photo delivery. For a previously untouched import, open and save it first. Restoring a historical version creates a draft. Check the content and rights again before republishing.

## Release boundary

Migrations for photos, editorial history and AI usage are applied in timestamp order. Set the database `newsroom` runtime flag only after verification. Turning that database flag off freezes editorial writes, private asset operations and AI reservations. The app also has independent production settings.

- `KINNSO_NEWSROOM_ENABLED` opens the restricted desk and its write endpoints.
- `KINNSO_NEWSROOM_AI_ENABLED` permits opt-in requests to the existing configured provider.
- `KINNSO_EDITORIAL_RELEASES_ENABLED` reads only public versions, approved public photos and withdrawal records. Keep this enabled through a write freeze. Never deploy a reader that ignores existing withdrawals. If a rollback to an older reader is necessary, first reconcile all withdrawals and publication changes against that reader.

Public pages read the published revision only. Journeys originals use their own URL and remain excluded from search indexing. Imported stories keep the original Kinnso.ai canonical and holds. The metadata sync continues to update source eligibility without rewriting editorial versions. This release makes no changes to the legacy publishers, redirects or indexing. See the [offline SEO pilot](publisher-pilot.md) for the proposed cohorts and cutover checks.
