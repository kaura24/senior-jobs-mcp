"""Run against the local web adapter with simulated API transport. No production key."""
import json, os, shutil, statistics, subprocess, time, sys
from pathlib import Path
from playwright.sync_api import sync_playwright
base = Path(__file__).resolve().parent
data = json.loads(Path(sys.argv[1]).read_text())
server = subprocess.Popen(["node", "server.js"], cwd=base, env={**os.environ,"PORT":"18273","BMA_API_KEY":"","BMA_RUN_URL":""})
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN'),args=['--no-sandbox'])
  for width in (320,390,768,1366):
   page=browser.new_page(viewport={"width":width,"height":854})
   page.set_default_timeout(2500)
   page.add_init_script("""window.speechLog=[];
    Object.defineProperty(window,'speechSynthesis',{value:{cancel(){},speak(u){speechLog.push(u.text)}}});
    window.SpeechSynthesisUtterance=class {constructor(text){this.text=text}};
    window.SpeechRecognition=class {start(){setTimeout(()=>{this.onresult({results:[[{transcript:'포항 운전'}]]});this.onend()},20)}};
    """)
   errors=[]
   page.on("pageerror",lambda e: errors.append(str(e)))
   calls=[]
   def mock(route):
    q=route.request.post_data_json["query"]
    calls.append(q)
    if q=="오류":
     route.fulfill(status=502,json={})
    else:
     route.fulfill(json={"answer":data.get(q,"수집한 목록에 일치하는 공고가 없습니다.")})
   page.route("**/ask",mock)
   page.goto("http://127.0.0.1:18273")
   def check():
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
    assert page.evaluate("[...document.querySelectorAll('button,a,select,input')].filter(b=>b.offsetWidth).every(b=>b.getBoundingClientRect().height>=44)")
    assert not errors,errors
   def click(name):
    page.get_by_role('button',name=name,exact=True).first.click()
   def count(n):
    page.wait_for_function("n=>document.querySelectorAll('article').length===n",arg=n)
    check()
   check()
   page.select_option("#area","포항")
   click('일자리 찾기');count(2)
   assert len(page.locator('a[href^="tel:"]').all())==2
   assert page.get_by_text('원문 보기',exact=True).count()==2
   click('상세 보기');count(1);assert '시급' in page.locator('#cards').inner_text()
   click('목록으로');count(2);assert calls.count('포항')==1
   click('비교 선택');click('비교 선택');click('두 공고 비교하기');count(2)
   assert '두 공고 비교' in page.locator('#status').inner_text()
   click('목록으로');click('운전');click('일자리 찾기');count(1)
   assert '운전원' in page.locator('#cards').inner_text()
   click('처음부터');count(0)
   page.fill('#query','오류');click('일자리 찾기');click('다시 시도')
   page.wait_for_selector('#tools button:visible')
   assert calls.count('오류')==2
   page.fill('#query','부산');click('일자리 찾기')
   page.wait_for_function("document.querySelector('#status').innerText.includes('없습니다')")
   check()
   click('말하기')
   page.wait_for_function("document.querySelector('#query').value==='포항 운전'")
   click('읽어주기 꺼짐')
   click('일자리 찾기');count(1)
   assert '운전원' in page.evaluate("speechLog.at(-1)")
   click('읽어주기 켜짐')
   page.evaluate("Object.defineProperty(window,'webkitSpeechRecognition',{value:undefined});Object.defineProperty(window,'SpeechRecognition',{value:undefined})")
   click('말하기');assert '키보드' in page.inner_text('#tip')
   page.select_option('#area','포항');click('전체');click('일자리 찾기');count(2)
   before=len(calls)
   frames=page.evaluate("""async()=>{const times=[];for(let i=0;i<20;i++){
     const start=performance.now();document.querySelector('#form').requestSubmit();
     await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
     if(document.querySelectorAll('#cards article').length!==2)throw Error('wrong result count');
     times.push(performance.now()-start)
   }return times}""")
   assert len(calls)==before
   print('Repeat, no network, median %.1f ms, p95 %.1f ms'%(statistics.median(frames),sorted(frames)[18]))
   if len(sys.argv)>2:
    page.goto(Path(sys.argv[2]).resolve().as_uri());count(2)
    click('상세 보기');count(1);click('목록으로');count(2)
    click('운전');click('일자리 찾기');count(1)
    assert '운전원' in page.locator('#cards').inner_text()
    click('전체');click('일자리 찾기');count(2)
    if width in (390,1366):page.screenshot(path='/tmp/qa'+str(width)+'.png',full_page=True)
   print(width,'layout, cards, contact, link, compare, return, filters, retry, empty, speech fallback PASS')
   page.close()
  browser.close()
finally:
 server.terminate();server.wait()
