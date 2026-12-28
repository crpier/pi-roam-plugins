import unittest
from video_index import combine

A, B, C, D = ('video00000'+str(i) for i in range(4))

class IndexTest(unittest.TestCase):
    def run_query(self, **args):
        events = [dict(video=v, n=2, first_ms=1000, last_ms=2000, title='Sample', channel='same')
                  for v in [A, D, *['id%09d' % i for i in range(18)]]]
        likes = {v: {'details': {'channel_id': 'UC1', 'channel': 'same', 'title': 'Fixture'}} for v in [A,B,D]}
        data = {'playlists': [{'items': [{'video': v} for v in [A,A,C,D]], 'basis':'filename_only', 'playlist':'p'}],
                'subscriptions':[{'channel_id':'UC1'}]}
        return combine(args, events, likes, data, {'activity_through':'a','catalog_as_of':'b','likes_as_of':'c'}, lambda v:v==D,str)

    def test_signals(self):
        result=self.run_query(summary=True)
        self.assertEqual(result['total'],21)
        self.assertEqual(result['rows'],[])
        self.assertEqual(result['counts'],dict(activity=19,liked=2,saved=2,subscribed=2,activity_liked=1,activity_saved=1,liked_saved=1,all_three=1))
        self.assertEqual(self.run_query(video=D)['total'],0)
        self.assertEqual(self.run_query(q='FiXTure',activity=False)['rows'][0]['video'],B)
        self.assertEqual(self.run_query(saved=True,liked=False)['rows'][0]['video'],C)
        self.assertIsNone(self.run_query(q='Sample')['rows'][0]['subscribed'])
        self.assertEqual(self.run_query(subscribed=False)['total'],0)
        self.assertEqual(self.run_query(video=A)['rows'][0]['playlist_count'],1)

    def test_pages(self):
        result=self.run_query(order='repeat')
        ids=[]
        while True:
            ids.extend(r['video'] for r in result['rows'])
            if result['next'] is None: break
            result=self.run_query(order='repeat',offset=result['next'],snapshot=result['snapshot'])
        self.assertEqual(len(set(ids)),21)
        self.assertEqual(len(ids),21)
        self.assertIn('error',self.run_query(offset=10,snapshot='old'))
        for invalid in [dict(liked=1),dict(video='bad'),dict(offset=-1),dict(unknown=True)]:
            with self.assertRaises(ValueError):self.run_query(**invalid)

if __name__=='__main__': unittest.main()
