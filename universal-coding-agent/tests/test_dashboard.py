import http.client, json, tempfile, threading, unittest
from pathlib import Path
from dashboard import Dashboard
from agent import Agent, AgentError

class DashboardTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        base=Path(tmp.name); self.root=base/'project'; self.root.mkdir(); self.other=base/'other'; self.other.mkdir(); self.state=base/'state.db'
        (self.root/'main.py').write_text('print(1)\n')
        self.server=Dashboard(0,[self.root,self.other],self.state); thread=threading.Thread(target=self.server.serve_forever,daemon=True); thread.start()
        self.addCleanup(self.server.server_close); self.addCleanup(thread.join,3); self.addCleanup(self.server.shutdown)
        self.token=self.request('/api/session')[1]['token']
    def request(self,path,body=None,headers=None):
        c=http.client.HTTPConnection('127.0.0.1',self.server.server_port,timeout=4)
        h={}
        if body is not None: h={'Origin':self.server.origin,'X-Agent-Token':getattr(self,'token',''),'Content-Type':'application/json'}
        h.update(headers or {})
        try:
            c.request('GET' if body is None else 'POST',path,None if body is None else json.dumps(body),h)
            r=c.getresponse(); data=r.read(); return r.status,json.loads(data) if 'application/json' in r.getheader('Content-Type') else data
        finally:c.close()
    def proposal(self,path='main.py',content='print(2)\n'):
        hash=self.request('/api/file?project=0&path=main.py')[1]['sha256'] if path=='main.py' else None
        code,p=self.request('/api/propose',{'project':'0','path':path,'content':content,'reason':'test','expected_sha256':hash}); self.assertEqual(code,200); return p['id']
    def decision(self,ident,decision='approve',project='0'):
        return self.request('/api/decide',{'project':project,'id':ident,'decision':decision})
    def test_assets(self):
        for path in ('/','/app.js','/style.css'): self.assertEqual(self.request(path)[0],200)
        self.assertIn(b'CONTROL CENTER',self.request('/')[1])
    def test_project_listing(self):
        self.assertEqual(len(self.request('/api/session')[1]['projects']),2)
        self.assertEqual(self.request('/api/files?project=0')[1]['files'],['main.py'])
        self.assertEqual(self.request('/api/files?project=1')[1]['files'],[])
    def test_apply_and_rollback(self):
        ident=self.proposal(); self.assertEqual((self.root/'main.py').read_text(),'print(1)\n')
        self.assertIn('+print(2)',self.request('/api/preview?project=0&id='+ident)[1]['diff'])
        self.assertEqual(self.decision(ident)[1]['status'],'applied'); self.assertEqual((self.root/'main.py').read_text(),'print(2)\n')
        self.assertEqual(self.request('/api/rollback',{'project':'0','id':ident})[1]['status'],'rolled_back'); self.assertEqual((self.root/'main.py').read_text(),'print(1)\n')
    def test_new_file_rollback(self):
        ident=self.proposal('new.py','x=1'); self.decision(ident); self.assertTrue((self.root/'new.py').exists()); self.assertEqual(self.request('/api/rollback',{'project':'0','id':ident})[0],200); self.assertFalse((self.root/'new.py').exists())
    def test_stale_rollback(self):
        ident=self.proposal();self.decision(ident);(self.root/'main.py').write_text('external');self.assertEqual(self.request('/api/rollback',{'project':'0','id':ident})[0],400);self.assertEqual((self.root/'main.py').read_text(),'external')
    def test_reject_and_isolation(self):
        ident=self.proposal();self.assertEqual(self.decision(ident,project='1')[0],400);self.assertEqual(self.decision(ident,'reject')[1]['status'],'rejected');self.assertEqual((self.root/'main.py').read_text(),'print(1)\n')
    def test_csrf_and_host(self):
        ident=self.proposal();body={'project':'0','id':ident,'decision':'approve'}
        for headers in ({'Origin':'https://evil.invalid'},{'X-Agent-Token':'invalid'},{'Host':'evil.invalid'},{'Sec-Fetch-Site':'cross-site'}):self.assertEqual(self.request('/api/decide',body,headers)[0],403)
        self.assertEqual(self.request('/api/session',headers={'Host':'evil.invalid'})[0],403)
        self.assertEqual((self.root/'main.py').read_text(),'print(1)\n')
    def test_tasks(self):
        code,t=self.request('/api/task',{'project':'0','title':'Build UI'});self.assertEqual(code,200)
        self.assertEqual(self.request('/api/tasks?project=0')[1][0]['status'],'todo');self.assertEqual(self.request('/api/task',{'project':'0','id':t['id'],'status':'done'})[0],200)
        self.assertEqual(self.request('/api/tasks?project=0')[1][0]['status'],'done');self.assertEqual(self.request('/api/tasks?project=1')[1],[])
    def test_mcp_shared_history(self):
        a=Agent(self.root,self.state)
        try: p=a.propose_write('mcp.py','x=1','MCP change',None)
        finally:a.close()
        self.assertEqual(self.request('/api/history?project=0')[1][0]['id'],p['id']);self.assertEqual(self.decision(p['id'])[0],200)
    def test_old_proposal_snapshot_missing(self):
        ident=self.proposal();self.decision(ident)
        a=Agent(self.root,self.state)
        try:
            with a.db:a.db.execute('DELETE FROM snapshots WHERE id=?',(ident,))
        finally:a.close()
        self.assertEqual(self.request('/api/rollback',{'project':'0','id':ident})[0],400)
if __name__=='__main__':unittest.main()
