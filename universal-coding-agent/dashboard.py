"""Loopback-only Coding Agent dashboard. No third-party dependencies."""
import argparse, json, os, secrets, sqlite3, time, uuid, webbrowser
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from agent import Agent, AgentError

ASSETS = Path(__file__).resolve().parent / 'static'
MAX_BODY = 1024 * 1024

class Dashboard(ThreadingHTTPServer):
    daemon_threads = True
    def __init__(self, port, workspaces, state):
        self.projects = {str(i): Path(p).expanduser().absolute() for i,p in enumerate(workspaces)}
        self.state = Path(state).expanduser().resolve()
        self.identities = {}
        for key, root in self.projects.items():
            with closing(Agent(root, self.state)) as agent:
                self.identities[key] = os.fstat(agent.files.fd)
        self.csrf = secrets.token_urlsafe(32)
        super().__init__(('127.0.0.1', port), Handler)
        self.origin = f'http://127.0.0.1:{self.server_port}'
        with closing(sqlite3.connect(self.state)) as db, db:
            db.execute('CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, root TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL, created REAL NOT NULL)')

class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args): pass
    def reply(self, status, body, content_type='application/json; charset=utf-8'):
        if isinstance(body,dict) or isinstance(body,list): body=json.dumps(body,ensure_ascii=True).encode()
        self.send_response(status)
        self.send_header('Content-Type',content_type)
        self.send_header('Content-Length',str(len(body)))
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('X-Frame-Options','DENY')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
        self.end_headers(); self.wfile.write(body)
    def dispatch(self, method):
        expected=self.server.origin.removeprefix('http://')
        if self.headers.get('Host') != expected or self.headers.get('Sec-Fetch-Site') == 'cross-site':
            return self.reply(403,{'error':'Untrusted request.'})
        u=urlsplit(self.path); q=parse_qs(u.query); data={}
        if method=='POST':
            if self.headers.get('Origin') != self.server.origin or not secrets.compare_digest(self.headers.get('X-Agent-Token',''),self.server.csrf):
                return self.reply(403,{'error':'Invalid origin or approval token.'})
            if self.headers.get('Content-Type','').split(';')[0]!='application/json':
                return self.reply(415,{'error':'JSON required.'})
            size=int(self.headers.get('Content-Length','0'))
            if not 0 < size <= MAX_BODY: return self.reply(413,{'error':'Invalid body size.'})
            data=json.loads(self.rfile.read(size))
            if not isinstance(data,dict): raise AgentError('Expected a JSON object.')
        if method=='GET' and u.path in ('/','/app.js','/style.css'):
            name,ct={'/':('index.html','text/html'),'/app.js':('app.js','text/javascript'),'/style.css':('style.css','text/css')}[u.path]
            return self.reply(200,(ASSETS/name).read_bytes(),ct+'; charset=utf-8')
        if method=='GET' and u.path=='/api/session':
            return self.reply(200,{'token':self.server.csrf,'projects':[{'id':k,'name':v.name,'path':str(v)} for k,v in self.server.projects.items()]})
        project=data.get('project') if method=='POST' else q.get('project',[''])[0]
        if not isinstance(project,str) or project not in self.server.projects: raise AgentError('Select a configured project.')
        a=Agent(self.server.projects[project], self.server.state, self.server.identities[project])
        try:
            if method=='GET':
                if u.path=='/api/files': result=a.list_files()
                elif u.path=='/api/file': result=a.read_file(q.get('path',[''])[0])
                elif u.path=='/api/verify': result=a.verify(q.get('id',[''])[0])
                elif u.path=='/api/history': result=a.history()
                elif u.path=='/api/preview': result={'diff':a.preview(q.get('id',[''])[0])}
                elif u.path=='/api/tasks': result=[dict(r) for r in a.db.execute('SELECT id,title,status,created FROM tasks WHERE root=? ORDER BY created DESC LIMIT 300',(str(a.root),))]
                else: return self.reply(404,{'error':'Unknown endpoint.'})
            else:
                if u.path=='/api/propose': result=a.propose_write(data.get('path'),data.get('content'),data.get('reason'),data.get('expected_sha256'))
                elif u.path=='/api/decide':
                    if data.get('decision') not in ('approve','reject'): raise AgentError('Invalid decision.')
                    result=a.decide(data.get('id'),data['decision']=='approve')
                elif u.path=='/api/rollback': result=a.rollback(data.get('id'))
                elif u.path=='/api/task':
                    title=data.get('title'); status=data.get('status'); ident=data.get('id')
                    with a.db:
                        if ident is None:
                            if not isinstance(title,str) or not title.strip() or len(title)>300: raise AgentError('Enter a task title (1–300 characters).')
                            ident=uuid.uuid4().hex
                            a.db.execute('INSERT INTO tasks VALUES (?,?,?,?,?)',(ident,str(a.root),title.strip(),'todo',time.time()))
                        else:
                            if status not in ('todo','doing','done') or not isinstance(ident,str): raise AgentError('Invalid task status.')
                            if not a.db.execute('UPDATE tasks SET status=? WHERE id=? AND root=?',(status,ident,str(a.root))).rowcount: raise AgentError('Task not found.')
                    result={'id':ident}
                else: return self.reply(404,{'error':'Unknown endpoint.'})
            return self.reply(200,result)
        finally: a.close()
    def run_request(self, method):
        try: self.dispatch(method)
        except (AgentError,ValueError,TypeError,OSError,sqlite3.Error) as e: self.reply(400,{'error':str(e)})
        except Exception: self.reply(500,{'error':'Internal error.'})
    def do_GET(self): self.run_request('GET')
    def do_POST(self): self.run_request('POST')

def main():
    p=argparse.ArgumentParser(description=__doc__); p.add_argument('--workspace',action='append',required=True); p.add_argument('--state',default=str(Path.home()/'.local-coding-agent'/'proposals.sqlite3')); p.add_argument('--port',type=int,default=8765); p.add_argument('--no-browser',action='store_true'); args=p.parse_args()
    with Dashboard(args.port,args.workspace,args.state) as server:
        print('Coding Agent: '+server.origin,flush=True)
        if not args.no_browser: webbrowser.open(server.origin)
        try: server.serve_forever()
        except KeyboardInterrupt: pass
if __name__=='__main__': main()
