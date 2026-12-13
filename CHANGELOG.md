# Changelog / 更新记录

## 1.1.0–1.1.18 — 2026-12-13

- Preview and confirm additional rename batches during execution. The server starts confirmed batches in order; pending jobs do not require an open browser.

- Select multiple Arrival Radar entries and preview them together without executing or including unrelated queued items. Show the TMDb season total per series in rename completion summaries. Play trailers directly from TV and film search results.

- Add an arrival radar that verifies explicit completion notices using one fresh work-directory listing, separately from the scheduled LitePan feed.
- Compare indexed versions by film or series ID using folder labels and bounded cached filename samples.
- Summarize the saved watch timeline by year, with an aggregate-only PNG export.
- Replace the home pending panel with Arrival Radar, verify intake results in bounded background checks, and add a reversible dropped state and wider timeline cards.
- Split My Library into series, movies and collections, with independent filters and local watch states; support import from TMDb and custom mixed-media collections.
- Add direct-to-collection actions, member watch tracking, custom collages, TMDb ID badges, and receipt-backed completion markers on Arrival Radar.
- Keep collection progress inline per member and make TMDb broadcaster logos filter the local TV shelf.
- Use gradient tile grids for viewing progress, count fully watched collection members, and give broadcaster logos a frosted background.
- Stack seasonal tiles in one vertical column on series cards; keep the overall progress along the bottom.
- Load actual broadcaster logo images through Namer, with larger artwork in work details and no text-only replacement.
- Add one-step collection creation, wider member layouts, browser-local custom covers, inline TV trailers and clear episode air dates. Make current watch states exclusive while retaining historical completion records.
- Preview and import CSV/XLSX into a custom collection, add only missing series to the watch shelf, and switch between system, light, and dark appearance.
- Pin official or custom collections independently on each filtered view. Display transparent title and broadcaster logos, including compact broadcaster logos on collection series.
- Show a work's current collections before selecting multiple custom destinations; add a collapsed list of unassigned series to the collection shelf.
- Link verified IMDb Parents Guide entries from work details and display the user-provided five-category snapshot for The Witcher, clearly marked as non-live.
- Display a transparent original-language title logo in the detail hero when available and place the Parents Guide before the synopsis.
- Run batch renames on up to three LitePan drives, processing each individual drive in queue order with its existing rate limits.

## 1.0.1–1.0.10 — 2026-12-04

- Polish collection and work details with wider and brighter backdrops, translucent title logos, dual watch progress, and a compact episode lookup icon.
- Show curated subtitle-group recommendations and representative works for selected British and American series.
- Restore the stacked processing layout and add local shelf search, mobile navigation, and independent TMDb and cloud lookup controls.
- Refine the home feature and Ryan’s Base link, and add copyright and grouped release notes to the shared footer.
- Shorten the navigation and allow local intake-history filtering. Hide events for paths confirmed absent by a newer, complete parent-directory reconciliation.

## 1.0.0 — 2026-12-02

- Reframe the home around the feature, pending work and recent favorites. Add new viewfinder branding, consistent navigation and a responsive processing workspace.
- Share work details across home, search and the poster shelf. Add independent movie favorites without migrating existing series or watch data.
- Add one-category read-only directory reconciliation with stable LitePan directory IDs when available, and validate indexed folders before reusing them.

## 0.8.0 — 2026-12-01

- Add a cinematic home with responsive artwork, assisted navigation and a local-first intake activity feed. Record only actual Namer completions and Drivemby acknowledgements.

## 0.7.26 — 2026-12-01

- Record executed Namer directory changes immediately and reconcile them against the daily LitePan index without resurrecting stale paths.

## 0.7.25 — 2026-12-01

- Resolve cloud directory cache matches by TMDb ID as well as title, including searches for translated titles not yet cached.
- Add an optional local outbox for scoped Drivemby refreshes from successful Namer operations and LitePan bridge discoveries.

## 0.7.24 — 2026-11-30

- Show the affected works, actual operation counts and Beijing completion time after single and batch renames instead of the retired Emby notice.

## 0.7.23 — 2026-11-30

- Keep only TV and Movies expanded. Load Variety and Anime on demand.
- Cache TMDb Simplified Chinese titles by media type and ID in the daily index job; directory lookup stays local and retains original names and paths.

## 0.7.22 — 2026-11-29

- Show variety shows in the third Namer directory column with direct title selection and filtering. Move anime below the primary grid and load it only when expanded. Block rename previews targeting the whole variety folder.

## 0.7.21 — 2026-11-28

- Rank only original-language posters in the series and season galleries and on Favorite cards. Unverified or unavailable posters use a placeholder; backdrops, stills and viewing data are unchanged.

## 0.7.20 — 2026-11-27

- Preview loose movies in a collection as folder creation and file moves. Require an unambiguous title and year; keep version names, the collection root, and existing destinations intact.
- Reduce persistent rename-workbench instructions while retaining conflict and execution warnings.

## 0.7.19 — 2026-11-27

- Look up a same-season episode range with an optional end field, and copy successful titles one per line without changing watch progress.
- Filter the already loaded folder names within an expanded Namer category without contacting the drive or changing selections.

## 0.7.18 — 2026-11-21

- Preserve bare DVD version labels in rename plans, using the movie folder for title and year when available.

## 0.7.17 — 2026-11-21

- Hide the generic TMDb Scripted badge in Favorite; retain genres, age ratings and other series types.

## 0.7.16 — 2026-11-18

- Persist independent episode bookmarks; add compact bookmark controls and a dedicated Favorite filter with sorted episodes. Reopen bookmarked TMDb details without overwriting watch progress. Preserve existing favorites and timelines.

## 0.7.15 — 2026-11-12

- Dotted brief filenames without year parentheses; genre-specific and additional classification badge colors.
- Daily atomic directory-only index from existing LitePan/bridge metadata. Local-only lookup with cache timestamps and honest miss states; no cloud scan in the index job.

## 0.7.14 — 2026-11-11

- Rename navigation to Namer / TMDb / Favorite; add brief original-language filename copying.
- Numeric movie children defer to folder identity and never invent a release year from digits.
- Refresh shelf metadata to source-language genres and ranked source-language title logos, with regional classification badges and text fallback. Preserve watch state, timelines and valid cache on errors.
- Expand bilingual documentation with workspace workflows, data persistence and integration limits.

## 0.7.13 — 2026-11-07

- Add scene-aware liquid-glass chrome, with solid reduced-transparency and unsupported-browser fallbacks.

## 0.7.12 — 2026-11-07

- Separate the personal series shelf from search, fold identification history into TMDb, and simplify headings and service status.

## 0.7.11 — 2026-11-06

- Page/list-scoped browser-persistent pins and star-only personal ratings; keep timeline dates unchanged.

## 0.7.10 — 2026-11-06

- Replace shelf removal with explicit Archive/Restore actions and an archive filter; preserve all saved history.

## 0.7.9 — 2026-11-06

- Add independent Watch Later status to TV search, source details and shelf, with a persistent tag and filter.

## 0.7.8 — 2026-11-06

- Auto-hide full-series completions while retaining history. Add distinct vertical-season/horizontal-total progress bars and compact icon actions; move TMDb link into poster dialog.

## 0.7.7 — 2026-11-06

- Shelf deletion now hides the series only: keep all completion dates, stars, progress and timeline entries. Favorite/Watching can restore visibility.

## 0.7.6 — 2026-11-06

- Add manual numeric season/episode progress, TMDb detail links and confirmed shelf deletion. Preserve other series and cloud resources.

## 0.7.5 — 2026-11-03

- Record personal stars and completion dates separately for a whole series and each season, including specials. Edit or remove one record from the watch timeline without affecting the others.

## 0.7.4 — 2026-11-02

- Fix narrow search results: full-width metadata followed by two-column actions and a separate three-state row. Long source names wrap horizontally instead of shrinking to one character per line.
- Reflow episode/source actions and preserve 44px mobile targets; root-domain and legacy URLs share the same assets.
- 修复手机端标题、目录名竖排与按钮挤压；保留批量操作和全部观看记录。

## 0.7.3 — 2026-11-02

- Unify Favorite / Watching / Watched marks as 🌟 / 👀 / ✅ through one presentation helper across search, source and shelf cards; refresh selected labels consistently.
- Muted inactive marks, keyboard labels and larger mobile targets preserve independent flags, dates and progress without a data migration.
- 统一观看状态图标及未选中淡化，保留现有 LitePan 协作、原地址与所有观看记录；独立域名接入复用现有服务。

## 0.7.2 — 2026-11-01

- Add a shared TV facts contract for season totals, per-season episode counts, genres, series type and region-specific content classifications. Specials are separate; unknown data remains explicitly unknown.
- Add an on-demand lightweight summary in search results and a facts block in source/artwork details. Genre and classification badges also appear in the persistent series shelf.
- Fetch details and classifications together; no image/episode traversal is needed for summaries. Background refresh upgrades existing shelf metadata without changing saved flags or watch progress.
- Direct TV-ID queries do not implicitly search cloud folders; cloud lookup remains available through its explicit button.
- 新增季集概览、类型及地区分级，查询详情与收藏共用数据规则；保留收藏、在看、观看日期和进度。

## 0.7.1 — 2026-11-01

- Unify the browser title, workspace brand and health service identity as **AveCove Namer**.
- Remove Scout directory browsing and private alias mappings; old `@scout` paths fail explicitly instead of silently targeting normal folders.
- Retain existing LitePan/Vesta detection and the independent acquisition-notification inbox.
- 统一应用名称为 AveCove Namer；移除巡影专属接入，不影响正常媒体库及批量改名。

## 0.7.0 — 2026-11-01

- Add a local completed-acquisition notification CLI and durable inbox, with version-aware deduplication and stale-ack protection. No public write webhook or cloud mutation is introduced.
- Add notification review, one-click cross-drive queue selection and explicit dismissal to the workspace. Existing LitePan/Vesta detection remains unchanged.
- Refresh the Namer identity with a small-size-friendly clapperboard/N SVG.
- 新增收录通知交接通道及审核入口；保留预览、确认、日志边界，不自动执行改名或删除资源。

## 0.6.0 — 2026-10-31

- Consolidate the live LitePan-first workspace, cross-drive batch selection, source-language naming and collection/season improvements.
- Include persistent favorites, watching progress, watched dates, monthly timeline and source-language artwork.
- Keep legacy Emby/OpenList compatibility separate from the current three-page UI.
- Add version/revision/active-job health reporting, multi-version CI, package artifacts, an SSH publisher with backup + rollback, and bilingual documentation.
- 整合此前服务器上的功能更新；建立源码、GitHub 提交与线上版本可核对的发布流程。

Older changes remain available in Git history. This release does not delete cloud resources, reset stored collections, or install a cloud skill.
