import contextlib
import importlib.util
import io
from pathlib import Path
import subprocess
import unittest
from unittest import mock

SOURCE = Path(__file__).parents[1] / 'docker/web/refresh-wine-theme.py'
spec = importlib.util.spec_from_file_location('refresh_wine_theme', SOURCE)
theme = importlib.util.module_from_spec(spec)
spec.loader.exec_module(theme)
RECIPE = {'wine_paths': lambda data: ('wine', 'wineserver'), 'environment': lambda data, prefix: {}}


class ThemeRefresh(unittest.TestCase):
    def refresh(self, visible, helper=None, clock=None):
        """Run main() with a scripted dialog and helper, returning (helper calls, log)."""
        output = io.StringIO()
        with mock.patch.object(theme.runpy, 'run_path', return_value=RECIPE), \
             mock.patch.object(theme, 'dialog_visible', side_effect=visible), \
             mock.patch.object(theme.time, 'monotonic', side_effect=clock or (lambda: 0)), \
             mock.patch.object(theme.time, 'sleep'), \
             mock.patch.object(theme.subprocess, 'run', return_value=helper) as run, \
             contextlib.redirect_stderr(output):
            theme.main()
        return run.call_count, output.getvalue()

    def test_waits_for_a_slow_dialog_before_starting_the_helper(self):
        done = subprocess.CompletedProcess([], 0, stderr=f'q-sys-designer: {theme.REFRESHED}\n')
        calls, log = self.refresh([False] * 100 + [True], done)
        self.assertEqual(calls, 1)
        self.assertEqual(log, done.stderr)

    def test_logs_when_no_dialog_appears(self):
        calls, log = self.refresh(lambda: False, clock=[0, theme.WAIT_SECONDS - 1, theme.WAIT_SECONDS])
        self.assertEqual(calls, 0)
        self.assertIn(f'no dialog appeared within {theme.WAIT_SECONDS} seconds', log)

    def test_reports_a_helper_that_did_nothing_or_failed(self):
        _, log = self.refresh([True], subprocess.CompletedProcess([], 0, stderr=''))
        self.assertIn('was not refreshed', log)
        with self.assertRaisesRegex(SystemExit, 'status 1'):
            self.refresh([True], subprocess.CompletedProcess([], 1, stderr=''))


if __name__ == '__main__':
    unittest.main()
