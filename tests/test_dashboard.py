import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from avecove_namer import dashboard, directory_index


class DashboardTests(unittest.TestCase):
    def test_read_only_feed_joins_new_paths_and_uses_only_current_receipts(self):
        with TemporaryDirectory() as tmp:
            base = Path(tmp)
            bridge, shelf, receipts = (base / name for name in ('bridge.json', 'shelf.json', 'receipts.json'))
            old = '/115/00剧/01美/Old'
            renamed = '/115/00剧/01美/New (2025) {tmdb=920}'
            pending = '/GuangYa/00剧/01美/Incoming {tmdb=921}'
            def write(path, value):
                path.write_text(json.dumps(value))
            write(bridge, {'updatedAt': 136, 'events': {
                'one': {'path': old, 'signature': 'old', 'detectedAt': 110},
                'two': {'path': pending, 'signature': 'new', 'detectedAt': 130, 'fileCount': 3},
            }})
            write(shelf, {'922': {'id': '922', 'title': 'Favorite', 'watching': True, 'backdropPath': '/actual.jpg'},
                          '923': {'id': '923', 'title': 'Archived', 'watching': True, 'shelfHidden': True}})
            write(receipts, {'outcomes': {
                '/115/00剧/01美': {'status': 'sent', 'at': 135},
                pending: {'status': 'sent', 'at': 110},
            }})
            with patch.object(directory_index, 'INDEX_PATH', base / 'index.json'), patch.object(dashboard, 'RECEIPTS', receipts):
                directory_index._publish_base({'version':1, 'generatedAt':100, 'items': [directory_index._record(old)]})
                operations = [{'kind':'rename_directory','source':old,'target':renamed}]
                directory_index.record_namer_changes(old, operations)
                with patch.object(dashboard.time, 'time', return_value=120):
                    dashboard.record_renames(old, operations)
                result = dashboard.dashboard(bridge, shelf)
            self.assertEqual([row['path'] for row in result['activity']], [pending, renamed])
            front, second = result['activity']
            self.assertTrue(front['pending'])
            self.assertIsNone(front['notification'])
            self.assertEqual(result['pendingActivity'], [front])
            self.assertTrue(second['indexed'])
            self.assertEqual(second['renamedAt'], 120)
            self.assertEqual(second['notification'], 'sent')
            self.assertNotIn('recognized', second)
            self.assertNotIn('previousPath', second)
            self.assertEqual([row['id'] for row in result['featured']], ['921','920','922'])

    def test_old_history_and_missing_sources_do_not_claim_rename_or_drivemby_status(self):
        with TemporaryDirectory() as tmp:
            base = Path(tmp)
            with patch.object(directory_index, 'INDEX_PATH', base / 'index.json'), patch.object(dashboard, 'RECEIPTS', base/'missing.json'):
                result = dashboard.dashboard(base/'bridge.json', base/'shelf.json')
            self.assertEqual(result['activity'], [])
            self.assertFalse(result['bridgeReady'])

    def test_only_newer_complete_parent_listing_hides_missing_work_and_retains_proof(self):
        with TemporaryDirectory() as tmp:
            base = Path(tmp)
            bridge, shelf = base/'bridge.json', base/'shelf.json'
            root = '/115/00剧/01美'
            active, removed, future, elsewhere = [root + '/' + t for t in ('Active {tmdb=1}', 'Removed', 'New', 'Other')]
            elsewhere = elsewhere.replace('/115/', '/123/')
            bridge.write_text(json.dumps({'events': {
                str(i): {'path': path, 'detectedAt': at, 'signature': str(i)}
                for i, (path, at) in enumerate(((active, 10), (removed, 15), (future, 45), (elsewhere, 10)))
            }}))
            primary = {'version': 1, 'generatedAt': 60, 'items': [directory_index._record(active)]}
            with patch.object(directory_index, 'INDEX_PATH', base/'index.json'), \
                 patch.object(directory_index, 'read_zh_titles', return_value={'tv:1': {'title': '仍在库'}}):
                directory_index._publish_base(primary)
                self.assertEqual(dashboard.dashboard(bridge,shelf)['pending'], 4)
                directory_index.publish_scope(root,[{'name':'Active {tmdb=1}'}],30*10**9)
                for _ in range(2):
                    result = dashboard.dashboard(bridge,shelf)
                    self.assertEqual({row['path'] for row in result['activity']}, {active, future, elsewhere})
                    self.assertEqual(result['pending'], 3)
                    self.assertEqual(next(row for row in result['activity'] if row['path']==active)['chineseName'], '仍在库')
                    directory_index._publish_base(primary)

    def test_intake_search_hides_confirmed_empty_versions_but_not_new_events(self):
        with TemporaryDirectory() as tmp:
            base = Path(tmp)
            bridge = base/'bridge.json'
            path = '/115/00剧/01美/Example {tmdb=1}'
            with patch.object(directory_index,'INDEX_PATH',base/'index.json'), \
                 patch.object(directory_index,'read_zh_titles',return_value={'tv:1':{'title':'熟悉片名'}}):
                dashboard.availability_path().write_text(json.dumps({path:{'status':'missing','forEventAt':10}}))
                for time, count in [(10,0),(20,1)]:
                    bridge.write_text(json.dumps({'events':{'1':{'path':path,'detectedAt':time,'signature':'sig'}}}))
                    result = dashboard.dashboard(bridge,base/'shelf.json',
                                                 activity_query='１１５ 熟悉',include_candidates=True)
                    self.assertEqual(len(result['activityCandidates']),1)
                    self.assertEqual(len(result['filteredActivity']),count)
                    self.assertEqual(len(result['activity']),count)

    def test_artwork_uses_only_original_language_logo_and_poster_and_caches(self):
        details = {'original_name':'Example','original_language':'ko','first_air_date':'2026-12-01',
                   'backdrop_path':'/actual.jpg', 'images':{
                      'logos':[{'iso_639_1':'en','file_path':'/wrong.png','vote_average':10},
                               {'iso_639_1':'ko','file_path':'/right.png','vote_average':5}],
                      'posters':[{'iso_639_1':'en','file_path':'/wrong.jpg'}]}}
        with patch.object(dashboard, '_artwork', {}), patch.object(dashboard,'TMDBClient') as factory:
            client = factory.return_value
            client._get.return_value = details
            actual = dashboard.artwork('placeholder','tv','921')
            self.assertEqual(dashboard.artwork('placeholder','tv','921'), actual)
            client._get.assert_called_once()
        self.assertEqual((actual['backdrop'], actual['logo'], actual['poster']), ('/actual.jpg','/right.png',''))
