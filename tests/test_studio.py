import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

from avecove_namer import directory_index
from avecove_namer.backends import BackendError, LitePanWebDAVBackend
from avecove_namer.handoff import HandoffInbox
from avecove_namer.versions import compare_versions
from avecove_namer.webapp import App


class StudioTests(unittest.TestCase):
    def test_callback_checks_one_work_and_indexes_only_verified_video(self):
        with TemporaryDirectory() as tmp:
            base = Path(tmp)
            with patch.object(directory_index, 'INDEX_PATH', base/'index.json'):
                directory_index._publish_base({'items':[], 'version':1})
                app = App.__new__(App)
                app.handoff_inbox = HandoffInbox(base/'inbox.sqlite')
                backend = app.openlist = Mock()
                litepan = LitePanWebDAVBackend('https://example.invalid','test','test', {'115':'/'})
                backend.return_value = litepan
                litepan.work_snapshot = Mock(return_value=[{'name':'Example.1080p.mkv','is_dir':False}])
                path = '/115/00剧/01美/Example {tmdb=1396}'
                event = {'path':path, 'ready':True, 'event_id':'one'}
                app.handoff_inbox.receive(event)
                self.assertTrue(app.verify_next_arrival())
                litepan.work_snapshot.assert_called_once_with(path)
                self.assertFalse(app.verify_next_arrival())
                self.assertEqual(directory_index.read_index()['items'][0]['path'],path)
                self.assertEqual(app.handoff_inbox.request()['items'][0]['verification'],'verified')
                stale = app.handoff_inbox.request()['items'][0]
                app.handoff_inbox.receive({**event,'event_id':'two'})
                self.assertFalse(app.handoff_inbox.set_verification(stale, 'unavailable'))
                litepan.work_snapshot.side_effect = BackendError('synthetic')
                self.assertTrue(app.verify_next_arrival())
                self.assertEqual(app.handoff_inbox.request()['items'][0]['verification'],'unavailable')
                self.assertFalse(app.verify_next_arrival())

    def test_target_refresh_does_not_force_refresh_parent_categories(self):
        backend = LitePanWebDAVBackend('https://example.invalid','test','test', {'115':'/'})
        backend._api_opener = Mock()
        listings={
            '0':[{'name':'00影','is_dir':True,'id':'10'}],
            '10':[{'name':'01外','is_dir':True,'id':'20'}],
            '20':[{'name':'Work','is_dir':True,'id':'30'}],
            '30':[{'name':'Work.mkv','is_dir':False,'id':'40'}],
        }
        calls=[]
        def open_listing(req,timeout):
            query=parse_qs(urlsplit(req.full_url).query)
            parent=query['parent_id'][0]
            calls.append((parent,query['force_refresh'][0]))
            return io.BytesIO(json.dumps({'success':True,'data':{'items':listings[parent]}}).encode())
        backend._api_opener.open.side_effect=open_listing
        self.assertEqual(backend.work_snapshot('/115/00影/01外/Work')[0]['name'],'Work.mkv')
        self.assertEqual(calls,[('0','false'),('10','false'),('20','false'),('30','true')])

    def test_version_comparison_labels_and_preferred_are_only_from_evidence(self):
        rows=[{'name':'Work', 'path':'/115/Work','provider':'115','accountId':'1','directoryId':'10'},
              {'name':'Work 1080p WEB-DL','path':'/123/Work','provider':'123'}]
        with TemporaryDirectory() as tmp:
            state=Path(tmp)/'state.json'
            state.write_text(json.dumps({'directories':{
                '1:10':{'items':[{'name':'Season 01','is_dir':True,'id':'20'}]},
                '1:20':{'items':[{'name':'Work.2160p.BluRay.REMUX.DTS-HD.YYeTs.mkv','is_dir':False}]},
                '2:20':{'items':[{'name':'Work.480p.DVD.mkv','is_dir':False}]}
            }}))
            result=compare_versions(rows,state)
            first=result['versions'][0]
            self.assertEqual((first['resolution'],first['source'],first['audio'],first['subtitles']),
                             (['2160p'],['REMUX'],['DTS-HD'],['人人影视 · YYeTs']))
            self.assertEqual(result['preferred'], '/115/Work')
            result=compare_versions(rows, state.with_name('absent'))
            self.assertIsNone(result['preferred'])
            self.assertEqual(result['versions'][0]['resolution'],[])
