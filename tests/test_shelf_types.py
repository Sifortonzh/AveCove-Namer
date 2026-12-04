import threading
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
