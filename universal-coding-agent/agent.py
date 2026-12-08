"""Local coding agent core. Python 3.10+, standard library only."""
import argparse
from contextlib import contextmanager
import difflib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import time
import uuid

from workspace import AgentError, MAX, Workspace

class Agent:
    def __init__(self, workspace, state, expected_identity=None):
        self.root = Path(workspace).expanduser().absolute()
        self.state = Path(state).expanduser().resolve()
        if self.state == self.root or self.root in self.state.parents:
            raise AgentError('State database must be outside the workspace.')
        self.files = Workspace(self.root)
        try:
            if expected_identity is not None and not os.path.samestat(expected_identity, os.fstat(self.files.fd)):
                raise AgentError('Workspace directory changed. Restart and select it again.')
            self._open_state()
        except BaseException:
            self.files.close()
            raise

    def _open_state(self):
        self.state.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(self.state, os.O_CREAT | os.O_WRONLY, 0o600)
        os.close(fd)
        self.db = sqlite3.connect(self.state, timeout=10)
        self.db.row_factory = sqlite3.Row
        self.db.execute('''CREATE TABLE IF NOT EXISTS proposals (
            id TEXT PRIMARY KEY, root TEXT NOT NULL, path TEXT NOT NULL,
            before_hash TEXT, after_text TEXT NOT NULL, reason TEXT NOT NULL,
            status TEXT NOT NULL, created REAL NOT NULL)''')
        self.db.execute('''CREATE TABLE IF NOT EXISTS snapshots (
            id TEXT PRIMARY KEY, before_content BLOB, after_hash TEXT NOT NULL)''')
        self.db.commit()
        self.lock_fd = os.open(self.state, os.O_RDONLY)
        with self.operation():
            pass

    @contextmanager
    def operation(self):
        # Serialize both transports across the filesystem and SQLite commits.
        # A durable transitional status records the user's decision before I/O.
        fcntl.flock(self.lock_fd, fcntl.LOCK_EX)
        try:
            query = """SELECT p.*, s.after_hash FROM proposals p JOIN snapshots s USING(id)
                       WHERE root=? AND status IN ('applying','restoring')"""
            with self.db:
                for row in self.db.execute(query, (str(self.root),)).fetchall():
                    try:
                        current = digest(self.files.read(row['path']))
                        if current == row['after_hash']:
                            status = 'applied'
                        elif current == row['before_hash']:
                            status = 'pending' if row['status'] == 'applying' else 'rolled_back'
                        else:
                            status = 'needs_inspection'
                    except (OSError, AgentError):
                        status = 'needs_inspection'
                    self.db.execute('UPDATE proposals SET status=? WHERE id=?', (status, row['id']))
                    if status == 'pending':
                        self.db.execute('DELETE FROM snapshots WHERE id=?', (row['id'],))
            yield
        finally:
            fcntl.flock(self.lock_fd, fcntl.LOCK_UN)

    def close(self):
        os.close(self.lock_fd)
        self.db.close()
        self.files.close()

    def list_files(self):
        return self.files.list_files()

    def read_file(self, path):
        data = self.files.read(path)
        if data is None: raise AgentError('File does not exist.')
        return {'path': path, 'content': data.decode('utf-8'), 'sha256': digest(data)}

    def propose_write(self, path, content, reason, expected_sha256):
        if not isinstance(content, str) or not isinstance(reason, str) or not reason.strip() or len(reason) > 2000:
            raise AgentError('Provide text content and a short reason.')
        new = content.encode('utf-8')
        if len(new) > MAX or b'\0' in new:
            raise AgentError('Invalid or oversized proposed content.')
        old = self.files.read(path)
        current = digest(old)
        if current != expected_sha256:
            raise AgentError('File changed or expected hash is incorrect. Read again; use null for a new file.')
        if old == new: raise AgentError('No changes to propose.')
        ident = uuid.uuid4().hex
        with self.db:
            self.db.execute('INSERT INTO proposals VALUES (?,?,?,?,?,?,?,?)',
                (ident, str(self.root), path, current, content, reason, 'pending', time.time()))
        return {'id': ident, 'status': 'pending', 'path': path, 'diff': make_diff(path, old, content)}

    def lookup(self, ident):
        if not isinstance(ident, str) or not re.fullmatch(r'[a-f0-9]{32}', ident):
            raise AgentError('Invalid proposal ID.')
        row = self.db.execute('SELECT * FROM proposals WHERE id=? AND root=?', (ident,str(self.root))).fetchone()
        if row is None: raise AgentError('Proposal not found.')
        return row

    def status(self, ident):
        r = self.lookup(ident)
        return {k:r[k] for k in ('id','path','reason','status','created')}

    def pending(self):
        return [self.status(r['id']) for r in self.db.execute('SELECT id FROM proposals WHERE root=? AND status=? ORDER BY created', (str(self.root),'pending'))]

    def preview(self, ident):
        r = self.lookup(ident)
        if r['status'] != 'pending': raise AgentError('Proposal is not pending.')
        old = self.files.read(r['path'])
        if digest(old) != r['before_hash']: raise AgentError('File changed; reject and request a fresh proposal.')
        return make_diff(r['path'], old, r['after_text'])

    def decide(self, ident, approve):
        with self.operation():
            row = self.lookup(ident)
            if row['status'] != 'pending':
                raise AgentError('Proposal is not pending.')
            if approve:
                old = self.files.read(row['path'])
                if digest(old) != row['before_hash']:
                    raise AgentError('File changed. Request a new proposal.')
                new = row['after_text'].encode('utf-8')
                with self.db:
                    self.db.execute('INSERT INTO snapshots VALUES (?,?,?)', (ident, old, digest(new)))
                    self.db.execute("UPDATE proposals SET status='applying' WHERE id=?", (ident,))
                self.files.replace(row['path'], old, new)
            with self.db:
                status = 'applied' if approve else 'rejected'
                self.db.execute('UPDATE proposals SET status=? WHERE id=?', (status, ident))
        return self.status(ident)

    def verify(self, ident):
        row = self.lookup(ident)
        if row['status'] != 'applied':
            raise AgentError('Only applied changes can be verified.')
        expected = digest(row['after_text'].encode('utf-8'))
        actual = digest(self.files.read(row['path']))
        return {'path': row['path'], 'expected': expected, 'actual': actual,
                'matches': actual == expected}

    def history(self):
        return [dict(r) for r in self.db.execute("SELECT p.id,p.path,p.reason,p.status,p.created,s.id IS NOT NULL AS rollback_available FROM proposals p LEFT JOIN snapshots s ON p.id=s.id WHERE p.root=? ORDER BY p.created DESC LIMIT 300", (str(self.root),))]

    def rollback(self, ident):
        with self.operation():
            row = self.lookup(ident)
            snap = self.db.execute('SELECT * FROM snapshots WHERE id=?', (ident,)).fetchone()
            if row['status'] != 'applied' or snap is None:
                raise AgentError('No rollback snapshot for this applied change.')
            current = self.files.read(row['path'])
            if digest(current) != snap['after_hash']:
                raise AgentError('File changed after approval. Rollback refused.')
            with self.db:
                self.db.execute("UPDATE proposals SET status='restoring' WHERE id=?", (ident,))
            self.files.replace(row['path'], current, snap['before_content'])
            with self.db:
                self.db.execute("UPDATE proposals SET status='rolled_back' WHERE id=?", (ident,))
        return self.status(ident)

def digest(data):
    return None if data is None else hashlib.sha256(data).hexdigest()

def make_diff(path, old, new):
    # Retain trailing-newline distinctions in the review, unlike ordinary splitlines().
    def lines(s):
        if not s: return []
        return [line if line.endswith('\n') else line+'\n\\ No newline at end of file\n' for line in s.splitlines(keepends=True)]
    return ''.join(difflib.unified_diff(lines((old or b'').decode('utf-8')),lines(new),fromfile='a/'+path,tofile='b/'+path))

def safe_terminal(s):
    return ''.join(c if c in '\n\t' or (c.isprintable() and c not in '\u2028\u2029') else ascii(c)[1:-1] for c in s)

def parser():
    p = argparse.ArgumentParser(description='Local Coding Agent')
    p.add_argument('--workspace', required=True)
    p.add_argument('--state', default=str(Path.home()/'.local-coding-agent'/'proposals.sqlite3'))
    return p

def main():
    p=parser(); sub=p.add_subparsers(dest='command',required=True)
    sub.add_parser('list'); sub.add_parser('pending')
    for name in ('read','review','reject'):
        q=sub.add_parser(name); q.add_argument('value')
    q=sub.add_parser('propose'); q.add_argument('path'); q.add_argument('source'); q.add_argument('--reason',required=True); q.add_argument('--expected-sha256',default=None)
    a=p.parse_args(); agent=None
    try:
        agent=Agent(a.workspace,a.state)
        if a.command=='review':
            print(json.dumps(agent.status(a.value),indent=2)); print(safe_terminal(agent.preview(a.value)))
            if input('Type APPLY to approve this exact change: ')!='APPLY':
                print('Left pending.'); return
            result=agent.decide(a.value,True)
        elif a.command=='reject': result=agent.decide(a.value,False)
        elif a.command=='pending': result=agent.pending()
        elif a.command=='list': result=agent.list_files()
        elif a.command=='read': result=agent.read_file(a.value)
        else: result=agent.propose_write(a.path,agent.read_file(a.source)['content'],a.reason,a.expected_sha256)
        print(json.dumps(result,indent=2))
    except (AgentError,OSError,ValueError,sqlite3.Error) as e: p.exit(1, 'Error: '+safe_terminal(str(e))+'\n')
    finally:
        if agent: agent.close()

if __name__=='__main__': main()
