import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
from avecove_namer.directory_index import build_index, refresh_zh_titles
from avecove_namer import directory_index
from avecove_namer.tmdb import TMDBError
from avecove_namer.webapp import App


class DirectoryIndexTests(unittest.TestCase):
    def test_recent_changes_shadow_stale_daily_paths_until_the_snapshot_catches_up(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(directory_index, 'INDEX_PATH', Path(folder)/'index.json'):
            old = '/115/00剧/01美/Old'
            new = '/115/00剧/01美/New (2020) {tmdb=1234}'
            season = '/Season 01'
            def snapshot(*paths):
                return {'version': 1, 'generatedAt': 42, 'items': [directory_index._record(p) for p in sorted(paths)]}
            directory_index._publish_base(snapshot(old, old + season))
            directory_index.record_namer_changes(old, [{'kind': 'rename_directory', 'source': old, 'target': new}])
            for now in (42, 93):
                directory_index._publish_base({**snapshot(old, old + season), 'generatedAt': now})
                index = directory_index.read_index()
                self.assertEqual([r['path'] for r in index['items']], [new, new + season])
                self.assertEqual(index['generatedAt'], now)
                self.assertIsNotNone(index['namerUpdatedAt'])
            directory_index._publish_base(snapshot(new, new + season))
            self.assertNotIn('namerUpdatedAt', directory_index.read_index())
            directory_index._publish_base(snapshot())
            self.assertEqual(directory_index.read_index()['items'], [])

    def test_completed_film_move_adds_folder_but_empty_placeholders_do_not(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(directory_index, 'INDEX_PATH', Path(folder)/'index.json'):
            root = '/123/00影/01国/Collection'
            work = root + '/New (2020) {tmdb=1234}'
            placeholder = root + '/Missing (2021) - 待入库'
            directory_index._publish_base({'version': 1, 'items': []})
            directory_index.record_namer_changes(root, [
                {'kind': 'create_directory', 'target': work},
                {'kind': 'move_file', 'target': work + '/video.mkv'},
                {'kind': 'create_directory', 'target': placeholder},
            ])
            rows = directory_index.read_index()['items']
            self.assertEqual([(row['path'], row['kind']) for row in rows], [(work, 'movie')])

    def test_scoped_graph_ignores_files_cycles_and_outside_roots(self):
        state = {'savedAt': 42, 'directories': {
            '1:root': {'items': [{'id':'show','name':'Example (2020)','is_dir':True},
                                  {'id':'bad','name':'../escape','is_dir':True},
                                  {'id':'file','name':'video.mkv','is_dir':False}]},
            '1:show': {'items':[{'id':'root','name':'Season 01','is_dir':True}]},
            '2:outside': {'items':[{'id':'x','name':'Outside','is_dir':True}]}}}
        data = build_index(state,[{'account':1,'parent':'root','path':'/115/00剧/01美','kind':'tv'}])
        self.assertEqual(data['sourceUpdatedAt'],42)
        self.assertEqual(len(data['items']),2)
        self.assertFalse(any('Outside' in row['name'] or 'escape' in row['path'] for row in data['items']))
        self.assertTrue(all(row['provider']=='115' for row in data['items']))

    def test_index_hit_and_miss_never_create_cloud_adapter_or_tmdb(self):
        app = App.__new__(App)
        app.openlist=Mock(side_effect=AssertionError('No cloud calls'))
        app.tmdb=Mock(side_effect=AssertionError('No TMDb calls'))
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'index.json'
            path.write_text(json.dumps({'version':1,'generatedAt':42,'items':[
                {'name':'Example (2020)','path':'/115/00影/01外/Example (2020)','kind':'movie','provider':'115'}]}))
            with patch('avecove_namer.directory_index.INDEX_PATH',path):
                hit=app.library_search({'query':'Example','kind':'movie'})
                self.assertTrue(hit['found'])
                self.assertEqual(hit['source'],'directory-index')
                self.assertFalse(app.library_search({'query':'No match','kind':'movie'})['found'])
                self.assertFalse(app.library_search({'query':'Example','kind':'tv'})['found'])
        app.openlist.assert_not_called()
        app.tmdb.assert_not_called()

    def test_zh_cache_maps_ids_by_kind_preserving_existing_titles_on_failures(self):
        rows = [{'kind':'tv', 'name':'Breaking Bad (2008) {tmdb=1396}'},
                {'kind':'movie', 'name':'Other (2020) {tmdb=1396}'},
                {'kind':'tv','name':'Season 01'}]
        client = Mock()
        client.details.side_effect = [{'name':'绝命毒师','first_air_date':'2008-01-20'}, TMDBError('timeout')]
        old = {'movie:1396':{'title':'旧译名','year':2020,'checkedAt':0}}
        cached = refresh_zh_titles(rows, client, old)
        self.assertEqual(cached['tv:1396']['title'],'绝命毒师')
        self.assertEqual(cached['movie:1396'],old['movie:1396'])
        self.assertEqual(client.details.call_count,2)

    def test_zh_lookup_keeps_original_path_and_never_calls_tmdb(self):
        app = App.__new__(App)
        app.tmdb = Mock(side_effect=AssertionError('No network'))
        with tempfile.TemporaryDirectory() as folder:
            index, cache = Path(folder)/'index.json', Path(folder)/'aliases.json'
            row = {'kind':'tv','name':'Breaking Bad (2008) {tmdb=1396}','path':'/115/Breaking Bad (2008) {tmdb=1396}'}
            index.write_text(json.dumps({'version':1,'items':[row]}))
            cache.write_text(json.dumps({'version':1,'titles':{'tv:1396':{'title':'绝命毒师','year':2008}}}))
            with patch('avecove_namer.directory_index.INDEX_PATH',index), patch('avecove_namer.directory_index.ZH_TITLE_PATH',cache):
                for name in ('绝命毒师','绝命毒师（2008）','Breaking Bad'):
                    found = app.library_search({'query':name})['matches'][0]
                    self.assertEqual(found['path'],row['path'])
                    self.assertEqual(found['chineseName'],'绝命毒师')
                self.assertFalse(app.library_search({'query':'绝命毒师（2001）'})['found'])

    def test_tmdb_search_finds_translated_name_via_exact_typed_id_without_chinese_cache(self):
        app = App.__new__(App)
        client = Mock()
        client.search.return_value = [{'id': 1396, 'title': '绝命毒师', 'original_title': 'Breaking Bad'}]
        app.tmdb = Mock(return_value=client)
        app.openlist = Mock(side_effect=AssertionError('No cloud calls'))
        with tempfile.TemporaryDirectory() as folder:
            index, cache = Path(folder)/'index.json', Path(folder)/'aliases.json'
            row = {'kind':'tv', 'name':'Breaking Bad (2008) {tmdbid=1396}', 'path':'/115/example'}
            index.write_text(json.dumps({'version':1, 'items':[row, {**row,'kind':'movie','path':'/115/other'}]}))
            with patch('avecove_namer.directory_index.INDEX_PATH', index), patch('avecove_namer.directory_index.ZH_TITLE_PATH', cache):
                self.assertFalse(app.library_search({'query':'绝命毒师'})['found'])
                self.assertEqual(app.library_search({'query':'001396'})['matches'], [row])
                self.assertEqual(app.search({'query':'绝命毒师'})['library_match']['matches'], [row])
                self.assertFalse(app.library_search({'query':'139'})['found'])
        app.openlist.assert_not_called()
