from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock

from avecove_namer.activity import inspect_work
from avecove_namer.backends import BackendError
from avecove_namer.shelf import SeriesShelf


class IntakeActivityTests(unittest.TestCase):
    def test_complete_tree_without_video_and_tree_with_playable_episode(self):
        path = '/115/00剧/01美/Example'
        backend = Mock()
        backend.work_snapshot.side_effect = [
            [{'name':'Season 01','is_dir':True},{'name':'tvshow.nfo','is_dir':False}],
            [{'name':'old.srt','is_dir':False}]
        ]
        self.assertEqual(inspect_work(backend,path),'missing')
        backend.work_snapshot.side_effect = [
            [{'name':'Season 01','is_dir':True}],
            [{'name':'S01E01.mkv','is_dir':False}]
        ]
        self.assertEqual(inspect_work(backend,path),'present')

    def test_partial_unknown_and_failed_boards_are_not_absence(self):
        path='/115/00剧/01美/Example'
        backend=Mock()
        backend.work_snapshot.return_value=[{'name':'Season 01','is_dir':True}]
        self.assertIsNone(inspect_work(backend,path,max_directories=1))
        backend.work_snapshot.return_value=[{'name':'Media.zip','is_dir':False}]
        self.assertIsNone(inspect_work(backend,path))
        backend.work_snapshot.side_effect=BackendError('timeout')
        with self.assertRaises(BackendError):
            inspect_work(backend,path)
        backend.work_snapshot.side_effect=[BackendError('LitePan directory not found: '+path),
                                           [{'name':'Example','is_dir':True}]]
        self.assertIsNone(inspect_work(backend,path))
        backend.work_snapshot.side_effect=[BackendError('LitePan directory not found: '+path),[]]
        self.assertEqual(inspect_work(backend,path),'missing')

    def test_drop_and_resume_preserve_favorites_progress_and_season_history(self):
        with TemporaryDirectory() as tmp:
            shelf=SeriesShelf(Path(tmp)/'shelf.json')
            shelf.write({'96':{'id':'96','title':'Example','favorite':True,'queued':True,
                              'watching':True,'season':2,'episode':3,'seasonCompletions':{
                                  '1':{'watchedDate':'2025-02-10','personalStars':5}}}})
            data=shelf.request({'action':'dropped','id':'96','enabled':True})
            row=data['items'][0]
            self.assertTrue(row['dropped'])
            self.assertFalse(row['watching'])
            self.assertFalse(row['queued'])
            self.assertTrue(row['favorite'])
            self.assertEqual((row['season'],row['episode']),(2,3))
            self.assertEqual(data['timeline'][0]['personalStars'],5)
            self.assertFalse(shelf.request({'action':'watching','id':'96','enabled':True})['items'][0].get('dropped'))
