import json
from pathlib import Path
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

from avecove_namer import drivemby_refresh as hook


class DrivembyRefreshTests(unittest.TestCase):
    def test_paths_are_mapped_only_inside_configured_media_subdirectories(self):
        drives, roots = {'115': 'pan115'}, {'115': '/Media'}
        self.assertEqual(hook.target('/115/00剧/01美/Example', drives, roots), ('pan115', '/Media/00剧/01美/Example'))
        for path in ('/115', '/115/00影', '/115/00影/../private', '/123/00影/01外/Example', '/115//00影/01外', '/115/private/Example'):
            self.assertIsNone(hook.target(path, drives, roots))

    def test_outbox_merges_covered_changes_and_keeps_retries(self):
        with TemporaryDirectory() as directory:
            base = Path(directory)
            (base / 'secrets').mkdir()
            (base / 'secrets/litepan-roots.json').write_text('{"115":"/Media"}')
            (base / 'drives.json').write_text('{"115":"pan115"}')
            (base / 'token').write_text('test-only-placeholder')
            bridge = base / 'bridge.json'
            now = int(time.time())
            bridge.write_text(json.dumps({'events': {
                'fresh': {'signature': 's1', 'path': '/115/00剧/01美/Example', 'detectedAt': now},
                'old': {'signature': 's2', 'path': '/115/00剧/01美/Other', 'detectedAt': now - 60},
            }}))
            with patch.multiple(hook, CONFIG=base, BASE=base, STATE=base, BRIDGE=bridge), patch.object(hook, 'refresh') as send:
                hook.queue_refresh(['/115/00剧/01美'])
                send.return_value = 'retry'
                hook.main()
                self.assertEqual(len(list(base.glob('event-*.json'))), 1)
                send.reset_mock()
                send.return_value = 'sent'
                hook.main()
                send.assert_called_once_with('test-only-placeholder', 'pan115', '/Media/00剧/01美')
                self.assertEqual(list(base.glob('event-*.json')), [])
                receipt = json.loads((base/'ledger.json').read_text())['outcomes']['/115/00剧/01美']
                self.assertEqual(receipt['status'], 'sent')
                self.assertNotIn('recognized', receipt)
                send.reset_mock()
                hook.main()
                send.assert_not_called()
