# Guest trip starter design

**Status:** approved with review decisions  
**Date:** 2026-12-18  
**Baseline:** published main 2877adfa40023cf366ec72f7328baf3499c09873  
**Selected approach:** Approach 1, guest-first private trip planning

## 1. Intent

Let a traveller turn a reviewed Kinnso starter route into a personal itinerary without becoming a creator or signing in.

Today every public starter card leads to the creator guide editor. A traveller who finds Nara, Kuala Lumpur, West Kowloon, Ueno or Siam therefore has no direct way to review the route, edit it and save it privately.

The existing Plan with Studio flow can already build and save a manual device draft. This design adds a reviewed starter entry to that flow while keeping guide creation available for creators.

## 2. Goals

1. Add a guest-accessible Plan my trip action beside the existing creator action on every currently eligible starter card.
2. Show a reviewed, localized preview before any browser storage write.
3. Preserve reviewed attraction names, order and original article attribution in the preview.
4. Show reviewed transport directions separately from attractions when a recipe explicitly provides them.
5. Let the traveller edit the preview and save only after explicit confirmation and a fresh source check.
6. Reopen, edit and delete the saved copy through the existing device-draft tools.
7. Keep the existing creator guide action and all current public URLs working.

## 3. Non-goals

- No new public page, sitemap entry, robots rule, canonical or hreflang change.
- No new starter recipe, published guide, creator account or editorial identity.
- No account trip, automatic import, guide publication, booking action or payment.
- No MCP, catalogue, skill or hosted database change in this stage.
- No v2 event, new analytics event, raw itinerary content, prompt, search term or visitor identifier.
- No change to Kinnso.ai, Remix, signup, the closed pilot or SEO migration.
- No production promotion. Development stays on this isolated branch until separate review and release approval.

## 4. Approaches

### Approach 1: Reviewed preview into the existing device draft

The public card links to the existing localized Plan with Studio screen with a bounded starter reference. The server validates the recipe and renders a preview. Confirmation rechecks the source, then creates one ordinary manual device draft containing only traveller-editable text. Existing storage, recovery, editing and deletion remain responsible for the saved copy.

### Approach 2: Save a new starter-linked trip record

The saved record would retain starter key, attraction IDs, source version and route metadata. That would make later refresh easier, but it requires a new persisted shape and broader recovery rules before the first traveller can save anything.

### Approach 3: Require creator sign-in

The current guide handoff would remain the only action. This does not solve the approved traveller-planning need.

### Selection

Approach 1 is selected. Persist the traveller's confirmed text, not a live binding to the starter.

## 5. Owner decisions

1. Recheck the article and attractions when the preview opens and again when the traveller confirms. If the source no longer matches the preview, keep the edited text on screen, save nothing, and say that the route needs review. A failed recheck also saves nothing.
2. Do not infer directions from a route title. Add an optional reviewed directions list only to recipes that need one. Nara lists 近鉄奈良駅, 大和西大寺駅 and 西ノ京駅. The other eight recipes have no directions.
3. Show the article credit in the preview and place it at the start of the traveller's editable note when saving. It counts toward the existing 4,000-character note limit and can later be edited or removed. The city remains visible in the preview only. It is not written into the saved trip.
4. After saving, the existing editor limits remain unchanged: 50 stops in a day, 200 stops in total and 30 days. The first confirmation uses the existing manual-draft save limits, including 20 stops in a day.

## 6. Traveller experience

Each eligible starter card shows two actions:

- Plan my trip, available to every visitor.
- Create a private guide, preserving the current creator sign-in and draft behavior.

Plan my trip opens /en/workroom/plan or /zh-HK/workroom/plan, following the existing account-language rule, with starter and lang. Japanese recipes use the English planner URL and lang=ja. The route text stays in the recipe language.

For Nara, the first preview shows:

- Title: 興福寺 → 近鉄奈良駅 → 大和西大寺駅 → 西ノ京駅 → 薬師寺
- Day title: 1日目
- Reviewed stops, in order and linked to their active Places: 興福寺, 薬師寺
- Directions, separate and unsaved: 近鉄奈良駅, 大和西大寺駅, 西ノ京駅
- Source: the original Kinnso article, labelled 出典
- City: the reviewed Japanese city name
- Notice: opening the page saves nothing

The preview starts with no date and the traveller's current time zone. The traveller may edit the title, day title, stop names, order and note, and choose a date. Directions stay outside the saved stops unless the traveller explicitly adds them.

Confirmation sends only the starter key, recipe locale and a source digest. It does not send the itinerary or note. When the digest still matches, the browser saves the edited text locally. When it does not match, or the check cannot be completed, the browser saves nothing and leaves the edited text in place.

The initial note is:

`	ext
出典: {article title}
{article url}
`

A personal note is appended after one blank line. The same shape uses Source, 資料來源 or 資料來源 for English, Hong Kong Chinese and Taiwan Chinese. Day titles are Day 1, 第 1 天, 第 1 天 and 1日目 in that locale order.

If the preview cannot be resolved, the planner explains that the route is unavailable and offers the existing empty manual plan. It does not display or save the stale route. A previously saved copy remains editable text and is not rewritten when a source is later withdrawn.

## 7. Validation and storage rules

- Resolve the starter through the existing starter inventory. Require the exact key, recipe locale, active archive edition, original canonical article, one shared city and every ordered stop active.
- Treat lang as the recipe locale. Reject a key and locale combination that does not resolve.
- Build the preview on the server. The browser receives display text, public links and a digest, not a hidden draft ready for storage.
- Directions come only from the optional reviewed list. They are visible context and are excluded from the initial stops.
- The initial draft contains the route title, one day and the reviewed stop titles in order.
- The saved record uses the existing manual device-draft shape. It does not gain a starter ID, Place ID list, guide authorship source, destination ID or trip-intent context.
- Opening or reloading never writes. A withdrawn article, inactive Place, locale mismatch or unavailable inventory prevents a new preview and save.

## 8. Boundaries left to implementation

- The exact card wording, provided the two actions and the no-save notice remain clear.
- The preview layout, provided directions and reviewed stops are visibly separate.
- The component seam used to reach the existing planner, provided no new public URL is created and the current storage API remains the only write.
- Test placement and fixtures, provided they use the existing disposable test boundaries.

## 9. Release gates

1. Owner has approved this design and the review decisions.
2. Implementation is planned and reviewed separately on this isolated branch.
3. Tests cover all nine current recipes, Nara directions, digest mismatch, confirmation, reload, edit, deletion and unchanged creator behavior.
4. The 415-path sitemap, robots, canonical, hreflang, signup-disabled, pilot-closed and v2-off checks remain unchanged.
5. Production promotion remains a separate decision after the discovery-wave gate. This design authorizes no merge or deployment.

## 10. Acceptance

- A guest can open any eligible recipe, inspect its reviewed stops and source, edit the itinerary and save nothing until confirmation succeeds.
- Nara saves 興福寺 and 薬師寺 when accepted unchanged. Its three stations remain directions unless the traveller explicitly adds them.
- A saved trip survives reload and can be edited or deleted without an account.
- A changed or unavailable source produces no write and preserves the text already typed.
- Existing guide links, manual planning, device recovery, booking request behavior and public indexing behavior remain unchanged.
