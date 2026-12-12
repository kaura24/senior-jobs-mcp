'use strict';
// Set BMA_RUN_URL and BMA_API_KEY only on the trusted server.
const http=require('node:http'),fs=require('node:fs');
const html=fs.readFileSync(__dirname+'/index.html');
const runs=new Map();
function makeServer({env=process.env,fetcher=fetch}={}){
 return http.createServer(async(req,res)=>{
  function send(status,body,mime='application/json'){
   res.writeHead(status,{'Content-Type':mime+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'});
   res.end(mime==='text/html'?body:JSON.stringify(body));
  }
  if(req.url==='/'&&req.method==='GET')return send(200,html,'text/html');
  if(req.method!=='POST'||req.url!=='/ask')return send(404,{});
  if(req.headers['sec-fetch-site']==='cross-site'||req.headers['content-type']!=='application/json')return send(403,{});
  if(!env.BMA_RUN_URL||!env.BMA_API_KEY)return send(503,{error:'설정된 에이전트가 없습니다.'});
  const minute=Math.floor(Date.now()/60000);
  if(!runs.has(minute)){runs.clear();runs.set(minute,0);}
  if(runs.get(minute)>=30)return send(429,{error:'잠시 후 다시 시도해 주세요.'});
  try{
   let body='';req.setEncoding('utf8');
   for await(const chunk of req){body+=chunk;if(body.length>2048)return send(413,{});}
   const {query}=JSON.parse(body);
   if(typeof query!=='string'||!query.trim()||query.length>200)return send(400,{});
   const url=new URL(env.BMA_RUN_URL);
   if(url.protocol!=='https:'||url.pathname!=='/agent/v1/run'||url.search||url.username||url.password||url.hash)return send(503,{});
   runs.set(minute,runs.get(minute)+1);
   const r=await fetcher(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
    headers:{'Content-Type':'application/json','x-api-key':env.BMA_API_KEY},body:JSON.stringify({input_value:query,input_type:'chat',output_type:'chat'})});
   if(!r.ok)throw Error();
   const answer=(await r.json()).outputs[0].outputs[0].results.message.text;
   if(typeof answer!=='string'||!answer.trim()||answer.length>30000)throw Error();
   send(200,{answer});
  }catch{send(502,{error:'일자리 안내에 연결하지 못했습니다.'});}
 });
}
if(require.main===module)makeServer().listen(Number(process.env.PORT)||8080,'127.0.0.1');
module.exports={makeServer};
