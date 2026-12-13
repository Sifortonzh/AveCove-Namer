<img src="src/avecove_namer/web/namer-wordmark.svg" alt="Namer" width="176">

# AveCove Namer

Find a film or series, keep it on your shelf, and review cloud renames before applying them.

[Open Namer](https://namer.avecove.com/) · [简体中文](README.zh-CN.md) · [Release workflow](docs/releases.md) · [Changelog](CHANGELOG.md)

## Current release: 1.1.15

Batch renames can process up to three LitePan drives at once, and each drive still processes one directory at a time in queue order.

Work details link to the IMDb Parents Guide when TMDb provides a valid IMDb ID. The Witcher shows a user-provided vote snapshot; Namer does not scrape live votes.

Add a series to multiple custom collections at once after checking its current memberships. Expand Unassigned series at the bottom of Collections to find saved, unarchived series that are not in any collection.

Under Collections → Add collection, import a UTF-8 CSV or the first sheet of an XLSX (up to 300 works / 44 KiB). Include TMDb ID and type (movie / tv), with optional title and year. A TMDb movie or TV link can replace both ID and type. Preview validates the columns without searching TMDb or altering the shelf. Add missing TV members to Watching or Watch Later from the collection detail. Website appearance is selectable in the footer.

My Library separates TV, movies, and collections, with scoped filters and support for both TMDb and custom collections. Select a broadcaster logo on a series card or detail to filter the local TV shelf.

Season and full-series progress use separate gradient tile grids: vertical on the right for the season, horizontal at the bottom for the full series. Collection cards and details count members marked fully watched.

Arrival Radar verifies transfer notices and previews selected entries together. You can confirm more rename batches while one is running; confirmed batches run in order. Rename completion summaries show the TMDb season total when available. TMDb search results offer inline trailers and compact actions. Version Comparison explains existing labels, and Watch Recap exports a private aggregate-only PNG from local watch history.

The app footer links to the full changelog and uses [the Chinese release notes](src/avecove_namer/web/releases.json). Group small releases under a shared range using `fromVersion` and `version`; give major updates a separate entry.

- Series title logos use a translucent glass plate without recoloring the artwork.

- Series favorites use wider backdrop cards with visible action icons, season progress on the right and total progress at the bottom. Search is next to refresh.

- The wider home feature fits the entire backdrop. Series cards use the existing TMDb title logo when it loads and keep the title text as a fallback.

- Cinema home: one cohesive feature at a time, pending work, personal favorites and the intake log.
- Search and details: posters, title disambiguation, a shared details panel and persistent movie/series favorites. Returning from details leaves the search intact.
- Resources: browse folded drives, review a full-width selection, and generate a preview from the bottom bar. An indexed path must be verified before it can be queued from details.
- My Library: browse low-banner cards and search the current shelf filter by title or TMDb ID. Episode bookmarks and watch timelines keep their dedicated views.
- Persistent index: existing local snapshots plus journaled changes; use **Resources → Reconcile cache** for one category. This reads direct children only, not video contents or the full drive.

- The new cinema home combines recent library activity with shows you're watching. It uses TMDb imagery where available and keeps the Namer, TMDb and Favorite workflows separate from the featured cover.
- Intake distinguishes LitePan discovery, confirmed Namer operations, exact directory-index matches and the Drivemby refresh acknowledgement. The latter does not prove that the player has identified a title. Pending works can be added to the existing rename queue without moving or renaming them.

- Successful Namer changes update the local directory lookup immediately, without contacting the drives or TMDb. The daily snapshot still refreshes the existing library and does not reinstate old paths while its source catches up.

- Cloud lookup can match an unambiguous TMDb result by exact ID, even before its translated title is cached. The optional Drivemby timer sends incremental refreshes for explicitly mapped drives only.

- Rename results report the affected work paths, counts by operation and completion time.

- Namer shows TV and Movies by default. Variety and Anime load on expansion. The daily directory index also caches Simplified Chinese TMDb titles for tagged folders in bounded batches; queries still use local files.

- Series and season galleries rank up to five original-language posters. Favorite uses the top original-language poster; unlabelled and translated posters are not fallbacks.

- Movie Collection mode previews moving loose movies into original-title/year/TMDb-ID folders. Multiple versions keep their filenames and share a movie folder. Unclear matches, existing destinations and films with matching loose external subtitles stay put.

- Enter an optional end episode to read up to 12 episodes from one season and copy titles on separate lines. A range lookup never updates watch progress. Expanded Namer categories have a local folder-name filter that preserves selections.

- Bookmark individual episodes with 🔖 in the episode dialog. Favorite's episode filter includes saved episodes even after whole-series completion or archive. Opening a saved episode fetches its TMDb details without changing watch progress. Bookmarks persist on the same server, independently of whole-series Favorite and timeline records; toggle the same icon to remove one.

- Brief filenames use dotted source titles and years (`The.Odesse.2026`), without year parentheses. Common genres and regional classifications have distinct light/dark badge colors.
- Optional daily directory index: install the service and timer under `deploy/avecove-namer-directory-index.*`. At 03:15 Asia/Shanghai it atomically summarizes existing local LitePan/bridge directory records without cloud calls. Run the service once after installation. An installed index makes lookup local-only by default, including misses; timestamps describe a cached location, not current existence. Missing/corrupt indexes retain legacy lookup compatibility.

- Namer / TMDb / Favorite: folder-first identification for numeric movie filenames; copy a scraper-friendly original title and year. Favorite uses original-language genres, regional classification badges and original-language title logos when available.

## Three workspaces

| Workspace | Workflow |
| --- | --- |
| Namer | Expand selected LitePan directories, select across drives, identify, preview, explicitly confirm. Numeric movie children defer to the parent; uncertain identities stay skipped or reviewable. |
| TMDb | Find movies or shows; copy the original title, brief filename, tagged directory or ID. For shows, inspect seasons, episodes and source artwork. |
| Favorite | Independently track Favorite, Watching and Watch Later; record progress, personal stars and completion dates; archive without losing the timeline. |

Favorite metadata refreshes in bounded background batches. Source-language genres and logos use existing server-side TMDb credentials; missing or failed logos fall back to text. Existing cached data survives request failures and retries after five minutes. Classification badges always retain their region; color is not a universal age rating.

Watch records persist on the configured server and are shared by browsers accessing that same installation; pins are browser-local. This personal installation does not provide per-user shelf isolation. It does not sync a Trakt account, acquire media, or automatically apply rename plans.

## Features

- Liquid-glass navigation, search and batch controls, and dialogs follow the four existing scenes. Dense results and posters retain their original appearance; browsers without blur support or with reduced transparency enabled get solid panels.

- Dedicated series shelf and watch timeline, separated from TMDb search. Identification history collapses under TMDb; the sidebar brand shows service health with a compact status dot.

- Independent 📌 pins for Namer resource folders, TMDb results/shelf filters and identification lists. Stored in the current browser; no cross-device sync. Timeline pins get a separate group without changing completion dates. Personal ratings display their exact star count.

- Archive shelf entries with 📦 and restore them with ↩️ from the archive filter. Progress, stars and timelines remain intact, including entries previously hidden manually.

- TV search results include an independent Watch Later button. Queued series persist in My Series with a label and dedicated filter; no cloud acquisition or file changes.

- Whole-series completion automatically hides a series from My Series, retaining its timeline. A single-season completion does not hide it. Compact icon actions, purple vertical season progress at the right and blue horizontal cumulative progress below; TMDb link lives in the poster's episode dialog. Totals require TMDb data, and cumulative position assumes earlier seasons have been watched.

- **Series management:** enter S/E progress, open TMDb details, or hide a series from My Series after confirmation. All watch dates, stars, progress and timeline entries remain intact. Mark Favorite or Watching again to restore its display. Cloud files are never touched.

- **Watch timeline:** select ✅ Watched to record a whole series or a TMDb season, set its completion date and optionally give it 1–5 personal stars. Existing records remain intact; entries sort by completion date.

- **Mobile query layout:** titles and directory names use a full-width information row; actions wrap into a two-column grid, with an independent three-state row. Episode/source actions also reflow without squeezing text vertically.

- **Consistent watch marks:** 🌟 Favorite, 👀 Watching and ✅ Watched share one state renderer across search, details and saved cards. Inactive marks are muted; text, accessible labels and independent persisted flags remain available. Root-domain and legacy `/media-tools/` access reuse the same backend and LitePan settings.

- **TV facts:** query cards and source details show season/episode distributions, genres, TMDb series type and region-labeled content ratings. Specials stay separate; missing data is never presented as zero or all-ages. The first search match loads one summary request; other matches load on expansion, without image/episode traversal. Shelf cards reuse the same facts.

- **Completed-acquisition inbox:** a local `notify` command for skill/Hermes handoffs, durable version-aware deduplication, and one-click batch selection. No external agent or unattended rename is enabled.
- **Namer identity:** a compact clapperboard/N mark for the workspace and browser icon.

- **LitePan first:** browse only selected folders, select works across drives, preview a batch, then explicitly confirm changes. No full-drive scan is required.
- **Original-language naming:** consistent parent and child names, `{tmdb=...}` IDs, season names and source metadata. Movies, series, and movie collections are supported.
- **Review before mutation:** ambiguity and collisions stay reviewable; stale-source checks and rollback journals protect execution. Resolution variants are not automatically deleted.
- **TMDb workspace:** numeric S/E inputs, source-language episode details, image selection by season, and copyable episode titles.
- **My series:** Favorite, Watching, last queried episode, Watched dates, and a monthly timeline. Posters prefer original-language artwork, then textless artwork.
- **Focused UI:** a prominent cross-drive batch queue; acquisition notifications and LitePan/Vesta updates live in a collapsed auxiliary panel. Mobile layout and dark/light scenes are included. Scout integration has been retired.
- **Release visibility:** `/api/health` reports the software version, deployed Git revision, and active job count.

OpenList and Emby compatibility code remains for older installations. The current navigation is **Home / Resources / Search / Favorites**. Optional Drivemby and historical integrations must be configured separately.

## Quick start and tests

Python 3.10+; Node.js 22 is used for UI contract tests, not as an application server.

```sh
python3 -m pip install -e .
python3 -m unittest discover -s tests -v
node tests/test_web_ui.mjs
avecove-namer --help
avecove-namer-web --host 127.0.0.1 --port 8787
```

## Configuration

Credentials are read from protected server-side files. Set `AVECOVE_NAMER_BACKEND=litepan`, `AVECOVE_LITEPAN_ROOTS_FILE=/path/to/roots.json`, and `AVECOVE_TMDB_TOKEN_FILE=/path/to/tmdb.token` as applicable; see `webapp.Settings.from_env` and `deploy/` for the complete set. Do not commit runtime data, cloud roots, account passwords, API keys, or execution journals. Keep the app behind your existing HTTPS/access arrangement; the publisher does not add an authentication layer.

## Rename pacing

LitePan operations remain sequential per provider. 115 starts at 500 ms, reduces by 50 ms after 50 successes, and has a 300 ms floor; persisted backoff can make its actual interval higher. Other providers default to **0 ms additional delay**, not parallel/unlimited calls. Rate-limit or transient provider errors increase the interval; ambiguous timed-out moves are not blindly retried. Persisted state lives outside the release directory.

## Publish

Commit reviewed changes, then run:

```sh
python3 scripts/publish.py --host YOUR_EXISTING_SSH_ALIAS --url https://YOUR_HOST/media-tools
```

The publisher runs local tests, pushes the exact commit through Git SSH, archives only committed files, backs up the previous server source, switches releases, and verifies the **same revision** locally and publicly. Failed local health checks restore the old release. Running jobs block deployment. GitHub Actions independently tests Python 3.10/3.11/3.13, UI contracts and package builds.

This is an operator-initiated publisher using existing SSH access, **not unattended push-to-production**. No new GitHub deployment credentials are created or copied. See [release details](docs/releases.md).

## Cloud skill integration

Use an acquisition/browse skill to find a specific directory, then pass its provider, path and TMDb identity to Namer's preview stage. Keep execution inside Namer's explicit confirmation and journal flow. Do not duplicate credentials or let a skill bypass the plan. See [integration contract](docs/cloud-skill.md).

MIT license. TMDb artwork and metadata belong to their respective owners; this project is not endorsed by TMDb or cloud providers.
