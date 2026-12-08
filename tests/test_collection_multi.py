import unittest

from avecove_namer.shelf_types import add_to_collections


class CollectionMultiTest(unittest.TestCase):
    def setUp(self):
        self.work = {'id': '1399', 'kind': 'tv', 'title': 'Example'}
        self.rows = {
            'a': {'source': 'custom', 'title': 'A', 'members': []},
            'b': {'source': 'custom', 'title': 'B', 'members': [{'id': '1399', 'kind': 'movie'}]},
            'official': {'source': 'tmdb', 'title': 'C', 'members': []},
        }

    def test_multiple_destinations_and_idempotent_retry(self):
        payload = {'ids': ['a', 'b', 'a']}
        self.assertEqual(add_to_collections(self.rows, payload, self.work), 2)
        self.assertEqual(add_to_collections(self.rows, payload, self.work), 0)
        self.assertEqual(self.rows['a']['members'], [self.work])
        self.assertEqual(len(self.rows['b']['members']), 2)
        self.assertFalse(self.rows['official']['members'])

    def test_invalid_or_full_destination_does_not_add_to_any(self):
        for key in ['official', 'missing', 'b']:
            self.rows['b']['members'] = [{'kind': 'movie', 'id': str(i)} for i in range(1, 301)]
            with self.assertRaises(ValueError):
                add_to_collections(self.rows, {'ids': ['a', key]}, self.work)
            self.assertFalse(self.rows['a']['members'])

