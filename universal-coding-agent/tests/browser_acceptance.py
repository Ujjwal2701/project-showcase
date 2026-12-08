"""Exercise the dashboard on loopback with an optional Playwright development install."""
from pathlib import Path
import os
import sys
import tempfile
from threading import Thread

from playwright.sync_api import sync_playwright, expect

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from dashboard import Dashboard
from demo import seed


def check():
    with tempfile.TemporaryDirectory(prefix='uca-review-') as tmp:
        roots, state = seed(Path(tmp))
        with Dashboard(0, roots, state) as server, sync_playwright() as driver:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            browser = driver.chromium.launch(executable_path=os.environ.get('CHROMIUM_BINARY'), args=['--disable-background-networking', '--disable-gpu'])
            try:
                page = browser.new_page(viewport={'width': 1080, 'height': 810}, device_scale_factor=1)
                errors = []
                page.on('pageerror', lambda exc: errors.append(str(exc)))
                page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(server.origin + '/') else route.abort())
                page.goto(server.origin)
                def press(label):
                    page.get_by_role('button', name=label, exact=True).click()
                def nav(tab):
                    page.locator(f'nav [data-tab="{tab}"]').click()
                def dialog(accept):
                    page.once('dialog', lambda d: d.accept() if accept else d.dismiss())
                project = page.get_by_label('Workspace', exact=True)
                expect(page.locator('#filename')).to_have_text('distance.py')
                project.select_option(label='Reading List')
                expect(page.locator('#filename')).to_have_text('reading.py')
                press('README.md')
                expect(page.locator('#code')).to_have_value('# Reading List\n\nCount the books still waiting to be read.\n')
                project.select_option(label='Trail Journal')
                expect(page.locator('#filename')).to_have_text('distance.py')
                target = roots[0] / 'distance.py'
                before = target.read_bytes()
                nav('reviews')
                press('Review diff')
                expect(page.locator('#diff')).to_contain_text('+    return kilometres / 1.60934')
                dialog(False)
                press('Approve and apply')
                expect(page.locator('#reviewDetail')).to_be_visible()
                assert target.read_bytes() == before
                dialog(True)
                press('Approve and apply')
                expect(page.locator('#receiptTitle')).to_have_text('Verified on disk')
                assert page.locator('#actual').inner_text() == page.locator('#expected').inner_text()
                assert target.read_text() == 'def miles(kilometres):\n    return kilometres / 1.60934\n'
                press('Inspect file')
                expect(page.locator('#code')).to_have_value(target.read_text())
                target.write_text('# later local edit\n')
                nav('activity')
                press('Verify')
                expect(page.locator('#receiptTitle')).to_have_text('File differs from the approved change')
                project.select_option(label='Reading List')
                second = roots[1] / 'reading.py'
                before = second.read_bytes()
                nav('reviews')
                press('Review diff')
                expect(page.locator('#approve')).to_be_enabled()
                dialog(True)
                press('Reject')
                expect(page.locator('#reviewList')).to_contain_text('No pending changes')
                assert second.read_bytes() == before
                nav('editor')
                page.locator('#code').fill('# proposed by editor\n')
                page.get_by_label('Reason for change').fill('Exercise the editor')
                press('Propose change')
                expect(page.locator('#diff')).to_contain_text('+# proposed by editor')
                second.write_text('# changed elsewhere\n')
                dialog(True)
                press('Approve and apply')
                expect(page.locator('#notice')).to_contain_text('File changed')
                assert second.read_text() == '# changed elsewhere\n'
                press('Review diff')
                expect(page.locator('#approve')).to_be_disabled()
                dialog(True)
                press('Reject')
                expect(page.locator('#reviewList')).to_contain_text('No pending changes')
                page.set_viewport_size({'width':390,'height':844})
                nav('editor')
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                assert not errors, errors
                print('Chromium passed selection, inspection, diff, cancel, approve, byte verification, post-apply drift, rejection, editor proposal, stale refusal, and 390 px layout.')
            finally:
                browser.close()
                server.shutdown()
                thread.join()


if __name__ == '__main__':
    check()
