from pathlib import Path
from tempfile import TemporaryDirectory
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from avecove_namer import directory_index as cache
from avecove_namer.backends import BackendError, LitePanWebDAVBackend
from avecove_namer.webapp import App


class EditionTests(unittest.TestCase):
    def test_movie_numeric_lookup_uses_detail_and_can_skip_cloud_matching(self):
        app = App.__new__(App)
        client = Mock()
        client.details.return_value = {'title':'007：无暇赴死','original_title':'No Time to Die',
                                       'release_date':'2021-09-29','original_language':'en'}
        app.tmdb = lambda: client
        app.library_search = Mock(side_effect=AssertionError('TMDb query requested no cloud lookup'))
        reply = app.search({'kind':'movie','query':'370172','skip_library':True})
        self.assertEqual(reply['results'][0]['title'],'007：无暇赴死')
        self.assertEqual(reply['results'][0]['year'],2021)
        client.details.assert_called_once_with(370172,'movie','zh-CN')
        client.search.assert_not_called()

    def test_initial_scoped_cache_preserves_same_names_and_reconciles_move(self):
        with TemporaryDirectory() as folder, patch.object(cache,'INDEX_PATH',Path(folder)/'index.json'):
            us, uk = '/115/00剧/01美','/115/00剧/01英'
            def row(ident):
                return {'account_id':'1','file_id':ident,'name':'Example {tmdb=1234}'}
            cache.publish_scope(us,[row('old'),row('moving') | {'name':'Before'}],1)
            cache.publish_scope(uk,[row('other')],2)
            self.assertEqual(sum('Example' in item['name'] for item in cache.read_index()['items']),2)
            cache.publish_scope(uk,[row('other'),row('moving') | {'name':'After'}],3)
            cache.publish_scope(uk,[row('other')],2)
            self.assertEqual({item['path'] for item in cache.read_index()['items']},
                             {us+'/Example {tmdb=1234}',uk+'/Example {tmdb=1234}',uk+'/After'})

    def test_live_failure_keeps_committed_cache_and_success_retains_parallel_increment(self):
        with TemporaryDirectory() as folder, patch.object(cache,'INDEX_PATH',Path(folder)/'index.json'):
            root = '/115/00剧/01美'
            cache.publish_scope(root,[{'name':'Before'}],1)
            app = App.__new__(App)
            backend = Mock(spec=LitePanWebDAVBackend)
            app.openlist = lambda: backend
            app._cloud_cache_lock,app._cloud_cache = threading.Lock(),{}
            backend.directory_snapshot.side_effect = BackendError('Interrupted page')
            with self.assertRaises(BackendError):
                app.directory_rescan({'path':root})
            self.assertEqual([item['name'] for item in cache.read_index()['items']],['Before'])
            def raced(_):
                cache.record_namer_changes(root+'/Before',[{'kind':'rename_directory','source':root+'/Before','target':root+'/Success {tmdb=44}'}])
                return [{'name':'Before'}, {'name':'Outside change'}]
            backend.directory_snapshot.side_effect = raced
            self.assertEqual(app.directory_rescan({'path':root})['directoryCount'],2)
            self.assertEqual({item['name'] for item in cache.read_index()['items']},{'Outside change','Success {tmdb=44}'})
            cache.record_namer_changes(root,[{'kind':'create_directory','target':root+'/Fresh {tmdb=55}'}])
            self.assertIn('Fresh {tmdb=55}', {item['name'] for item in cache.read_index()['items']})

    def test_movie_favorites_are_separate_and_persistent(self):
        with TemporaryDirectory() as folder:
            app = App.__new__(App)
            app._namer_completed_lock = threading.Lock()
            shelf = Path(folder)/'series-shelf.json'
            shelf.write_text('{"55":{"id":"55","favorite":true}}')
            app.series_shelf = SimpleNamespace(path=shelf)
            movie = {'id':'55','enabled':True,'title':'Film','posterPath':'/valid.jpg'}
            app.movie_favorites(movie)
            app.movie_favorites(movie)
            self.assertEqual(app.movie_favorites()['items'][0]['title'],'Film')
            self.assertEqual(len(app.movie_favorites()['items']),1)
            app.movie_favorites({'id':'55','enabled':False})
            self.assertEqual(app.movie_favorites()['items'],[])
            self.assertEqual(shelf.read_text(),'{"55":{"id":"55","favorite":true}}')
