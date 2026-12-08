import os
from pathlib import Path
import tempfile
import unittest

from agent import Agent, AgentError
from demo import seed


class ReviewChecks(unittest.TestCase):
    def setUp(self):
        base = tempfile.TemporaryDirectory()
        self.addCleanup(base.cleanup)
        self.base = Path(base.name)
        self.roots, state = seed(self.base)
        self.agent = Agent(self.roots[0], state)
        self.addCleanup(self.agent.close)
        self.item = self.agent.pending()[0]
        self.ident = self.item['id']
        self.path = self.roots[0] / self.item['path']

    def test_verify_matches_disk_and_detects_later_edit(self):
        with self.assertRaises(AgentError):
            self.agent.verify(self.ident)
        self.agent.decide(self.ident, True)
        self.assertTrue(self.agent.verify(self.ident)['matches'])
        self.path.write_text('separate edit\n')
        self.assertFalse(self.agent.verify(self.ident)['matches'])
        self.path.unlink()
        self.assertIsNone(self.agent.verify(self.ident)['actual'])

    def test_leaf_link_substitution_blocks_approval(self):
        self.path.unlink()
        outside = self.base / 'other.txt'
        outside.write_text('preserve')
        self.path.symlink_to(outside)
        with self.assertRaises(AgentError):
            self.agent.decide(self.ident, True)
        self.assertEqual(outside.read_text(), 'preserve')
        self.assertEqual(self.agent.status(self.ident)['status'], 'pending')

    def test_parent_link_substitution_blocks_creation(self):
        proposal = self.agent.propose_write('src/new.py', 'x = 1\n', 'Add fixture', None)
        outside = self.base / 'elsewhere'
        outside.mkdir()
        (self.roots[0] / 'src').symlink_to(outside, target_is_directory=True)
        with self.assertRaises(AgentError):
            self.agent.decide(proposal['id'], True)
        self.assertEqual(list(outside.iterdir()), [])

    def test_root_symlink_refused(self):
        alias = self.base / 'alias'
        alias.symlink_to(self.roots[0], target_is_directory=True)
        with self.assertRaises(AgentError):
            Agent(alias, self.base / 'second.sqlite3')

    def test_directory_symlink_blocks_rollback(self):
        root = self.roots[0]
        (root / 'src').mkdir()
        item = self.agent.propose_write('src/new.py', 'x = 1\n', 'Add fixture', None)
        self.agent.decide(item['id'], True)
        (root / 'src').rename(self.base / 'parked')
        (root / 'src').symlink_to(self.base / 'parked')
        with self.assertRaises(AgentError):
            self.agent.rollback(item['id'])
        self.assertTrue((self.base / 'parked/new.py').is_file())

    def test_permission_bits_survive(self):
        self.path.chmod(0o750)
        self.agent.decide(self.ident, True)
        self.assertEqual(os.stat(self.path).st_mode & 0o777, 0o750)

    def test_reject_stale_review_without_writing(self):
        self.path.write_text('newer\n')
        with self.assertRaises(AgentError):
            self.agent.preview(self.ident)
        self.agent.decide(self.ident, False)
        self.assertEqual(self.path.read_text(), 'newer\n')

    def test_reopen_after_interruption_reconciles_approved_bytes(self):
        from unittest.mock import patch
        original = self.agent.files.replace

        def interrupted(*args):
            original(*args)
            raise OSError('simulated interruption after replace')

        with patch.object(self.agent.files, 'replace', side_effect=interrupted):
            with self.assertRaises(OSError):
                self.agent.decide(self.ident, True)
        recovered = Agent(self.roots[0], self.agent.state)
        self.addCleanup(recovered.close)
        self.assertEqual(recovered.status(self.ident)['status'], 'applied')
        self.assertTrue(recovered.verify(self.ident)['matches'])
        recovered.rollback(self.ident)
        self.assertIn('*', self.path.read_text())
