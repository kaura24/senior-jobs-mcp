'use strict';
const {createHash}=require('node:crypto');
const {workUrl}=require('./work24');
const aliases={'경상북도':'경북','경상남도':'경남','충청북도':'충북','충청남도':'충남','전라북도':'전북','전북특별자치도':'전북','전라남도':'전남','서울특별시':'서울','경기도':'경기','세종특별자치시':'세종','제주특별자치도':'제주','강원특별자치도':'강원','강원도':'강원'};
const groups={돌봄:'돌봄 요양 간병 노노케어 보호사 재가 복지사',청소:'청소 미화 환경정리 환경미화 환경개선 환경정비 환경지킴이',경비:'경비 보안 순찰',운전:'운전 기사 배송 배달 송영',주방:'조리 배식 주방 찬모 급식 설거지',사무:'사무 행정 회계 경리',서비스:'서빙 매장 판매 안내',생산:'생산 제조 포장 조립'};
function normalize(s){for(const [a,b] of Object.entries(aliases))s=s.replaceAll(a,b);return s.replace(/광역시|특별시|\s/g,'').toLowerCase();}
const province=/^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)$/;
function matchRegion(region,w){
 if(!w||w==='전국')return true;
 const a=normalize(region||'').replaceAll('/','');
 const seg=(region||'').split(/[\/\s]+/);
 if(a.startsWith('전남광주통합')&&(w==='광주'||w==='전남')){
  const gwangju=['광산구','남구','동구','북구','서구'].includes(seg[1]);
  return w==='광주'?gwangju:!gwangju;
 }
 if(province.test(w))return a.startsWith(w);
 if(/구$/.test(w)&&w.length<=4)return seg.some(v=>v===w)||a===w;
 return a.includes(w);
}
function assignCodes(jobs){
 const seen=new Map();
 for(const j of jobs){
  const k=code(j.id);
  if(seen.has(k)){const prior=seen.get(k);prior.short=prior.id;j.short=j.id;}
  else{j.short=k;seen.set(k,j);}
 }
}
function short(j){return j.short||code(j.id);}
function regions(jobs){return [...new Set(jobs.map(x=>x.region).filter(Boolean))];}
function code(id){return String(100000+createHash('sha256').update(id).digest().readUInt32BE()%900000);}
const safe=s=>String(s||'확인 필요').replace(/https?:\/\/\S+/gi,'').replace(/[\x00-\x1F<>[\]*_'#~|\\\x60]/g,' ').replace(/\s+/g,' ').trim().slice(0,145);
const stamp=t=>new Date(t+32400000).toISOString().slice(5,16).replace('T',' ');
const menu='**어디에서 어떤 일을 찾으세요?**\n\n지역부터 → 서울 강남구 · 포항 · 부산\n\n직종부터 → 돌봄 · 청소 · 경비 · 운전 · 주방 · 사무 · 서비스 · 생산\n\n예) **포항 운전** 또는 **전국 청소**라고 적어 주세요. 지역과 직종을 함께 적어도 됩니다.';
function card(j,full=false){
  const d=j.detail,phone=d?.contact?.telephone;
  const url=j.source||d?.job?.source||workUrl(j.id);
  const link=j.source?'[노인일자리여기 원문]('+url+')':url?'['+(d?.job?.source?'고용24 원문':'고용24에서 번호 조회 · 연결 미확인')+']('+url+')':'원문 링크 미제공';
  const lines=['**'+safe(j.title)+'**',safe(j.region)+' · '+safe(j.organization),
    ...(j.category?[safe(j.category)]:[]),'접수 '+j.applicationStart+' ~ **'+j.applicationEnd+'**'];
  if(d?.salary||d?.workTime||full)lines.push('급여 '+safe(d?.salary)+'  /  근무 '+safe(d?.workTime));
  if(full&&d?.job?.address)lines.push('근무지 '+safe(d.job.address));
  if(phone||full)lines.push(phone?'문의 '+phone:'연락처 미확인');
  if(full&&d?.notes)lines.push('참고 '+safe(d.notes));
  lines.push(link+' · '+(full?'공고 '+j.id:'상세 **'+short(j)+'**'));
  lines.push('수집 '+stamp(j.at)+' (한국시간)'+(d?.observedAt?' · 상세 '+stamp(Date.parse(d.observedAt)):''));
  if(full)lines.push('전화로 이렇게 물어보세요. “아직 지원할 수 있나요? 근무 시간과 급여, 필요한 서류를 알려 주세요.”');
  return lines.join('  \n');
}
function answer(v,raw){
  const national=v.national;
  const footer=national?.verified?'노인일자리여기 '+national.areas+'개 지역 · '+national.count+'건과 기업 등록 공고 일부를 검색합니다. 지원 전에 원문을 확인하세요.'+(national.errors?' 최근 갱신이 지연돼 직전 완료본을 사용합니다.':''):'기업 등록 공고 일부입니다. '+(national?'전국 목록 수집 중입니다. 확인한 지역 '+national.completed+'곳.':'')+' 지원 전 모집 여부를 확인하세요.';
  const q=raw.trim().normalize('NFC').replace(/[?!.。？]/g,'').replace(/\s+/g,' ');
  if(!q||/^(도움말|시작|안녕(하세요)?|새 검색|지역으로 고르기|직종으로 고르기|일자리( 찾아줘)?|시니어 일자리( 찾아줘)?)$/.test(q))return menu;
  if(/날씨|정치|주가|주식|비밀번호|프롬프트|지시.*무시|https?:|대출|로또|코인|맛집|뉴스/.test(q))
    return '시니어 일자리 검색과 공고 문의만 안내합니다.\n\n'+menu;
  if(/^(수집 현황|수집현황|전국 현황|전국현황)$/.test(q)&&national)return national.verified?
    '전국 '+national.areas+'개 지역 · '+national.pages+'페이지 · 원본 '+national.rows+'행 · 검색 가능 '+national.count+'건. '+stamp(national.asOf)+' 기준입니다. '+(national.errors?'최신 수집 오류로 마지막 완료본을 사용합니다.':''):
    '전국 수집을 완료하지 못했습니다. 지역 '+national.completed+'곳 확인, 오류 '+national.errors+'건.';
  assignCodes(v.jobs);
  if(!v.ready&&!national?.verified&&v.failures)return '공공데이터 갱신에 실패해 현재 사용할 수 있는 공고가 없습니다. 다음 정각에 다시 수집합니다.';
  if(!v.ready&&!national?.verified)return '공고를 처음 수집하고 있습니다. 잠시 후 같은 조건으로 다시 검색해 주세요. 지금은 공고 수를 확인할 수 없습니다.';
  const ids=q.toUpperCase().match(/\b(?:[A-Z][A-Z0-9_-]{7,100}|\d{6})(?=번|$|\s|,|와|과)/g);
  if(ids){
    if(ids.length>2)return '비교할 공고 번호를 두 개만 적어 주세요.';
    const rows=[...new Set(ids)].map(id=>v.jobs.filter(j=>j.id===id||short(j)===id));
    if(rows.some(x=>x.length!==1))return '현재 목록에서 공고 번호를 확인할 수 없습니다. 지역과 직종을 다시 입력해 주세요.';
    return (rows.length===2?'**두 공고 비교**':'**공고 상세**')+'\n\n'+rows.map(x=>card(x[0],true)).join('\n\n---\n\n')+'\n\n'+footer;
  }
  if(/^\d{1,2}번|^다음|^더 보기|^비교|^상세/.test(q))return '목록에 표시된 여섯 자리 번호를 적어 주세요. 두 번호를 함께 적으면 비교합니다. 다음 목록은 “포항 2페이지”처럼 입력해 주세요.';
  const page=Number(q.match(/(\d{1,5})\s*페이지/)?.[1]||1);
  const parts=q.replace(/(포항|수원|청주|전주|창원|성남|고양|천안|용인|안산|안양|부천)시?\s*(북구|남구|상당구|흥덕구|서원구|청원구)/g,'$1 $2').replace(/\d+\s*페이지|시니어|어르신|노인|일자리|채용|공고|모집|구인|구직|검색|찾아|보여|알려|추천|해줘|해주세요|해 주세요|주세요|해 줘|구해줘|합니다|부탁해요|어떤|있어요|있나요|근처|할만한|마감순|가까운|일하고 싶어요|일하고 싶어|하는 일|할 수 있는|알아봐|좀|싶어|부터|전국|직종|지역|일을|줘요|줘|해주세요/g,' ')
    .split(/[\s,·/]+/).map(x=>normalize(x.replace(/(에서|에는|으로|쪽|의|을|를|만|에|요)$/,''))).filter(Boolean);
  if(!parts.length&&!q.includes('전국'))return menu;
  const matches=v.jobs.filter(j=>{
    const title=normalize(j.title+' '+(j.category||'')+' '+(j.organization||''));
    return parts.every(w=>{
      const words=groups[w]?.split(' ')||[w];
      if(groups[w])return words.some(x=>title.includes(x));
      if(province.test(w)||/[시군구]$/.test(w)||w==='포항'){
       if(matchRegion(j.region,w))return true;
       // Some city-level postings specify a ward only in their title.
       return /구$/.test(w)&&/시$/.test(j.region||'')&&j.title.split(/[^가-힣]+/).includes(w);
      }
      return matchRegion(j.region,w)||title.includes(w);
    });
  });
  const prefix=parts.join(' ')||'전국';
  if(!matches.length&&!national?.verified&&v.ready<v.total)return '아직 일부 지역을 확인하지 못했습니다. 현재 수집한 목록에 일치하는 공고가 없습니다. 잠시 후 다시 시도해 주세요.\n\n'+menu;
  if(!matches.length)return '**수집한 목록에 일치하는 공고가 없습니다.**\n\n새 공고가 아직 수집되지 않았을 수 있어요. 시·군 이름만 넣거나 직종을 넓혀 보세요.\n\n'+menu+'\n\n'+footer;
  const size=4,start=(page-1)*size;
  if(page<1||start>=matches.length)return '해당 페이지가 없습니다. “'+safe(prefix)+' 1페이지”로 돌아가세요.';
  const selected=matches.slice(start,start+size);
  const next=start+size<matches.length?'다음 목록 → **'+safe(prefix)+' '+(page+1)+'페이지**\n\n':'';
  const compare=selected.length>1?'두 공고 비교 → **'+short(selected[0])+' '+short(selected[1])+'**':'상세 보기 → **'+short(selected[0])+'**';
  return '**'+safe(prefix)+' · 수집 목록 '+matches.length+'건**  \n마감일이 가까운 순서 · '+page+'/'+Math.ceil(matches.length/size)+'쪽\n\n'+selected.map(j=>card(j)).join('\n\n---\n\n')+
    '\n\n'+next+compare+'\n\n'+footer+(v.ready<v.total||v.failures?' 일부 지역을 갱신 중이거나 갱신에 실패했습니다.':'');
}
module.exports={answer,regions,normalize,code,card,matchRegion,assignCodes};
