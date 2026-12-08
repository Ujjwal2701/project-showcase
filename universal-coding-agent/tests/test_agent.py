import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from agent import Agent, AgentError

class AgentTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.base=Path(self.temp.name); self.root=self.base/'workspace'; self.root.mkdir()
        self.state=self.base/'state.db'; self.a=Agent(self.root,self.state); self.addCleanup(self.a.close)
        (self.root/'main.py').write_text('print(1)\n')
    def proposal(self):
        return self.a.propose_write('main.py','print(2)\n','Fix example',self.a.read_file('main.py')['sha256'])
    def test_review_and_apply(self):
        p=self.proposal(); self.assertIn('+print(2)',self.a.preview(p['id']))
        self.assertEqual((self.root/'main.py').read_text(),'print(1)\n')
        self.assertEqual(self.a.decide(p['id'],True)['status'],'applied')
        self.assertEqual((self.root/'main.py').read_text(),'print(2)\n')
    def test_reject(self):
        p=self.proposal(); self.a.decide(p['id'],False)
        self.assertEqual((self.root/'main.py').read_text(),'print(1)\n')
        with self.assertRaises(AgentError): self.a.decide(p['id'],True)
    def test_stale(self):
        p=self.proposal(); (self.root/'main.py').write_text('external edit')
        with self.assertRaises(AgentError): self.a.decide(p['id'],True)
        self.assertEqual((self.root/'main.py').read_text(),'external edit')
    def test_create(self):
        p=self.a.propose_write('src/new.py','x=1\n','Create',None)
        self.assertFalse((self.root/'src').exists()); self.a.decide(p['id'],True)
        self.assertEqual((self.root/'src/new.py').read_text(),'x=1\n')
    def test_paths(self):
        for path in ('../bad','/etc/passwd','.env','src/../bad','node_modules/foo','key.pem','secrets.json'):
            with self.subTest(path=path),self.assertRaises(AgentError): self.a.read_file(path)
    def test_symlink(self):
        target=self.base/'outside'; target.write_text('private'); (self.root/'link').symlink_to(target)
        with self.assertRaises(AgentError): self.a.read_file('link')
        self.assertNotIn('link',self.a.list_files()['files'])
    def test_hardlink(self):
        import os
        target=self.base/'outside'; target.write_text('private'); os.link(target,self.root/'link')
        with self.assertRaises(AgentError): self.a.read_file('link')
    def test_binary(self):
        (self.root/'image.bin').write_bytes(b'\x00\x01')
        with self.assertRaises(AgentError): self.a.read_file('image.bin')
    def test_state_persistence(self):
        p=self.proposal(); b=Agent(self.root,self.state)
        try: self.assertEqual(b.status(p['id'])['status'],'pending')
        finally: b.close()
    def test_newline_diff(self):
        p=self.a.propose_write('main.py','print(1)','Remove newline',self.a.read_file('main.py')['sha256'])
        self.assertIn('No newline',p['diff'])
    def test_mcp_roundtrip(self):
        messages=[{'jsonrpc':'2.0','id':1,'method':'initialize','params':{'protocolVersion':'2025-11-25'}},
                  {'jsonrpc':'2.0','method':'notifications/initialized'},
                  {'jsonrpc':'2.0','id':2,'method':'tools/list'},
                  {'jsonrpc':'2.0','id':3,'method':'tools/call','params':{'name':'read_file','arguments':{'path':'main.py'}}},
                  {'jsonrpc':'2.0','id':4,'method':'tools/call','params':{'name':'propose_write','arguments':{'path':'new.py','content':'x=1\n','reason':'test','expected_sha256':None}}},
                  {'jsonrpc':'2.0','id':5,'method':'tools/call','params':{'name':'decide','arguments':{}}}]
        proc=subprocess.run([sys.executable,str(Path(__file__).resolve().parents[1]/'mcp_server.py'),'--workspace',str(self.root),'--state',str(self.state)],input='\n'.join(map(json.dumps,messages))+'\n',text=True,capture_output=True,check=True,timeout=10)
        results=[json.loads(s) for s in proc.stdout.splitlines()]; self.assertEqual(len(results),5)
        self.assertEqual(len(results[1]['result']['tools']),4)
        self.assertIn('print(1)',results[2]['result']['content'][0]['text'])
        proposal=json.loads(results[3]['result']['content'][0]['text'])
        self.assertEqual(self.a.status(proposal['id'])['status'],'pending')
        self.assertFalse((self.root/'new.py').exists()); self.assertIn('error',results[4])

if __name__=='__main__': unittest.main()
