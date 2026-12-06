import threading
import base64
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock

from avecove_namer.shelf import SeriesShelf
from avecove_namer.webapp import App


class ShelfTypesTests(unittest.TestCase):
    def app(self, root):
        app = App.__new__(App)
        app.series_shelf = SeriesShelf(root/'series-shelf.json')
        app._namer_completed_lock = threading.Lock()
        app.tmdb = Mock()
        return app

    def test_create_with_first_member_is_atomic_and_stores_rating(self):
        with TemporaryDirectory() as tmp:
            app = self.app(Path(tmp))
            payload = {'action':'create','title':'New group','kind':'tv','mediaId':'12'}
            tmdb = app.tmdb.return_value
            tmdb.details.return_value = {'id':13,'name':'Wrong'}
            with self.assertRaises(ValueError):
                app.shelf_collections(payload)
            self.assertEqual(app.shelf_collections()['items'],[])
            tmdb.details.return_value = {'id':12,'name':'Example','vote_average':8.2,'poster_path':'/art.jpg'}
            row=app.shelf_collections(payload)['items'][0]
            self.assertEqual((row['members'][0]['id'],row['members'][0]['rating']),('12',8.2))

    def test_sheet_preview_confirm_retry_and_bulk_add_only_missing_tv(self):
        with TemporaryDirectory() as tmp:
            app = self.app(Path(tmp))
            csv = 'tmdb_id,kind,title\n12,tv,Existing\n13,tv,New\n12,movie,Film\n'
            request = {'action':'importSheet','format':'csv','data':base64.b64encode(csv.encode()).decode(),'title':'Example'}
            self.assertEqual(len(app.shelf_collections(request)['members']),3)
            self.assertEqual(app.shelf_collections()['items'],[])
            created=app.shelf_collections({**request,'confirm':True})['changedId']
            self.assertEqual(app.shelf_collections({**request,'confirm':True})['changedId'],created)
            app.series_shelf.request({'id':'12','action':'watched','enabled':True,'watchedDate':'2026-01-01'})
            result=app.collection_to_series({'id':created,'state':'queued'})
            self.assertEqual(result['added'],1)
            self.assertTrue(app.series_shelf.read()['13']['queued'])
            self.assertEqual(app.series_shelf.read()['12']['watchedDate'],'2026-01-01')
            self.assertEqual(app.collection_to_series({'id':created,'state':'watching'})['added'],0)
            self.assertTrue(app.series_shelf.read()['13']['queued'])
            self.assertEqual(app.movie_favorites()['items'],[])
            app.tmdb.assert_not_called()

    def test_mutually_exclusive_movie_choices_keep_completion_date(self):
        with TemporaryDirectory() as tmp:
            app = self.app(Path(tmp))
            for action in ('watched','watching','dropped','queued'):
                row=app.movie_favorites({'id':'5','action':action,'enabled':True})['items'][0]
                self.assertEqual(row['watchState'],action)
                self.assertTrue(row['watchedDate'])
                self.assertEqual([key for key in ('watching','dropped','queued') if row.get(key)],[] if action=='watched' else [action])

    def test_official_import_orders_movies_and_does_not_reset_watch_status(self):
        with TemporaryDirectory() as tmp:
            app = self.app(Path(tmp))
            client = app.tmdb.return_value
            client.collection.return_value = {'id':1241,'name':'Harry Potter','parts':[
                {'id':2,'title':'Later','release_date':'2011-07-11'},
                {'id':1,'title':'Earlier','release_date':'2001-11-16'},
            ]}
            client.collection_search.return_value = [client.collection.return_value]
            self.assertEqual(app.search_shelf_collections({'query':'Harry'})['items'][0]['tmdbId'],'1241')
            self.assertEqual(app.search_shelf_collections({'query':'1241'})['items'][0]['title'],'Harry Potter')
            cmd = {'action':'import','tmdbId':'1241'}
            row = app.shelf_collections(cmd)['items'][0]
            self.assertEqual(row['source'],'tmdb')
            self.assertEqual([work['id'] for work in row['members']],['1','2'])
            app.shelf_collections({'action':'watched','id':row['id'],'enabled':True})
            self.assertTrue(app.shelf_collections(cmd)['items'][0]['watched'])
            with self.assertRaises(ValueError):
                app.shelf_collections({'action':'remove','id':row['id'],'kind':'movie','mediaId':'1'})

    def test_custom_collection_allows_mixed_items_and_leaves_movie_state_intact(self):
        with TemporaryDirectory() as tmp:
            app = self.app(Path(tmp))
            app.series_shelf.write({'5':{'id':'5','title':'A series','watching':True}})
            app.movie_favorites({'id':'5','title':'A movie','enabled':True})
            app.movie_favorites({'id':'5','action':'queued','enabled':True})
            self.assertTrue(app.movie_favorites({'id':'5','enabled':False})['items'][0]['queued'])
            group = app.shelf_collections({'action':'create','title':'My mixed group'})['changedId']
            client = app.tmdb.return_value
            client.details.side_effect = [{'id':5,'title':'A movie'},{'id':5,'name':'A series'}]
            for kind in ('movie','tv'):
                app.shelf_collections({'action':'add','id':group,'kind':kind,'mediaId':'5'})
            row = app.shelf_collections()['items'][0]
            self.assertEqual([(work['kind'],work['id']) for work in row['members']],[('movie','5'),('tv','5')])
            removed = app.shelf_collections({'action':'remove','id':group,'kind':'movie','mediaId':'5'})['items'][0]
            self.assertEqual([work['kind'] for work in removed['members']],['tv'])
            self.assertTrue(app.movie_favorites()['items'][0]['queued'])
            self.assertTrue(app.series_shelf.read()['5']['watching'])
