import hashlib
import http.client
import json
from pathlib import Path
import tempfile
from threading import Thread
import unittest

from dashboard import Dashboard
from demo import seed


class DemoAcceptance(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.roots, state = seed(self.base)
        self.server = Dashboard(0, self.roots, state)
        thread = Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)
        self.session = self.request('/api/session')[1]

    def request(self, route, body=None):
        connection = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        try:
            if body is None:
                connection.request('GET', route)
            else:
                connection.request('POST', route, json.dumps(body), {
                    'Content-Type':'application/json', 'Origin':self.server.origin,
                    'X-Agent-Token':self.session['token']})
            response = connection.getresponse()
            return response.status, json.load(response)
        finally:
            connection.close()

    def test_demo_selection_diff_decision_and_readback(self):
        projects = self.session['projects']
        self.assertEqual([p['name'] for p in projects], ['Trail Journal', 'Reading List'])
        for index, decision in enumerate(('approve', 'reject')):
            key = projects[index]['id']
            query = '?project=' + key
            item = self.request('/api/history' + query)[1][0]
            name = item['path']
            path = self.roots[index] / name
            before = path.read_bytes()
            self.assertIn(name, self.request('/api/files' + query)[1]['files'])
            self.assertEqual(self.request('/api/file' + query + '&path=' + name)[1]['content'], before.decode())
            by_id = query + '&id=' + item['id']
            self.assertIn('@@', self.request('/api/preview' + by_id)[1]['diff'])
            self.assertEqual(path.read_bytes(), before)
            self.assertEqual(self.request('/api/verify' + by_id)[0], 400)
            body = {'project':key, 'decision':decision, 'id':item['id']}
            self.assertEqual(self.request('/api/decide', body)[0], 200)
            self.assertEqual(self.request('/api/decide', body)[0], 400)
            if decision == 'approve':
                code, receipt = self.request('/api/verify' + by_id)
                self.assertEqual(code, 200)
                self.assertTrue(receipt['matches'])
                self.assertEqual(receipt['actual'], hashlib.sha256(path.read_bytes()).hexdigest())
                self.assertEqual(path.read_text(), 'def miles(kilometres):\n    return kilometres / 1.60934\n')
                path.write_text('external edit\n')
                self.assertFalse(self.request('/api/verify' + by_id)[1]['matches'])
            else:
                self.assertEqual(path.read_bytes(), before)
                self.assertEqual(self.request('/api/verify' + by_id)[0], 400)

    def test_configured_directory_replaced(self):
        self.roots[0].rename(self.base / 'original')
        self.roots[0].mkdir()
        (self.roots[0] / 'other.txt').write_text('replacement')
        self.assertEqual(self.request('/api/files?project=0')[0], 400)
