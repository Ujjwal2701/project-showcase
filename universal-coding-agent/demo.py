"""Start two disposable demo projects and their review dashboard."""
import argparse
from pathlib import Path
import tempfile
import webbrowser

from agent import Agent
from dashboard import Dashboard


EXAMPLES = (
    ("Trail Journal", "distance.py", "Convert a trail distance from km to miles.",
     "def miles(kilometres):\n    return kilometres * 1.60934\n",
     "def miles(kilometres):\n    return kilometres / 1.60934\n",
     "Fix the kilometre-to-mile conversion"),
    ("Reading List", "reading.py", "Count the books still waiting to be read.",
     "def unread(books):\n    return len(books)\n",
     "def unread(books):\n    return sum(1 for book in books if not book['finished'])\n",
     "Count only unfinished books"),
)


def seed(base):
    state = base / 'review.sqlite3'
    roots = []
    for title, name, description, before, after, reason in EXAMPLES:
        root = base / title
        root.mkdir()
        (root / 'README.md').write_text(f'# {title}\n\n{description}\n', encoding='utf-8')
        (root / name).write_text(before, encoding='utf-8')
        agent = Agent(root, state)
        try:
            file = agent.read_file(name)
            agent.propose_write(name, after, reason, file['sha256'])
        finally:
            agent.close()
        roots.append(root)
    return roots, state


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--no-browser', action='store_true')
    parser.add_argument('--port', type=int, default=0)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='uca-demo-') as session:
        roots, state = seed(Path(session))
        with Dashboard(args.port, roots, state) as server:
            print('Open ' + server.origin, flush=True)
            print('Disposable demo. Press Ctrl+C to end the session.', flush=True)
            if not args.no_browser:
                webbrowser.open(server.origin)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == '__main__':
    main()
