import tempfile
import unittest
import os
from pathlib import Path

from avecove_namer.webapp import App, Settings, media_name_matches, normalized_lookup_query, normalized_media_name, recommended_folder_name, safe_cloud_path


class WebAppTests(unittest.TestCase):
    def test_variety_roots_are_not_rename_targets(self):
        app = App.__new__(App)
        for path in ('/GuangYa/00综艺', '/115/00综'):
            with self.assertRaisesRegex(ValueError, '具体作品'):
                app.identify_path({'path':path, 'kind':'tv'})
            with self.assertRaisesRegex(ValueError, '具体作品'):
                app.create_plan({'path':path, 'kind':'tv'})

    def test_shelf_poster_source_language_backdrop_textless(self):
        from unittest.mock import Mock
        app = App.__new__(App)
        client = Mock()
        app.tmdb = lambda: client
        client._get.side_effect = [
            {'original_language':'ko','original_name':'원제','name':'译名','poster_path':'/translated.jpg',
             'networks':[{'id':49,'name':'HBO','logo_path':'/hbo.png'}, {'id':49,'name':'HBO'},
                         {'id':21,'name':'Netflix','logo_path':'//example.invalid/logo.png'}]},
            {'posters':[
                {'file_path':'/translated.jpg','iso_639_1':'zh','vote_count':100,'vote_average':10},
                {'file_path':'/source.jpg','iso_639_1':'ko','vote_count':1,'vote_average':7}],
             'backdrops':[{'file_path':'/plain.jpg','iso_639_1':None}],
             'logos':[{'file_path':'/logo.png','iso_639_1':'ko'}]},
            {'genres':[{'name':'드라마'}]}
        ]
        row = app.shelf_metadata(42)
        self.assertEqual(row['posterPath'], '/source.jpg')
        self.assertEqual(row['backdropPath'], '/plain.jpg')
        self.assertEqual(row['originalTitle'], '원제')
        self.assertEqual(row['logoPath'], '/logo.png')
        self.assertEqual(row['genres'], ['드라마'])
        self.assertEqual(row['networks'], [
            {'id':49,'name':'HBO','logoPath':'/hbo.png'}, {'id':21,'name':'Netflix','logoPath':''}])
        client._get.assert_called_with('/tv/42', {'language':'ko'})

    def test_work_detail_only_exposes_broadcasters_on_tv(self):
        from unittest.mock import Mock
        app = App.__new__(App)
        client = Mock()
        app.tmdb = lambda: client
        client.details.return_value = {'name':'Title', 'networks':[{'id':49,'name':'HBO','logo_path':'/hbo.png'}]}
        self.assertEqual(app.work_detail({'kind':['tv'],'id':['42']})['networks'],
                         [{'id':49,'name':'HBO','logoPath':'/hbo.png'}])
        self.assertNotIn('networks', app.work_detail({'kind':['movie'],'id':['42']}))

    def test_work_detail_maps_only_valid_imdb_ids(self):
        from unittest.mock import Mock
        app = App.__new__(App)
        client = Mock()
        app.tmdb = lambda: client
        client.details.return_value = {'external_ids':{'imdb_id':'tt5180504'}}
        self.assertEqual(app.work_detail({'kind':['tv'],'id':['71912']})['imdbId'],'tt5180504')
        client.details.assert_called_once_with(71912,'tv','zh-CN',include_external_ids=True)
        client.details.return_value = {'imdb_id':'tt0133093'}
        self.assertEqual(app.work_detail({'kind':['movie'],'id':['603']})['imdbId'],'tt0133093')
        client.details.return_value = {'external_ids':{'imdb_id':'https://example.invalid/'}}
        self.assertIsNone(app.work_detail({'kind':['tv'],'id':['71912']})['imdbId'])

    def test_shelf_poster_never_falls_back_to_localized_or_unlabelled(self):
        from unittest.mock import Mock
        app = App.__new__(App)
        client = Mock()
        app.tmdb = lambda: client
        client._get.side_effect = [
            {'original_language':'cn','poster_path':'/localized.jpg'},
            {'posters':[{'file_path':'/translated.jpg','iso_639_1':'zh'},
                        {'file_path':'/plain.jpg','iso_639_1':None}]},
            {'genres':[]}
        ]
        self.assertEqual(app.shelf_metadata(9)['posterPath'], '')

    def test_single_episode_input_validation(self):
        from unittest.mock import Mock
        app = App.__new__(App)
        client = Mock()
        client.episode_details.return_value = {"code": "S01E02"}
        app.tmdb = lambda: client
        for code in ["S1E2", " s01 e02 ", "S001E002"]:
            self.assertEqual(app.episode_details({"tmdb_id": "1399", "code": code})["code"], "S01E02")
            client.episode_details.assert_called_with(1399, 1, 2)
        app.episode_details({"tmdb_id": "1399", "code": "S00E01"})
        client.episode_details.assert_called_with(1399, 0, 1)
        for code in ["S_E_", "S1E0", "../1", "S1E2E3", "S-1E1"]:
            with self.assertRaises(ValueError):
                app.episode_details({"tmdb_id": "1399", "code": code})

    def test_emby_page_removed_and_episode_dialog_available(self):
        web = Path(__file__).parents[1] / "src/avecove_namer/web"
        html = (web / "index.html").read_text()
        self.assertNotIn('data-view="emby"', html)
        self.assertNotIn('id="view-emby"', html)
        self.assertIn('id="episode-dialog"', html)
        self.assertIn('id="episode-season" inputmode="numeric"', html)
        self.assertIn('id="episode-number" inputmode="numeric"', html)

    def test_rename_completion_never_starts_emby_refresh(self):
        import threading
        from types import SimpleNamespace
        from unittest.mock import Mock, patch
        with tempfile.TemporaryDirectory() as directory:
            app = App.__new__(App)
            app.settings = SimpleNamespace(work_root=Path(directory))
            app._jobs = {"single": {}, "batch": {"completed_operations": 0}}
            app._jobs_lock = threading.Lock()
            backend = Mock()
            backend.scan.return_value = []
            app.openlist = lambda: backend
            app._remember_namer_completion = Mock()
            app.start_refresh_queue = Mock(side_effect=AssertionError("Emby must not be contacted"))
            operation = SimpleNamespace(kind="rename_file", source="/115/old", target="/115/new")
            plan = SimpleNamespace(root="/115/00剧/01美/Test", operations=[operation], policy={"tmdb_season_count":3})
            def run_mock(*args, on_progress, **kwargs):
                on_progress(1, operation)
                return [{'kind':'rename_file', 'source':operation.source, 'target':operation.target}]
            with patch("avecove_namer.webapp.execute_plan", side_effect=run_mock):
                app._run_apply("single", "plan", plan)
                app._run_batch_apply("batch", [("plan", plan)])
            app.start_refresh_queue.assert_not_called()
            for key in ["single", "batch"]:
                self.assertEqual(app._jobs[key]["status"], "completed")
                self.assertIsNone(app._jobs[key]["refresh_job"])
                self.assertIn(plan.root, app._jobs[key]["output"])
                self.assertIn('重命名文件 1 项', app._jobs[key]["output"])
                self.assertIn('完成时间：', app._jobs[key]["output"])
                self.assertIn('北京时间', app._jobs[key]["output"])
                self.assertIn('TMDb 共 3 季', app._jobs[key]["output"])
                self.assertNotIn('Emby', app._jobs[key]["output"])
            self.assertIn('已完成 1/1 项', app._jobs["batch"]["output"])
            app._jobs["partial"] = {"completed_operations": 0}
            with patch("avecove_namer.webapp.execute_plan", side_effect=[
                    [{'kind':'rename_file'}], RuntimeError('测试失败')]):
                app._run_batch_apply("partial", [("first", plan), ("second", plan)])
            self.assertEqual(app._jobs["partial"]["status"], "failed")
            self.assertIn('成功 1 个，失败 1 个', app._jobs["partial"]["output"])
            self.assertIn('测试失败', app._jobs["partial"]["output"])

    def test_safe_cloud_path_accepts_supported_media_roots(self):
        self.assertEqual(safe_cloud_path("115/00剧/01美/Modern Family"), "/115/00剧/01美/Modern Family")
        self.assertEqual(safe_cloud_path("/GuangYa/00影/01外/Test"), "/GuangYa/00影/01外/Test")

    def test_batch_parallelizes_three_drives_but_keeps_each_drive_in_order(self):
        import threading
        from types import SimpleNamespace
        from unittest.mock import Mock, patch
        from avecove_namer.models import RenameOperation, RenamePlan
        app = App.__new__(App)
        app.settings = SimpleNamespace(work_root=Path('/unused'))
        app._jobs, app._jobs_lock = {'test': {'completed_operations': 0}}, threading.Lock()
        app._notify_drivemby = Mock()
        app._update_rename_index = Mock()
        app.openlist = Mock()
        gate, guard = threading.Barrier(3), threading.Lock()
        active, overlap, starts = set(), [], []
        plans = []
        for i, drive in enumerate(['115', '115', 'Baidu', 'Quark', '123']):
            root = f'/{drive}/00剧/Test{i}'
            op = RenameOperation(root+'/a',root+'/b','rename_video','test',1)
            plans.append((str(i),RenamePlan(1,'now','litepan',root,{'mode':'season_folders_only'},[op])))
        def execute(plan, *args, on_progress, **kwargs):
            drive = Path(plan.root).parts[1]
            with guard:
                if drive in active:
                    overlap.append(drive)
                active.add(drive)
                starts.append((plan.root,len(active)))
            try:
                if plan.root.endswith(('Test0','Test2','Test3')):
                    gate.wait(timeout=3)
                if plan.root.endswith('Test2'):
                    raise RuntimeError('simulated failure')
                op=plan.operations[0]
                on_progress(1,op)
                return [op.to_dict()]
            finally:
                with guard:
                    active.discard(drive)
        with patch('avecove_namer.webapp.execute_plan', side_effect=execute):
            app._run_batch_apply('test',plans)
        self.assertFalse(overlap)
        self.assertEqual(max(count for _, count in starts),3)
        self.assertEqual([root.rsplit('/',1)[1] for root,_ in starts if root.startswith('/115/')],['Test0','Test1'])
        job = app._jobs['test']
        self.assertEqual((job['completed'],job['failed'],job['completed_operations']), (4,1,4))
        self.assertEqual(job['failedPaths'],['/Baidu/00剧/Test2'])
        self.assertEqual(job['active_paths'],[])

    def test_confirmed_rename_batches_run_fifo(self):
        import threading
        from types import SimpleNamespace
        with tempfile.TemporaryDirectory() as root:
            app=App.__new__(App)
            app.settings=SimpleNamespace(work_root=Path(root))
            app._jobs,app._jobs_lock={},threading.Lock()
            gate,finished=threading.Event(),threading.Event()
            starts=[]
            def run(job):
                starts.append(job)
                if job=='first': gate.wait(timeout=3)
                with app._jobs_lock: app._jobs[job]['status']='completed'
                if job=='second': finished.set()
            for ident in ['a','b','c']: (Path(root)/ident).mkdir()
            fields={'type':'namer_batch_apply'}
            try:
                self.assertEqual(app._enqueue_rename_job('first',['a'],['/115/A'],run,('first',),fields)['status'],'running')
                self.assertEqual(app._enqueue_rename_job('second',['b'],['/Baidu/B'],run,('second',),fields)['status'],'queued')
                with self.assertRaisesRegex(ValueError,'已在改名队列'):
                    app._enqueue_rename_job('third',['c'],['/Baidu/B/Season 1'],run,('third',),fields)
                self.assertFalse(finished.is_set())
            finally:
                gate.set()
            self.assertTrue(finished.wait(timeout=3))
            self.assertEqual(starts,['first','second'])

    def test_batch_claim_conflict_does_not_strand_other_plans(self):
        from types import SimpleNamespace
        with tempfile.TemporaryDirectory() as root:
            app=App.__new__(App)
            app._jobs={}
            app.settings=SimpleNamespace(work_root=Path(root))
            for ident in ['first','second']:
                (Path(root)/ident).mkdir()
            claimed=Path(root)/'second'/'.apply-started'
            claimed.touch()
            with self.assertRaises(ValueError):
                app._claim_rename_plans(['first','second'])
            self.assertFalse((Path(root)/'first'/'.apply-started').exists())
            self.assertTrue(claimed.exists())
            app._jobs['active']={'status':'running','type':'namer_apply'}
            with self.assertRaisesRegex(ValueError,'正在执行'):
                app._claim_rename_plans(['first'])

    def test_safe_cloud_path_rejects_traversal_and_unknown_roots(self):
        with self.assertRaises(ValueError):
            safe_cloud_path("/115/../secrets")
        with self.assertRaises(ValueError):
            safe_cloud_path("/Other/Movies")

    def test_settings_support_local_test_paths(self):
        with tempfile.TemporaryDirectory() as directory:
            settings = Settings(
                host="127.0.0.1",
                port=8787,
                openlist_url="http://127.0.0.1:5245",
                openlist_token_file=Path(directory) / "openlist.token",
                tmdb_token_file=Path(directory) / "tmdb.token",
                work_root=Path(directory) / "jobs",
                detective_summary=Path(directory) / "summary.json",
                refresh_worker=Path(directory) / "refresh.py",
            )
            self.assertEqual(settings.port, 8787)

    def test_recommended_folder_name_follows_origin_punctuation(self):
        self.assertEqual(
            recommended_folder_name({"id": 24, "title": "杀死比尔", "original_title": "Kill Bill: Vol. 1", "year": 2003, "language": "en"}),
            "Kill Bill: Vol. 1 (2003) {tmdb=24}",
        )
        self.assertEqual(
            recommended_folder_name({"id": 123, "title": "漫长的季节", "original_title": "漫长的季节", "year": 2023, "language": "zh"}),
            "漫长的季节（2023） {tmdb=123}",
        )

    def test_media_name_matching_ignores_year_tmdb_and_punctuation(self):
        aliases = {normalized_media_name("爱乐之城"), normalized_media_name("La La Land")}
        self.assertTrue(media_name_matches("La La Land (2016) {tmdb=313369}", aliases))
        self.assertTrue(media_name_matches("【爱乐之城】4K.HDR.REMUX", aliases))
        self.assertFalse(media_name_matches("Modern Family (2009)", aliases))

    def test_copy_folder_preserves_original_traditional_chinese(self):
        self.assertEqual(recommended_folder_name({'id':843,'title':'花样年华','original_title':'花樣年華','year':2000,'language':'cn'}), '花樣年華（2000） {tmdb=843}')

    def test_lookup_query_accepts_dotted_release_names(self):
        self.assertEqual(
            normalized_lookup_query("Teenage.Sex.And.Death.At.Camp.Miasma."),
            ("Teenage Sex And Death At Camp Miasma", None),
        )
        self.assertEqual(
            normalized_lookup_query("假面女郎 2023 WEB 4K 杜比视界"),
            ("假面女郎", 2023),
        )

    def test_detective_returns_latest_twenty_manual_records(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            settings = Settings(
                host="127.0.0.1",
                port=8787,
                openlist_url="http://127.0.0.1:5245",
                openlist_token_file=root / "openlist.token",
                tmdb_token_file=root / "tmdb.token",
                work_root=root / "jobs",
                detective_summary=root / "detective" / "last-summary.json",
                refresh_worker=root / "refresh.py",
                manual_history=root / "manual-history.jsonl",
            )
            app = App(settings)
            for index in range(23):
                app._append_manual_event({"path": f"/115/00剧/01美/Test {index}", "status": "identified"})
            events = app.detective()["manual_events"]
            self.assertEqual(len(events), 20)
            self.assertTrue(events[0]["path"].endswith("Test 22"))
            self.assertTrue(events[-1]["path"].endswith("Test 3"))

    def test_emby_pending_only_lists_cloud_titles_without_local_strm(self):
        class Backend:
            def list_directories(self, root, refresh=False):
                if root == "/115/00剧/01美":
                    return [{"name": "Existing (2020)"}, {"name": "New Show (2026)"}]
                return []

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            local = root / "media" / "115/00剧/01美/Existing (2020)"
            local.mkdir(parents=True)
            (local / "episode.strm").write_text("https://example.invalid/video", encoding="utf-8")
            settings = Settings(
                host="127.0.0.1", port=8787, openlist_url="http://127.0.0.1:5245",
                openlist_token_file=root / "openlist.token", tmdb_token_file=root / "tmdb.token",
                work_root=root / "jobs", detective_summary=root / "summary.json",
                refresh_worker=root / "refresh.py", media_index_root=root / "media",
            )
            app = App(settings)
            app.openlist = lambda: Backend()
            result = app.emby_pending()
            self.assertEqual(result["pending_count"], 1)
            self.assertEqual(result["pending"][0]["path"], "/115/00剧/01美/New Show (2026)")

    def test_emby_pending_matches_korean_and_english_folders_by_tmdb_id(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)

            class Backend:
                def list_directories(self, path, refresh=False):
                    if path == "/115/00剧/01韩":
                        return [{"name": "대장금 (2003) {tmdb=333}"}]
                    return []

            local = root / "media/115/00剧/01韩/Jewel in the Palace (2003) {tmdb=333}"
            local.mkdir(parents=True)
            (local / "Jewel.in.the.Palace.2003.S01E01.strm").write_text("https://example.invalid/video", encoding="utf-8")
            settings = Settings(
                host="127.0.0.1", port=8787, openlist_url="http://127.0.0.1:5245",
                openlist_token_file=root / "openlist.token", tmdb_token_file=root / "tmdb.token",
                work_root=root / "jobs", detective_summary=root / "summary.json",
                refresh_worker=root / "refresh.py", media_index_root=root / "media",
            )
            app = App(settings)
            app.openlist = lambda: Backend()
            result = app.emby_pending()
            self.assertEqual(result["pending_count"], 0)
            self.assertEqual(result["present_titles"], 1)

    def test_emby_pending_marks_movie_roots_for_movie_identification(self):
        class Backend:
            def list_directories(self, root, refresh=False):
                if root == "/115/00影/01外":
                    return [{"name": "Unsorted Movie 2026"}]
                return []

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            settings = Settings(
                host="127.0.0.1", port=8787, openlist_url="http://127.0.0.1:5245",
                openlist_token_file=root / "openlist.token", tmdb_token_file=root / "tmdb.token",
                work_root=root / "jobs", detective_summary=root / "summary.json",
                refresh_worker=root / "refresh.py", media_index_root=root / "media",
            )
            app = App(settings)
            app.openlist = lambda: Backend()
            result = app.emby_pending()
            movie = next(item for item in result["pending"] if item["path"].startswith("/115/00影/01外/"))
            self.assertEqual(movie["kind"], "movie")

    def test_emby_pending_expands_movie_group_without_listing_the_container(self):
        class Backend:
            def list_directories(self, root, refresh=False):
                if root == "/115/00影/01国":
                    return [{"name": "总其他"}]
                if root == "/115/00影/01国/总其他":
                    return [{"name": "苹果 (2007)"}, {"name": "手机（2003）"}]
                return []

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            settings = Settings(
                host="127.0.0.1", port=8787, openlist_url="http://127.0.0.1:5245",
                openlist_token_file=root / "openlist.token", tmdb_token_file=root / "tmdb.token",
                work_root=root / "jobs", detective_summary=root / "summary.json",
                refresh_worker=root / "refresh.py", media_index_root=root / "media",
            )
            app = App(settings)
            app.openlist = lambda: Backend()
            result = app.emby_pending()
            paths = {item["path"] for item in result["pending"]}
            self.assertIn("/115/00影/01国/总其他/苹果 (2007)", paths)
            self.assertIn("/115/00影/01国/总其他/手机（2003）", paths)
            self.assertNotIn("/115/00影/01国/总其他", paths)
            self.assertTrue(all(item["kind"] == "movie" for item in result["pending"]))

    def test_emby_pending_does_not_assume_update_from_modified_time(self):
        class Backend:
            def list_directories(self, root, refresh=False):
                if root == "/115/00剧/01美":
                    return [{"name": "Existing (2020)", "modified": "2026-09-24T01:00:00Z"}]
                return []

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            local = root / "media/115/00剧/01美/Existing (2020)"
            local.mkdir(parents=True)
            episode = local / "Existing.2020.S01E01.strm"
            episode.write_text("https://example.invalid/video", encoding="utf-8")
            os.utime(episode, (1_700_000_000, 1_700_000_000))
            settings = Settings(
                host="127.0.0.1", port=8787, openlist_url="http://127.0.0.1:5245",
                openlist_token_file=root / "openlist.token", tmdb_token_file=root / "tmdb.token",
                work_root=root / "jobs", detective_summary=root / "summary.json",
                refresh_worker=root / "refresh.py", media_index_root=root / "media",
            )
            app = App(settings)
            app.openlist = lambda: Backend()
            app._checked_strm_difference = lambda *args: {'missing_files': 0, 'stale_files': 0}
            result = app.emby_pending()
            self.assertEqual(result["pending_count"], 0)
            app._checked_strm_difference = lambda *args: {'missing_files': 1, 'stale_files': 0}
            result = app.emby_pending()
            self.assertEqual(result["update_count"], 1)
            self.assertEqual(result['pending'][0]['missing_files'], 1)

    def test_strm_difference_counts_actual_files_not_folder_dates(self):
        from avecove_namer.models import Entry
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            title = root / 'local'
            title.mkdir()
            (title / 'Episode.S01E01.strm').write_text('https://lite/api/strm/play/1/id/n/Episode.S01E01.mkv')
            settings = Settings(host='127.0.0.1', port=8787, openlist_url='http://open',
                openlist_token_file=root/'token', tmdb_token_file=root/'tmdb',
                work_root=root/'jobs', detective_summary=root/'state', refresh_worker=root/'refresh')
            app = App(settings)
            class Backend:
                def scan(self, path, refresh=False):
                    return [Entry(path=path+'/Episode.S01E01.mkv'), Entry(path=path+'/Episode.S01E02.mkv')]
            app.openlist = lambda: Backend()
            delta = app._strm_file_difference('/115/Show', [title])
            self.assertEqual(delta['missing_files'], 1)
            self.assertEqual(delta['stale_files'], 0)
            (title / 'Episode.S01E03.strm').write_text('https://lite/api/strm/play/1/id/n/Episode.S01E03.mkv')
            self.assertEqual(app._strm_file_difference('/115/Show', [title])['stale_files'], 1)
            (title / 'Episode.S01E03.strm').unlink()
            (title / 'Episode.S01E02.strm').write_text('https://lite/api/strm/play/1/id/n/Episode.S01E02.mkv')
            season = title / 'Old Season Folder'
            season.mkdir()
            for file in list(title.glob('*.strm')):
                file.rename(season / file.name)
            delta = app._strm_file_difference('/115/Show', [title])
            self.assertEqual(delta['missing_files'], 0)
            self.assertEqual(delta['relocated_files'], 2)

    def test_namer_pending_hides_verified_completed_items_but_keeps_new_changes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            settings = Settings(
                host="127.0.0.1", port=8787, openlist_url="http://127.0.0.1:5245",
                openlist_token_file=root / "openlist.token", tmdb_token_file=root / "tmdb.token",
                work_root=root / "jobs", detective_summary=root / "detective/last-summary.json",
                refresh_worker=root / "refresh.py", media_index_root=root / "media",
                namer_completed_state=root / "namer-completed.json",
            )
            app = App(settings)
            done = {"path": "/123/00影/01外/Done (2020) {tmdb=1}", "name": "Done (2020) {tmdb=1}", "kind": "movie", "provider": "123", "category": "01外", "reason": "subscription_update", "modified": "2026-09-24T01:00:00Z"}
            fresh = {"path": "/115/00剧/01美/Fresh raw 2026", "name": "Fresh raw 2026", "kind": "tv", "provider": "115", "category": "01美", "reason": "new_title", "modified": "2026-09-25T01:00:00Z"}
            container = {"path": "/115/00影/01国/总其他", "name": "总其他", "kind": "movie", "provider": "115", "category": "01国", "reason": "new_title", "modified": "2026-09-20T01:00:00Z"}
            app.emby_pending = lambda: {"mode": "shallow", "pending_count": 3, "pending": [done, fresh, container], "errors": []}
            app.openlist = lambda: type("EmptyBackend", (), {"list_directories": lambda self, path, refresh=False: []})()
            app._namer_completed_fingerprints = lambda: {done["path"]: "known"}
            app._known_namer_candidate_needs_work = lambda item, expected: False
            result = app.namer_pending()
            self.assertEqual(result["pending_count"], 1)
            self.assertEqual(result["pending"][0]["path"], fresh["path"])
            self.assertEqual(result["filtered_completed"], 2)

    def test_namer_pending_sees_grouped_movie_even_when_already_in_emby(self):
        class Backend:
            def list_directories(self, root, refresh=False):
                if root == "/115/00影/01国":
                    return [{"name": "总其他"}]
                if root == "/115/00影/01国/总其他":
                    return [{"name": "苹果 (2007)"}]
                return []

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            settings = Settings(
                host="127.0.0.1", port=8787, openlist_url="http://127.0.0.1:5245",
                openlist_token_file=root / "openlist.token", tmdb_token_file=root / "tmdb.token",
                work_root=root / "jobs", detective_summary=root / "summary.json",
                refresh_worker=root / "refresh.py", media_index_root=root / "media",
            )
            app = App(settings)
            app.openlist = lambda: Backend()
            app.emby_pending = lambda: {"mode": "shallow", "pending_count": 0, "pending": [], "errors": []}
            app._namer_completed_fingerprints = lambda: {}
            result = app.namer_pending()
            self.assertEqual(result["pending_count"], 1)
            self.assertEqual(result["pending"][0]["path"], "/115/00影/01国/总其他/苹果 (2007)")

    def test_emby_duplicate_plan_keeps_one_episode_and_only_previews_cleanup(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            media = root / "media"
            first = media / "123/00剧/01美/Show (2020)/Old/Show.2020.S01E01.1080p.strm"
            second = media / "123/00剧/01美/Show (2020)/Show.2020.S01E01.2160p.strm"
            first.parent.mkdir(parents=True)
            second.parent.mkdir(parents=True, exist_ok=True)
            first.write_text("old", encoding="utf-8")
            second.write_text("new", encoding="utf-8")
            settings = Settings(
                host="127.0.0.1", port=8787, openlist_url="http://127.0.0.1:5245",
                openlist_token_file=root / "openlist.token", tmdb_token_file=root / "tmdb.token",
                work_root=root / "jobs", detective_summary=root / "summary.json",
                refresh_worker=root / "refresh.py", media_index_root=media,
            )
            result = App(settings).emby_duplicates()
            self.assertEqual(result["group_count"], 1)
            self.assertEqual(result["remove_count"], 1)
            self.assertEqual(result["groups"][0]["provider"], "123")
            self.assertEqual(result["groups"][0]["series"], "Show (2020)")
            self.assertTrue(first.is_file())
            self.assertTrue(second.is_file())

    def test_emby_duplicate_plan_prefers_matching_season_folder(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            media = root / "media"
            correct = media / "115/00剧/01美/Show (2020)/Season 01/Show.2020.S01E02.strm"
            stale = media / "115/00剧/01美/Show (2020)/Season 04/Show.2020.S01E02.strm"
            correct.parent.mkdir(parents=True)
            stale.parent.mkdir(parents=True)
            correct.write_text("correct", encoding="utf-8")
            stale.write_text("stale", encoding="utf-8")
            settings = Settings(
                host="127.0.0.1", port=8787, openlist_url="http://127.0.0.1:5245",
                openlist_token_file=root / "openlist.token", tmdb_token_file=root / "tmdb.token",
                work_root=root / "jobs", detective_summary=root / "summary.json",
                refresh_worker=root / "refresh.py", media_index_root=media,
            )
            result = App(settings).emby_duplicates()
            self.assertIn("Season 01", result["groups"][0]["keep"])
            self.assertIn("Season 04", result["groups"][0]["remove"][0])

    def test_emby_duplicate_plan_groups_different_language_titles_by_tmdb_id(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            media = root / "media"
            korean = media / "115/00剧/01韩/대장금 (2003) {tmdb=333}/Season 01/Dae.Jang.Geum.2003.S01E01.strm"
            english = media / "115/00剧/01韩/Jewel in the Palace (2003) {tmdb=333}/Season 01/Jewel.in.the.Palace.2003.S01E01.strm"
            korean.parent.mkdir(parents=True)
            english.parent.mkdir(parents=True)
            korean.write_text("same-url", encoding="utf-8")
            english.write_text("same-url", encoding="utf-8")
            settings = Settings(
                host="127.0.0.1", port=8787, openlist_url="http://127.0.0.1:5245",
                openlist_token_file=root / "openlist.token", tmdb_token_file=root / "tmdb.token",
                work_root=root / "jobs", detective_summary=root / "summary.json",
                refresh_worker=root / "refresh.py", media_index_root=media,
            )
            result = App(settings).emby_duplicates()
            self.assertEqual(result["group_count"], 1)
            self.assertEqual(result["remove_count"], 1)
