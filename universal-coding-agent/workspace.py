"""Linux workspace I/O using directory descriptors and no-follow opens."""
import errno
import os
import re
import secrets
import stat
from contextlib import contextmanager
from pathlib import Path

MAX = 128 * 1024
DIRECTORY = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
DENIED = {'node_modules', 'venv', '__pycache__', 'dist', 'build', 'secrets', 'credentials'}
SECRET = re.compile(r'(^|[._-])(secret|secrets|credentials|credential|password|token|tokens|private[_-]?key)([._-]|$)', re.I)


class AgentError(Exception):
    pass


def parts(path):
    if not isinstance(path, str) or not path or len(path) > 500 or '\\' in path or ':' in path:
        raise AgentError('Use a short relative workspace path.')
    names = path.split('/')
    for name in names:
        low = name.lower()
        if (not name or name.startswith('.') or not name.isprintable() or low in DENIED
                or SECRET.search(name) or low.endswith(('.pem', '.key', '.p12', '.pfx', '.sqlite', '.db', '.sqlite3'))
                or low in ('id_rsa', 'id_ed25519', 'id_dsa', 'id_ecdsa')):
            raise AgentError('Restricted or invalid path.')
    return names


def safe_dir(parent, name):
    try:
        return os.open(name, DIRECTORY, dir_fd=parent)
    except OSError as exc:
        if exc.errno in (errno.ELOOP, errno.ENOTDIR):
            raise AgentError('Symbolic links and non-directory ancestors are blocked.') from exc
        raise


class Workspace:
    def __init__(self, path):
        self.path = Path(path).expanduser().absolute()
        if '..' in self.path.parts:
            raise AgentError('Select a directory without parent traversal.')
        fd = os.open('/', DIRECTORY)
        try:
            for name in self.path.parts[1:]:
                child = safe_dir(fd, name)
                os.close(fd)
                fd = child
        except BaseException:
            os.close(fd)
            raise
        self.fd = fd

    def close(self):
        os.close(self.fd)

    @contextmanager
    def parent(self, names, create=False):
        fd = os.dup(self.fd)
        try:
            for name in names[:-1]:
                try:
                    child = safe_dir(fd, name)
                except FileNotFoundError:
                    if not create:
                        raise
                    try:
                        os.mkdir(name, 0o700, dir_fd=fd)
                    except FileExistsError:
                        pass
                    child = safe_dir(fd, name)
                os.close(fd)
                fd = child
            yield fd, names[-1]
        finally:
            os.close(fd)

    @staticmethod
    def read_at(parent, name):
        try:
            info = os.stat(name, dir_fd=parent, follow_symlinks=False)
        except FileNotFoundError:
            return None, None
        def allowed(st):
            return stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and st.st_size <= MAX
        if not allowed(info):
            raise AgentError('Only small regular files with one link are supported.')
        try:
            fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
        except OSError as exc:
            if exc.errno == errno.ELOOP:
                raise AgentError('Symbolic links are blocked.') from exc
            raise
        with os.fdopen(fd, 'rb') as source:
            current = os.fstat(fd)
            if not allowed(current) or not os.path.samestat(info, current):
                raise AgentError('File changed during inspection.')
            data = source.read(MAX + 1)
        if len(data) > MAX or b'\x00' in data:
            raise AgentError('Binary or oversized file.')
        try:
            data.decode('utf-8')
        except UnicodeDecodeError as exc:
            raise AgentError('Only UTF-8 text is supported.') from exc
        return data, current.st_mode & 0o777

    def read(self, path):
        names = parts(path)
        try:
            with self.parent(names) as (parent, name):
                return self.read_at(parent, name)[0]
        except FileNotFoundError:
            return None

    def replace(self, path, before, after):
        with self.parent(parts(path), create=before is None) as (parent, name):
            current, mode = self.read_at(parent, name)
            if current != before:
                raise AgentError('Workspace changed. Request a fresh proposal.')
            if after is None:
                os.unlink(name, dir_fd=parent)
            else:
                tmp = '.agent-' + secrets.token_hex(16)
                fd = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600, dir_fd=parent)
                try:
                    with os.fdopen(fd, 'wb') as out:
                        out.write(after)
                        out.flush()
                        if mode is not None:
                            os.fchmod(fd, mode)
                        os.fsync(fd)
                    if self.read_at(parent, name)[0] != before:
                        raise AgentError('Workspace changed during approval.')
                    if before is None:
                        os.link(tmp, name, src_dir_fd=parent, dst_dir_fd=parent, follow_symlinks=False)
                    else:
                        os.replace(tmp, name, src_dir_fd=parent, dst_dir_fd=parent)
                finally:
                    try:
                        os.unlink(tmp, dir_fd=parent)
                    except FileNotFoundError:
                        pass
            os.fsync(parent)

    def list_files(self):
        found = []
        count = 0
        truncated = False

        def walk(fd, prefix):
            nonlocal count, truncated
            # Bound traversal before sorting so large generated trees stay cheap.
            with os.scandir(fd) as entries:
                for entry in entries:
                    count += 1
                    if count > 5000 or len(found) >= 500:
                        truncated = True
                        return
                    path = prefix + entry.name
                    try:
                        parts(path)
                        info = entry.stat(follow_symlinks=False)
                        if stat.S_ISDIR(info.st_mode):
                            child = safe_dir(fd, entry.name)
                            try:
                                walk(child, path + '/')
                            finally:
                                os.close(child)
                            if truncated:
                                return
                        elif stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size <= MAX:
                            found.append(path)
                    except (AgentError, OSError):
                        continue
        walk(self.fd, '')
        return {'files': sorted(found), 'truncated': truncated}
