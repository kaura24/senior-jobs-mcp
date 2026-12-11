'use strict';
const {parse} = require('parse5');

// Never follow provider-supplied URLs. Matching the ID in a URL alone is insufficient.
function workUrl(id) {
  if (!/^K[A-Z0-9]{5}\d{10}$/.test(id)) return null;
  return 'https://www.work24.go.kr/wk/a/b/1500/empDetailAuthView.do?infoTypeCd=VALIDATION&infoTypeGroup=tb_workinfoworknet&wantedAuthNo=' + id;
}
function extract(html, id) {
  const url = workUrl(id);
  if (!url) return null;
  const rows = [];
  function walk(el) {
    if (['script','style','noscript','template'].includes(el.tagName)) return '';
    if (el.nodeName === '#text') return el.value;
    const children = el.childNodes || [];
    const texts = children.map(walk);
    if (el.tagName === 'tr') rows.push(texts.filter((_,i)=>['th','td'].includes(children[i].tagName))
      .map(x=>x.replace(/\s+/g,' ').trim()));
    return texts.join(' ');
  }
  walk(parse(html));
  const field = key => {
    for (const r of rows) {
      const i = r.findIndex(x=>x.replace(/\s/g,'').startsWith(key));
      if (i >= 0 && r[i+1]) return r[i+1];
    }
    return '';
  };
  if (!field('구인인증번호').split(/\s+/).includes(id)) return null;
  const salary = field('임금조건');
  const hours = field('근무시간').match(/(?:닫기\s*[:：]?\s*|소정근로시간\s*[:：]?\s*)(\d{1,2}(?:\.\d+)?\s*시간(?:\s*\d+분)?)/);
  const days = field('근무형태').match(/주\s*\d+\s*일\s*근무/);
  return {url, salary:/^(월급|시급|일급|연봉|주급).{0,80}원/.test(salary) ? salary.slice(0,90) : null,
    workTime:[hours && '주 '+hours[1],days?.[0]].filter(Boolean).join(' · ') || null};
}
async function readWork(id, fetcher=fetch) {
  const url=workUrl(id);
  if(!url) return null;
  const r=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(5500),headers:{Accept:'text/html'}});
  if(!r.ok || !r.headers.get('content-type')?.includes('text/html')) return null;
  let bytes=0; const chunks=[];
  for await (const c of r.body) {
    if ((bytes+=c.length)>1500000) throw new Error('WORK_PAGE_TOO_LARGE');
    chunks.push(c);
  }
  return extract(Buffer.concat(chunks).toString('utf8'),id);
}
module.exports={workUrl,extract,readWork};
