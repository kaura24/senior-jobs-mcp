'use strict';
const { Cron } = require('croner');
const { parse } = require('parse5');
const base='https://www.seniorro.or.kr/noin/';
const PAGE=30,HOUR=3600000;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const valid=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,40}$/.test(s);
function isoDate(s){
 if(!/^\d{8}$/.test(s??''))return null;
 const d=s.slice(0,4)+'-'+s.slice(4,6)+'-'+s.slice(6);
 return Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d?d:null;
}
const today=now=>new Date(now+9*HOUR).toISOString().slice(0,10);
const active=(j,day)=>j.applicationStart<=day&&day<=j.applicationEnd;
function regionList(batches){
 const index=new Map();
 for(const data of batches){
  if(data.result!=='success'||!Array.isArray(data.list))throw Error('REGION_DISCOVERY');
  for(const {areaNm:a,areaSgngNm:b} of data.list){
   if(a==='임시'||typeof a!=='string'||typeof b!=='string'||!a.trim()||!b.trim())continue;
   index.set(a+'/'+b,[a,b]);
  }
 }
 if(index.size<277)throw Error('INCOMPLETE_REGION_INDEX');
 return [...index.values()].sort((a,b)=>a.join('/').localeCompare(b.join('/'),'ko'));
}
function sourceRow(r,at){
 const {JOB_ID:id,PROJ_TYPE:t,INSTN_ID:n}=r;
 if(![id,t,n].every(valid)||!['A','C','B','E'].includes(t)||!r.RECRT_TITLE?.trim())throw Error('INVALID_RECORD');
 const from=isoDate(r.FR_DD),to=isoDate(r.TO_DD);
 if(!from||!to||from>to)throw Error('INVALID_DATE');
 return {id:'SR_'+t+'_'+id+'_'+n,title:r.RECRT_TITLE.trim(),region:r.WORK_PLC_NM||'',
  organization:r.ORAN_NM||r.INSTN_NM||'',category:r.JOBCLS_NM||'',projectType:t,regionCode:r.WORK_PLC||'',
  applicationStart:from,applicationEnd:to,source:base+'jobDetail.do?'+new URLSearchParams({jobId:id,projType:t,instnId:n}),
  sourceId:id,institution:n,at,observedAt:new Date(at).toISOString(),liveNowVerified:false};
}
// Public search also returns e.g. 강서구 for 서구 with the same original
// WORK_PLC code, but with the query as the display name. Keep the specific district.
function merge(next,j){
 const old=next.get(j.id);
 if(old){
  if(['title','organization','applicationStart','applicationEnd','regionCode'].some(k=>old[k]!==j[k]))throw Error('SOURCE_CONFLICT');
  if(old.region!==j.region){
   const [a,x]=old.region.split('/'),[b,y]=j.region.split('/');
   if(!x||!y||a!==b||!old.regionCode||!(x.endsWith(y)||y.endsWith(x)||x.startsWith(y+" ")||y.startsWith(x+" ")))throw Error('SOURCE_CONFLICT');
   if(x.length>y.length)return;
  }else if(old.at>=j.at)return;
 }
 next.set(j.id,j);
}
async function readRegion(area,get,clock=Date.now){
 const seen=new Set(),jobs=[];
 let total,pages=0;
 do {
  const page=pages+1;
  const data=await get('searchJobList.do',{sst01:area[0],sst02:area[1],projTypeList:['A','C','B','E'],orderType:'i',currentPageNo:page,pageSize:PAGE});
  const rows=data.list===null?[]:data.list;
  if(!Number.isSafeInteger(data.totalCnt)||data.totalCnt<0||!Array.isArray(rows)||
    (page>1&&data.totalCnt!==total)||rows.length!==Math.min(PAGE,Math.max(0,data.totalCnt-pages*PAGE)))throw Error('PAGE_COUNT_MISMATCH');
  total=data.totalCnt;
  const at=clock(),day=today(at);
  for(const [i,r] of rows.entries()){
   const j=sourceRow(r,at);
   if(Number(r.RN)!==pages*PAGE+i+1||seen.has(j.id))throw Error('PAGE_SEQUENCE');
   seen.add(j.id);
   if(r.DEADLINE==='접수중'&&active(j,day)&&!(r.PROJ_YEAR&&r.PROJ_YEAR<day.slice(0,4)))jobs.push(j);
  }
  pages++;
 }while(pages*PAGE<total);
 return {area,jobs,total,pages};
}
function details(html,j,at){
 const fields={},identity={};
 const ids=new Set(['dJobAnnounNm','dDeadLine','dClerkContt','dPayMon','dWtimePday','dWdayPweek','dWdWtimePmon','dToAcptDd']);
 function walk(e){
  if(e.nodeName==='#text')return e.value;
  if(['script','style','template'].includes(e.tagName))return '';
  const a=Object.fromEntries((e.attrs||[]).map(x=>[x.name,x.value]));
  if(e.tagName==='input'&&['jobId','projType','instnId'].includes(a.name))identity[a.name]=a.value;
  const t=(e.childNodes||[]).map(walk).join(' ');
  if(ids.has(a.id))fields[a.id]=t.replace(/\s+/g,' ').trim();
  return t;
 }
 walk(parse(html));
 if(identity.jobId!==j.sourceId||identity.projType!==j.projectType||identity.instnId!==j.institution||
  !fields.dJobAnnounNm)throw Error('DETAIL_MISMATCH');
 const num=s=>/^\d+(?:\.\d+)?$/.test(s)&&Number(s)>0;
 const workFields=[['dWdayPweek','월 ','일'],['dWtimePday','하루 ','시간'],['dWdWtimePmon','월 ','시간']]
  .map(([k,p,u])=>num(fields[k])?p+fields[k]+u:'').filter(Boolean);
 const [days,perDay,perMonth]=[fields.dWdayPweek,fields.dWtimePday,fields.dWdWtimePmon].map(Number);
 const hours=days&&perDay&&perMonth&&Math.abs(days*perDay-perMonth)>0.1?
     '하루 '+perDay+'시간 · 월 합계는 기관 확인 필요':workFields.join(' · ');
 const pay=(fields.dPayMon||'').replace(/,/g,'');
 const phone=fields.dClerkContt||'';
 return {found:true,job:{id:j.id,source:j.source,applicationEnd:j.applicationEnd},
  observedAt:new Date(at).toISOString(),closed:fields.dDeadLine==='마감',
  salary:num(pay)?Number(pay).toLocaleString('ko-KR')+'원':null,workTime:hours||null,
  contact:{telephone:/^[0-9+(). -]{8,28}$/.test(phone)&&phone.replace(/\D/g,'').length>=8?phone:null}};
}
function createNational({fetcher=fetch,clock=Date.now,log=console.log}={}){
 let snapshot=null,running,stopped=false,cron,attempts=0,completed=0,errors=0,slot=0,detailRun,successAt=0;
 const memo=new Map();
 async function get(path,body) {
  const next=Math.max(slot,clock());slot=next+600;
  await wait(Math.max(0,next-clock()));
  if(stopped)throw Error('STOP');
  const res=await fetcher(new URL(path,base),{redirect:'error',signal:AbortSignal.timeout(45000),
   ...(body?{method:'POST',headers:{'content-type':'application/json; charset=utf-8'},body:JSON.stringify(body)}:{})});
  if(!res.ok){if([429,503].includes(res.status))slot=Math.max(slot,clock()+60000);throw Error('HTTP_'+res.status);}
  let bytes=0;const parts=[];
  for await(const chunk of res.body){if((bytes+=chunk.length)>1500000)throw Error('BODY_LIMIT');parts.push(chunk);}
  const raw=Buffer.concat(parts).toString('utf8');
  return body?JSON.parse(raw):raw;
 }
 async function pool(list,fn,n){
  let i=0;
  async function run(){while(!stopped&&i<list.length)await fn(list[i++]);}
  await Promise.all(Array.from({length:n},run));
 }
 async function enrich(){
  if(detailRun)return;
  const todo=snapshot.jobs.filter(j=>!memo.has(j.id)||clock()-memo.get(j.id).at>24*HOUR)
    .sort((a,b)=>a.applicationEnd.localeCompare(b.applicationEnd));
  detailRun=pool(todo,async j=>{
   try{
    const d=details(await get(j.source),j,clock());
    memo.set(j.id,{at:clock(),data:d});
   }catch{/* Retry missing entries on next cycle. */}
  },3).finally(()=>{detailRun=null;});
  await detailRun;
 }
 async function collect(){
  attempts++;completed=0;errors=0;
  const areas=regionList(await Promise.all(['시','도'].map(keyword=>get('searchAreaList.do',{keyword}))));
  const next=new Map();let pages=0,rows=0;
  await pool(areas,async area=>{
   for(let i=0;i<3&&!stopped;i++){
    try{
     const part=await readRegion(area,get,clock);
     rows+=part.total;pages+=part.pages;
     for(const j of part.jobs)merge(next,j);
     completed++;return;
    }catch(e){if(i===2||e.message==='SOURCE_CONFLICT'){errors++;return;}await wait(3000*(i+1));}
   }
  },3);
  if(stopped||completed!==areas.length||errors||!next.size)throw Error('INCOMPLETE_SCAN');
  snapshot={jobs:[...next.values()],pages,rows,areas:areas.length,at:clock()};successAt=clock();
  for(const id of memo.keys())if(!next.has(id))memo.delete(id);
  log(JSON.stringify({event:'nationwide_ready',areas:areas.length,rows,pages,unique:next.size}));
  void enrich().catch(()=>log('DETAIL_REFRESH_FAILED'));
 }
 function refresh(){
  if(!running)running=collect().catch(()=>{errors=Math.max(1,errors);log(JSON.stringify({event:'nationwide_incomplete',completed,errors}));}).finally(()=>{running=null;});
  return running;
 }
 function start(){
  if(cron)return;
  // Hourly retry until successful, then one full run each day from 05:00 KST.
  cron=new Cron('0 * * * *',{timezone:'Asia/Seoul',protect:true},()=>{
   const now=clock(),d=today(now-5*HOUR);
   if(!successAt||today(successAt-5*HOUR)<d||errors)return refresh();
   if(snapshot&&!detailRun)return enrich();
  });
  void refresh();
 }
 function view(){
  const now=clock(),day=today(now),usable=snapshot&&now-snapshot.at<36*HOUR;
  const jobs=[];
  if(usable)for(const j of snapshot.jobs){
   if(!active(j,day))continue;
   const m=memo.get(j.id),d=m&&now-m.at<36*HOUR?m.data:null;
   if(d?.closed)continue;
   jobs.push({...j,detail:d});
  }
  return {jobs,status:{verified:Boolean(usable),areas:usable?snapshot.areas:0,completed,errors,attempts,asOf:successAt||null,rows:usable?snapshot.rows:0,pages:usable?snapshot.pages:0,count:jobs.length}};
 }
 function stop(){stopped=true;cron?.stop();}
 return {view,start,stop,refresh};
}
module.exports={merge,createNational,readRegion,sourceRow,regionList,details};
