import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from avecove_namer.webapp import App, Settings
from avecove_namer.models import Entry, RenamePlan, RenameOperation
from avecove_namer.backends import LocalBackend
from avecove_namer.executor import execute_plan, rollback


class CollectionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.app = App(Settings(host='127.0.0.1', port=8787, openlist_url='http://unused',
            openlist_token_file=self.base/'token', tmdb_token_file=self.base/'tmdb',
            work_root=self.base/'jobs', detective_summary=self.base/'state', refresh_worker=self.base/'worker'))
        self.root = '/115/00影/01国/僵尸合集'
        self.backend = Mock(name='backend')
        self.backend.name = 'litepan'
        self.backend.scan.return_value = [Entry(self.root+'/Mr Vampire (1985) {tmdb=67342}/Mr.Vampire.1985.1080p.mkv')]
        self.backend.exists.return_value = False
        self.client = Mock()
        self.client.collection.return_value = {'name': '灵幻功夫僵尸鬼片（系列）', 'parts': [
            {'id': 67342, 'original_title': '殭屍先生', 'release_date': '1985-11-07'},
            {'id': 67345, 'original_title': '殭屍叔叔', 'release_date': '1988-12-22'}]}
        self.client.resolve_title.return_value = {'original_title': '殭屍先生', 'english_title': 'Mr. Vampire',
            'original_language': 'cn', 'year': 1985}
        self.app.openlist = lambda: self.backend
        self.app.tmdb = lambda: self.client

    def test_members_use_movie_id_original_title_and_outer_root_is_preserved(self):
        result = self.app.create_plan({'path': self.root, 'kind': 'collection', 'tmdb_id': 155421})
        dirs = [op for op in result['operations'] if op['kind'] == 'rename_directory']
        self.assertEqual(len(dirs), 1)
        self.assertIn('殭屍先生（1985） {tmdb=67342}', dirs[0]['target'])
        self.assertNotIn('155421', dirs[0]['target'])
        self.assertFalse(any(op['source'] == self.root and op['kind'] == 'rename_directory' for op in result['operations']))
        missing = [op for op in result['operations'] if op['kind'] == 'create_directory']
        self.assertEqual(missing[0]['target'], self.root+'/殭屍叔叔（1988） - 待入库')
        self.backend.mkdir.assert_not_called()

    def test_collection_child_files_use_same_original_language_as_folder(self):
        result = self.app.create_plan({'path': self.root, 'kind': 'collection', 'tmdb_id': 155421})
        videos = [op for op in result['operations'] if op['kind'] == 'rename_video']
        self.assertTrue(videos)
        self.assertTrue(all('殭屍先生' in op['target'] for op in videos))
        self.assertFalse(any('Mr.Vampire' in op['target'] for op in videos))

    def test_single_movie_source_language_applies_to_folder_and_file(self):
        path = self.root + '/Mr Vampire (1985) {tmdb=67342}'
        result = self.app.create_plan({'path': path, 'kind': 'movie', 'tmdb_id': 67342, 'source_parent': True})
        videos = [op for op in result['operations'] if op['kind'] == 'rename_video']
        self.assertTrue(videos)
        self.assertTrue(all('殭屍先生' in op['target'] for op in videos))

    def test_existing_placeholder_is_not_recreated(self):
        self.backend.exists.side_effect = lambda path: '待入库' in path
        result = self.app.create_plan({'path': self.root, 'kind': 'collection', 'tmdb_id': 155421})
        self.assertFalse(any(op['kind'] == 'create_directory' for op in result['operations']))

    def test_fill_missing_can_be_disabled(self):
        result = self.app.create_plan({'path': self.root, 'kind': 'collection', 'tmdb_id': 155421, 'fill_missing': False})
        self.assertFalse(any(op['kind'] == 'create_directory' for op in result['operations']))

    def test_off_collection_movie_is_preserved(self):
        self.backend.scan.return_value = [Entry(self.root+'/Other (1999) {tmdb=999}/Other.1999.mkv')]
        result = self.app.create_plan({'path': self.root, 'kind': 'collection', 'tmdb_id': 155421, 'fill_missing': False})
        self.assertFalse(result['operations'])
        self.assertEqual(result['members'][0]['status'], 'unresolved')

    def test_movie_container_is_detected_without_using_collection_as_movie(self):
        self.backend.scan.return_value += [Entry(self.root+'/Vampire Uncle (1988) {tmdb=67345}/Uncle.1988.mkv')]
        result = self.app.identify_path({'path': self.root, 'kind': 'movie'})
        self.assertEqual(result['kind'], 'collection')
        self.client.collection.assert_not_called()

    def test_single_movie_plan_cannot_overwrite_multiple_movies_even_with_manual_id(self):
        self.backend.scan.return_value += [Entry(self.root+'/Vampire Uncle (1988) {tmdb=67345}/Uncle.1988.mkv')]
        with self.assertRaisesRegex(ValueError, '多部独立电影'):
            self.app.create_plan({'path': self.root, 'kind': 'movie', 'tmdb_id': 181870, 'source_parent': True})

    def test_placeholder_requires_confirmed_execution_and_rollback_preserves_uploads(self):
        root = self.base/'collection'
        root.mkdir()
        target = root/'Missing（1988） - 待入库'
        plan = RenamePlan(1, 'now', 'local', str(root), {}, [RenameOperation(str(root), str(target), 'create_directory', 'missing', 1)])
        journal = self.base/'journal'
        execute_plan(plan, LocalBackend(), str(journal))
        self.assertFalse(target.exists())
        execute_plan(plan, LocalBackend(), str(journal), True, str(root), 1)
        self.assertTrue(target.is_dir())
        (target/'user-upload.mkv').touch()
        rollback(LocalBackend(), str(journal), execute=True)
        self.assertTrue((target/'user-upload.mkv').exists())

    def setup_loose(self, root):
        names = ['[BDshare.org].No.Time.to.Die.2021.V2.2160p.iso',
                 'No.Time.to.Die.2021.1080p.mkv', 'Skyfall.2012.2160p.iso']
        self.backend.scan.return_value = [Entry(str(root / name), size=8) for name in names]
        self.client.collection.return_value = {'name': 'James Bond', 'parts': [
            {'id': 370172, 'original_title': 'No Time to Die', 'release_date': '2021-09-29'},
            {'id': 37724, 'original_title': 'Skyfall', 'release_date': '2012-10-24'}]}
        self.client.resolve_title.side_effect = lambda mid, *_: {
            'original_title': 'Skyfall' if mid == 37724 else 'No Time to Die',
            'year': 2012 if mid == 37724 else 2021, 'original_language': 'en'}
        self.client.search.return_value = []
        return names

    def test_flat_collection_preview_then_move_preserves_versions_and_sizes(self):
        cloud_root = Path(self.root)
        local_root = self.base / '007'
        local_root.mkdir()
        names = self.setup_loose(local_root)
        for name in names:
            (local_root / name).write_bytes(b'original')
        with patch('avecove_namer.webapp.safe_cloud_path', return_value=str(local_root)):
            result = self.app.create_plan({'path': str(cloud_root), 'kind':'collection', 'tmdb_id':645, 'fill_missing':False})
        plan = RenamePlan.from_dict(result)
        self.assertEqual(plan.root, str(local_root))
        self.assertEqual([op.kind for op in plan.operations], ['create_directory', 'move_file', 'move_file', 'create_directory', 'move_file'])
        self.assertEqual(sorted(path.name for path in local_root.iterdir()), sorted(names))
        self.backend.mkdir.assert_not_called()
        self.backend.rename.assert_not_called()
        self.client.search.assert_not_called()
        journal = str(self.base/'loose.jsonl')
        execute_plan(plan, LocalBackend(), journal, True, plan.root, 5)
        self.assertEqual({p.name for p in local_root.iterdir()}, {'No Time to Die (2021) {tmdb=370172}', 'Skyfall (2012) {tmdb=37724}'})
        self.assertEqual({p.name for p in local_root.rglob('*') if p.is_file()}, set(names))
        self.assertTrue(all(p.read_bytes() == b'original' for p in local_root.rglob('*') if p.is_file()))
        rollback(LocalBackend(), journal, execute=True)
        self.assertEqual({p.name for p in local_root.iterdir() if p.is_file()}, set(names))

    def test_skips_unclear_subtitled_or_existing_movie(self):
        root = Path(self.root)
        names = self.setup_loose(root)
        self.backend.scan.return_value.extend([
            Entry(str(root/'No.Time.to.Die.2021.1080p.zh.srt')),
            Entry(str(root/'0001.iso')),
        ])
        self.backend.exists.side_effect = lambda path: '/Skyfall (2012)' in path
        result = self.app.create_plan({'path':self.root, 'kind':'collection','tmdb_id':645,'fill_missing':False})
        self.assertEqual([op['source'] for op in result['operations'] if op['kind']=='move_file'], [str(root/names[0])])
        self.assertEqual(len(result['skipped']), 3)

    def test_review_keeps_mkdir_and_move_dependencies_intact(self):
        self.setup_loose(Path(self.root))
        result = self.app.create_plan({'path':self.root,'kind':'collection','tmdb_id':645,'fill_missing':False})
        revised = self.app.review_namer_plan({'plan_id':result['plan_id'], 'exclude_indices':[0,4]})
        self.assertEqual(revised['operations'], [])
        self.assertFalse(revised['conflicts'])
        self.backend.exists.side_effect = lambda path: 'Skyfall (2012)' in path
        revised = self.app.review_namer_plan({'plan_id':result['plan_id'], 'skip_conflicts':True})
        self.assertEqual([op['kind'] for op in revised['operations']], ['create_directory', 'move_file', 'move_file'])

    def test_multiple_loose_movies_cannot_use_one_manual_movie_id(self):
        self.setup_loose(Path(self.root))
        with self.assertRaisesRegex(ValueError, '多部独立电影'):
            self.app.create_plan({'path':self.root,'kind':'movie','tmdb_id':370172,'source_parent':True})

    def test_without_collection_id_requires_unique_exact_match(self):
        self.setup_loose(Path(self.root))
        self.client.search.side_effect = lambda title, *_: (
            [{'id': 37724, 'title': 'Skyfall', 'year': 2012}] if title == 'Skyfall' else [
                {'id': 370172, 'title': 'No Time to Die', 'year': 2021},
                {'id': 99, 'title': 'No Time to Die', 'year': 2021}])
        result = self.app.create_plan({'path':self.root,'kind':'collection','fill_missing':False})
        self.assertEqual(len(result['operations']), 2)
        self.assertIn('/Skyfall (2012) {tmdb=37724}', result['operations'][0]['target'])
        self.assertEqual(len(result['skipped']), 2)


if __name__ == '__main__':
    unittest.main()
