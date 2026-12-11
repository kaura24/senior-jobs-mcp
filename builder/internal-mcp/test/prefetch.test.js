'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createCache}=require('../lib/prefetch');
const {code}=require('../lib/guide');
const {extract}=require('../lib/work24');
const {createServer}=require('../lib/http');
const {once}=require('node:events');
const id='K000002612070001', other='K000002612070002';
function demo(){
  let now=Date.parse('2026-12-12T14:00Z'),count=0,fail=false;
  const jobs=[id,other].map((id,i)=>({id,title:i?'청소 미화':'운전원',region:'경북 포항시 북구',organization:'테스트',liveNowVerified:true,applicationStart:'2026-11-01',applicationEnd:i?'2026-12-31':'2026-12-12'}));
  const cache=createCache({areas:['포항'],clock:()=>now,log:()=>{},work:async()=>null,source:async(name,args)=>{
    count++;if(fail)throw Error('TIMEOUT');
    if(name==='get_job_details')return {found:true,job:{id:args.id},observedAt:new Date(now).toISOString()};
    return {fixtureOnly:false,observedAt:new Date(now).toISOString(),jobs,nextOffset:null};
  }});
  return {cache,calls:()=>count,jobs,ask:async query=>(await cache.lookup('guide_jobs',{query})).answer,
    fail(){fail=true;},advance(h){now+=3600000*h;}};
}
test('warm search, guide, comparison and detail make zero outbound calls',async()=>{
 const x=demo();assert.match(await x.ask('포항'),/처음 수집/);
 await Promise.all([x.cache.refresh(),x.cache.refresh()]);assert.equal(x.calls(),3);
 assert.match(await x.ask('포항 일자리 찾아줘'),/목록 2건/);
 assert.match(await x.ask('경상북도 포항시 북구 운전'),/목록 1건/);
 assert.match(await x.ask('포항 청소'),/미화/);
 assert.match(await x.ask('포항 날씨 알려줘'),/문의만/);
 assert.match(await x.ask(code(id)+' '+code(other)),/공고 비교/);
 assert.match(await x.ask(id+' 상세 알려줘'),/연락처 미확인/);
 assert.equal((await x.cache.lookup('search_jobs',{region:'포항'})).jobs[0].liveNowVerified,false);
 assert.equal(x.calls(),3);
});
test('last good partition survives failure; KST midnight and six-hour TTL enforced',async()=>{
 const x=demo();await x.cache.refresh();x.fail();await x.cache.refresh();assert.equal(x.cache.view().jobs.length,2);
 x.advance(1);assert.equal(x.cache.view().jobs.length,1);x.advance(5);assert.equal(x.cache.view().jobs.length,0);
});
test('work24 verifies visible certification id before extracting pay and hours',()=>{
 const html='<table><tr><th>임금 조건</th><td>월급 200만원 이상</td></tr><tr><th>근무 시간</th><td>주 소정근로시간 닫기 : 30시간</td></tr><tr><th>구인인증번호</th><td>'+id+'</td></tr></table>';
 assert.equal(extract(html,other),null);assert.equal(extract(html,id).salary,'월급 200만원 이상');assert.equal(extract(html,id).workTime,'주 30시간');
});
test('MCP over HTTP exposes guide and isolated, read-only answers',async t=>{
 const x=demo();await x.cache.refresh();const server=createServer({officialSource:x.cache.lookup});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
 async function rpc(method,params){return (await fetch('http://127.0.0.1:'+server.address().port+'/mcp',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({id:1,jsonrpc:'2.0',method,params})})).json();}
 assert.equal((await rpc('tools/list',{})).result.tools.length,4);
 const times=[];
 for(let i=0;i<100;i++){
   const start=performance.now();const r=await rpc('tools/call',{name:'guide_jobs',arguments:{query:'포항 운전'}});
   times.push(performance.now()-start);assert.match(r.result.structuredContent.answer,/운전원/);
 }
 assert.equal(x.calls(),3);
 console.log('Local synthetic HTTP p95 ms',times.sort((a,b)=>a-b)[94].toFixed(2));
});
