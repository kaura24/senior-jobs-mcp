'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {readRegion,regionList,merge,details}=require('../lib/national');
const {answer,matchRegion}=require('../lib/guide');
const time=()=>Date.parse('2026-12-12T01:00:00Z');
function row(i){return {RN:i,PROJ_TYPE:'A',JOB_ID:'2027-'+i,INSTN_ID:'0000011',WORK_PLC:'1234',FR_DD:'20261201',TO_DD:'20261220',PROJ_YEAR:'2027',DEADLINE:'접수중',WORK_PLC_NM:'경상북도/포항시',RECRT_TITLE:'활동 지원(북구)'};}
test('discover all regions once, reject shortened index',()=>{
 const a=Array.from({length:277},(_,i)=>({areaNm:'서울특별시',areaSgngNm:'지역'+i}));
 const regions=regionList([{result:'success',list:[...a,...a,{areaNm:'임시',areaSgngNm:'시'}]}]);
 assert.equal(regions.length,277);
 assert.throws(()=>regionList([{result:'success',list:a.slice(1)}]));
});
test('reads final page and fails on gaps, inconsistent totals, repeat ids',async()=>{
 const query=(mutate=x=>x)=>readRegion(['경상북도','포항시'],async(_,q)=>{
  const i=q.currentPageNo-1;
  return mutate({totalCnt:91,list:Array.from({length:i===3?1:30},(_,k)=>row(30*i+k+1))},i);
 },time);
 const got=await query();assert.equal(got.pages,4);assert.equal(got.jobs.length,91);
 await assert.rejects(query((v,i)=>{if(i===2)v.list.pop();return v;}));
 await assert.rejects(query((v,i)=>{if(i===3)v.totalCnt--;return v;}));
 await assert.rejects(query((v,i)=>{if(i===2)v.list[0].JOB_ID='2027-1';return v;}));
 assert.equal((await readRegion(['서울','구'],async()=>({totalCnt:0,list:null}),time)).total,0);
});
test('merge retains district and flags unrelated conflicts',()=>{
 const m=new Map(),a={id:'TEST',regionCode:'1234',region:'부산광역시/강서구'};
 merge(m,a);merge(m,{...a,region:'부산광역시/서구'});assert.equal(m.get('TEST').region,a.region);
 assert.equal(matchRegion(a.region,'서구'),false);
 assert.throws(()=>merge(m,{...a,region:'부산광역시/동구'}));
 const b={...a,id:'TEST2',region:'충청북도/청주시'};
 merge(m,b);merge(m,{...b,region:'충청북도/청주시 청원구'});assert.match(m.get('TEST2').region,/청원구/);
});
test('city job with explicit ward in title is searchable, including the last page',async()=>{
 const {jobs}=await readRegion(['경북','포항시'],async()=>({totalCnt:1,list:[row(1)]}),time);
 const v={jobs,ready:0,national:{verified:true,count:1,areas:277}};
 assert.match(answer(v,'포항 북구'),/노인일자리여기 원문/);
 assert.match(answer(v,'포항시 북구'),/수집 목록 1건/);
 assert.match(answer(v,'포항 남구'),/없습니다/);
 assert.match(answer(v,jobs[0].id),/공고 상세/);
 const html='<input name="jobId" value="2027-1"><input name="projType" value="A"><input name="instnId" value="0000011"><span id="dJobAnnounNm">예시</span><span id="dWdayPweek">22</span><span id="dWtimePday">3</span><span id="dWdWtimePmon">15</span>';
 assert.match(details(html,jobs[0],time()).workTime,/확인 필요/);
 assert.throws(()=>details(html.replace('2027-1','2027-2'),jobs[0],time()));
});
