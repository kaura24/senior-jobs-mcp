'use strict';
const {answer,code}=require('../internal-mcp/lib/guide');
const {workUrl}=require('../internal-mcp/lib/work24');
const jobs=['주방 보조','버스 운전원'].map((title,i)=>{
 const id='K00000261207000'+(i+1);
 return {id,title,region:'경북 포항시',organization:i?'테스트 운수':'테스트 식당',at:Date.UTC(2026,11,12),
 applicationStart:'2026-12-01',applicationEnd:'2026-12-30',detail:{job:{source:workUrl(id)},salary:i?'월급 확인 필요':'시급 확인 필요',contact:{telephone:'000-000-0000'}}};
});
const v={ready:1,total:1,jobs};
const ids=jobs.map(j=>code(j.id));
const queries=['전국','포항','포항 운전','포항 주방','부산',...ids,ids.join(' ')];
console.log(JSON.stringify(Object.fromEntries(queries.map(q=>[q,answer(v,q)]))));
