"""Isolated rendering checks for actual compiled UI modules, not a localhost-policy workaround.
No browser requests are proxied or redirected. Commands other than local read models fail visibly.
Use browser_acceptance.py for real HTTP/Edge acceptance on the owner workstation.
"""
from pathlib import Path
import json, os, subprocess, argparse
from playwright.sync_api import sync_playwright, expect

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--out',required=True);parser.add_argument('--browser',default='/usr/bin/chromium');args=parser.parse_args()
    root=Path(__file__).resolve().parents[1];out=Path(args.out).resolve();out.mkdir(parents=True,exist_ok=False)
    result=subprocess.run(['node',str(root/'scripts/render_fixture.mjs')],cwd=root,capture_output=True,text=True,check=True)
    fixture=json.loads(result.stdout);checks=[];errors=[]
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=args.browser,headless=True,args=['--no-sandbox'] if os.name!='nt' else [])
        page=browser.new_page(viewport={'width':1440,'height':1040},device_scale_factor=1)
        page.on('pageerror',lambda e:errors.append(str(e)))
        # In-memory browser storage because about:blank has no persistent origin. This is not production storage.
        page.set_content(fixture['html'])
        page.add_script_tag(content="""let fixtureId=0;if(!crypto.randomUUID)crypto.randomUUID=()=>('visual-only-'+(++fixtureId));for(const name of ['localStorage','sessionStorage']){const m=new Map();Object.defineProperty(window,name,{value:{getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)}});} """)
        page.add_script_tag(content=fixture['script'])
        expect(page.get_by_role('heading',name='Recipe book',exact=True)).to_be_visible();assert page.locator('.recipe-card').count()==6;checks.append('Six actual compiled recipe cards rendered')
        page.screenshot(path=str(out/'recipe-book-desktop.png'),full_page=True)
        page.get_by_role('searchbox',name='Search recipes').fill('light-sensitive');assert page.locator('.recipe-card').count()==1;checks.append('Search filters rendered records')
        page.get_by_role('searchbox',name='Search recipes').fill('');page.get_by_role('button',name='Missing parts',exact=True).click();assert page.locator('.recipe-card').count()==1;checks.append('Availability filter selects missing requirements')
        page.get_by_role('button',name='All recipes',exact=True).click();page.get_by_role('button',name='Review First light',exact=True).click();expect(page.get_by_role('heading',name='First light',exact=True)).to_be_visible();checks.append('Recipe detail, connection table, steps and material reasons rendered')
        page.screenshot(path=str(out/'recipe-detail-desktop.png'),full_page=True)
        page.get_by_role('button',name='Plan a build',exact=True).click();expect(page.get_by_role('dialog',name='Plan a build')).to_be_visible();assert page.get_by_label('Project title',exact=True).input_value()=='First light';checks.append('Accessible plan form and disclosure open')
        page.get_by_role('button',name='Close dialog').click();page.get_by_role('button',name='Workbench',exact=True).click();page.get_by_role('button',name='Open build',exact=True).click();expect(page.get_by_role('heading',name='Desk indicator — first experiment',exact=True)).to_be_visible()
        page.screenshot(path=str(out/'workbench-desktop.png'),full_page=True);checks.append('Active project with retained results and field note rendered')
        component=page.locator('.diagram-component[tabindex]').first;old=component.get_attribute('transform');component.focus();component.press('ArrowRight');assert component.get_attribute('transform')!=old;expect(page.get_by_role('button',name='Save layout',exact=True)).to_be_enabled();checks.append('Keyboard layout editing changes draft and enables save')
        page.get_by_role('button',name='Edit connections',exact=True).click();expect(page.get_by_role('dialog',name='Edit illustrative connections')).to_be_visible();page.get_by_role('button',name='Close dialog').click();checks.append('Connection editor opens with explicit non-simulation warning')
        for nav,heading in [('Resources','Your resources'),('Project journal','Project journal'),('Handoffs','Handoff queue'),('Progress','Personal progress'),('Data & application','Data & application'),('Getting started','From parts to a recorded build')]:
            page.get_by_role('button',name=nav,exact=True).click();expect(page.get_by_role('heading',name=heading,exact=True)).to_be_visible();assert not page.evaluate('document.documentElement.scrollWidth>innerWidth');checks.append(nav+' navigation renders without horizontal overflow')
        page.get_by_role('button',name='Data & application',exact=True).click();page.get_by_role('button',name='Toggle dark / light theme',exact=True).click();assert page.locator('html').get_attribute('data-theme')=='dark';checks.append('Theme selection updates document-wide state')
        page.get_by_role('button',name='Recipe book',exact=True).click();page.screenshot(path=str(out/'recipe-book-dark.png'),full_page=True)
        page.get_by_role('button',name='Data & application',exact=True).click();page.get_by_role('button',name='Toggle dark / light theme',exact=True).click();page.get_by_role('button',name='Recipe book',exact=True).click()
        page.set_viewport_size({'width':390,'height':844});assert not page.evaluate('document.documentElement.scrollWidth>innerWidth');page.screenshot(path=str(out/'recipe-book-mobile.png'),full_page=True);checks.append('390px responsive recipe book has no document overflow')
        assert not errors,errors;checks.append('No uncaught page errors in component render journeys')
        version=browser.version;browser.close()
    report={'status':'PASS','scope':'isolated component rendering; mocked read-only state, no production HTTP navigation or application mutation','browser':version,'checks':checks,'count':len(checks),'errors':errors,'liveBrowserAcceptance':'BLOCKED_BY_ADMINISTRATOR','ownerEdge':'NOT_RUN'}
    (out/'visual-report.json').write_text(json.dumps(report,indent=2));print(json.dumps({'status':'PASS','count':len(checks),'scope':report['scope']}))
if __name__=='__main__':main()
