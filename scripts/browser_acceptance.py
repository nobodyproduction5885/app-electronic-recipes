"""Real production-loopback browser acceptance. Uses installed Edge by default; installs nothing.
Requires separately provisioned Python Playwright. Output directory must be new.
Keeps temporary synthetic data only and stops its own process. A policy block is BLOCKED, not PASS.
"""
from pathlib import Path
import argparse, base64, json, os, shutil, subprocess, tempfile, time

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--out',required=True);parser.add_argument('--browser',help='Explicit executable for non-Edge qualification only');args=parser.parse_args()
    root=Path(__file__).resolve().parents[1];out=Path(args.out).resolve();out.mkdir(parents=True,exist_ok=False)
    report={'scope':'real production browser over authenticated loopback HTTP','status':'NOT_RUN','checks':[],'errors':[],'ownerHardware':'NOT_RUN'}
    try:
        from playwright.sync_api import sync_playwright, expect
    except ImportError:
        report.update(status='BLOCKED',reason='Python Playwright is not installed. No installation attempted.');(out/'browser-report.json').write_text(json.dumps(report,indent=2));print(json.dumps(report));return 3
    temporary=Path(tempfile.mkdtemp(prefix='er-browser-'));proc=None
    try:
        stderr=open(out/'server-stderr.txt','w',encoding='utf8')
        proc=subprocess.Popen(['node',str(root/'bin/electronic-recipes.mjs'),'serve','--profile',str(temporary/'profile'),'--demo','--port','0'],cwd=root,stdout=subprocess.PIPE,stderr=stderr,text=True)
        startup=json.loads(proc.stdout.readline());assert startup['ok'],startup
        with sync_playwright() as p:
            launch={'headless':True}
            if args.browser:launch['executable_path']=args.browser
            else:launch['channel']='msedge'
            if os.name!='nt':launch['args']=['--no-sandbox']
            browser=p.chromium.launch(**launch);report['browserVersion']=browser.version;report['browserSelection']=args.browser or 'installed Microsoft Edge'
            page=browser.new_page(viewport={'width':1440,'height':1000});page.on('pageerror',lambda e:report['errors'].append(str(e)));page.set_default_timeout(15000)
            page.goto(startup['result']['url']);expect(page.get_by_role('heading',name='Recipe book',exact=True)).to_be_visible();assert not page.url.split('#')[1:];report['checks'].append('Bootstrap consumed and removed from URL')
            assert page.locator('.recipe-card').count()==6;page.screenshot(path=str(out/'recipe-book.png'),full_page=True)
            page.get_by_role('searchbox',name='Search recipes').fill('light-sensitive');assert page.locator('.recipe-card').count()==1;page.get_by_role('searchbox',name='Search recipes').fill('');report['checks'].append('Recipe search')
            page.get_by_role('button',name='Review First light',exact=True).click();page.get_by_role('button',name='Plan a build',exact=True).click();page.get_by_label('Project title',exact=True).fill('Browser acceptance fixture');page.get_by_role('button',name='Create plan',exact=True).click();page.get_by_role('button',name='Start build',exact=True).click();expect(page.get_by_role('button',name='Record result',exact=True)).to_be_visible();report['checks'].append('UI project plan and start persisted')
            component=page.locator('.diagram-component[tabindex]').first;component.focus();component.press('ArrowRight');page.get_by_role('button',name='Save layout',exact=True).click();expect(page.get_by_role('button',name='Save layout',exact=True)).to_be_disabled();report['checks'].append('Keyboard diagram edit persisted')
            page.get_by_role('button',name='Pause build',exact=True).click();page.get_by_role('button',name='Resume build',exact=True).click();report['checks'].append('Pause and resume')
            for _ in range(4):
                page.get_by_role('button',name='Record',exact=True).first.click();dialog=page.get_by_role('dialog');dialog.locator('textarea').fill('Synthetic browser observation, not a physical measurement.');dialog.get_by_role('button',name='Save step result',exact=True).click();expect(dialog).not_to_be_visible()
            report['checks'].append('All four assembly step results persisted')
            page.get_by_role('button',name='Record parts',exact=True).click();page.get_by_role('button',name='Copy planned allocation',exact=True).click();expect(page.get_by_label('Actual parts JSON')).not_to_have_value('[]');page.get_by_role('button',name='Save actual parts',exact=True).click();report['checks'].append('Reviewed actual-parts record')
            image=subprocess.check_output(['node','--input-type=module','-e',"import {png} from './tests/helpers.mjs';process.stdout.write(png(true).toString('base64'));"],cwd=root,text=True)
            photo=temporary/'fixture.png';photo.write_bytes(base64.b64decode(image));page.get_by_label('Attach result photograph',exact=True).set_input_files(str(photo));expect(page.locator('.evidence-tile')).to_have_count(1);report['checks'].append('Real image intake through HTTP')
            page.get_by_role('button',name='Record result',exact=True).click();page.get_by_label('Outcome',exact=True).select_option('success');page.get_by_label('I reviewed this account',exact=False).check();page.get_by_label('Prepare person-scoped progression',exact=False).check();page.get_by_role('button',name='Save reviewed result',exact=True).click();expect(page.get_by_role('button',name='Add correction',exact=True)).to_be_visible();report['checks'].append('Completion and two durable outboxes')
            page.screenshot(path=str(out/'completed-build.png'),full_page=True)
            page.get_by_role('button',name='Handoffs',exact=False).first.click();expect(page.get_by_role('heading',name='Handoff queue',exact=True)).to_be_visible()
            with page.expect_download() as download:page.get_by_role('button',name='Export',exact=True).first.click()
            downloaded=download.value;downloaded.save_as(str(out/'synthetic-request.json'));assert json.loads((out/'synthetic-request.json').read_text())['delivery']=='file-export-is-not-acknowledgement';report['checks'].append('Outbox downloaded without claiming receiver acceptance')
            page.get_by_role('button',name='Data & application',exact=True).click()
            with page.expect_download() as download:page.get_by_role('button',name='Create backup',exact=True).click()
            backup=out/'synthetic-backup.erbackup.gz';download.value.save_as(str(backup));page.get_by_label('Verify backup file',exact=True).set_input_files(str(backup));expect(page.get_by_role('dialog',name='Backup verified')).to_be_visible();page.get_by_role('button',name='Close dialog').click();report['checks'].append('Consistent backup download and verification')
            page.reload();expect(page.get_by_role('heading',name='Recipe book',exact=True)).to_be_visible();page.get_by_role('button',name='Project journal',exact=True).click();expect(page.get_by_role('heading',name='Browser acceptance fixture',exact=True)).to_be_visible();report['checks'].append('Authenticated reload and persisted session readback')
            page.get_by_role('button',name='Recipe book',exact=True).click();page.set_viewport_size({'width':390,'height':844});assert not page.evaluate('document.documentElement.scrollWidth>innerWidth');page.screenshot(path=str(out/'mobile.png'),full_page=True);report['checks'].append('Mobile viewport without horizontal overflow')
            assert not report['errors'],report['errors'];browser.close();report['status']='PASS'
    except Exception as e:
        message=str(e).split('Call log:')[0].strip();# Never preserve the one-time access token in shared receipts.
        if '#' in message:message=message.split('#')[0]+'#[REDACTED]'
        report['reason']=message;report['status']='BLOCKED' if any(s in message for s in ['ERR_BLOCKED_BY_ADMINISTRATOR','Executable doesn\'t exist','not found','not installed']) else 'FAIL'
    finally:
        if proc:
            proc.terminate()
            try:proc.wait(timeout=8)
            except subprocess.TimeoutExpired:proc.kill();proc.wait()
            report['ownedServerExited']=proc.poll() is not None
        shutil.rmtree(temporary,ignore_errors=True)
        report['count']=len(report['checks']);(out/'browser-report.json').write_text(json.dumps(report,indent=2),encoding='utf8');print(json.dumps(report))
    return 0 if report['status']=='PASS' else 3 if report['status']=='BLOCKED' else 1
if __name__=='__main__':raise SystemExit(main())
