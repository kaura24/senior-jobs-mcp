'use strict';
const http=require('node:http');
const {object}=require('./schema');
const {tools,validateArgs,service}=require('./service');
const {createReader}=require('./read-store');
const VERSION='2025-06-18';
const rpcError=(id,code,message)=>({jsonrpc:'2.0',id:id??null,error:{code,message}});
function createServer({file,allowedOrigins=[],officialSource=null}){
 const reader=officialSource?null:createReader(file);
 const OfficialRequestError=officialSource?require('./official-source').OfficialRequestError:null;
 const availableTools=officialSource?tools.map(tool=>({...tool,
  description:'Read-only Korean public jobs API for company-registered senior job postings. Search dates/status and exact job IDs. Use nextOffset as returned. Missing official posting URLs, hours or salary must be disclosed. Never infer details from text.',
 })):tools;
 if(officialSource?.guideTool){
   for (const tool of availableTools) tool.description='Read-only cached partial Korean senior job listings. Not a live search. Do not infer missing fields.';
   availableTools.push(officialSource.guideTool);
 }
 const server=http.createServer(async(req,res)=>{
 const send=(status,data)=>{res.writeHead(status,{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(data===undefined?{}:{'Content-Type':'application/json'})});res.end(data===undefined?undefined:JSON.stringify(data));};
 try {
 if(req.url!=='/mcp')return send(404,{error:'NOT_FOUND'});
 if(req.headers.origin&&!allowedOrigins.includes(req.headers.origin))return send(403,{error:'ORIGIN_DENIED'});
 if(req.method!=='POST'){res.setHeader('Allow','POST');return send(405,{error:'POST_ONLY_NO_SSE'});}
 if((req.headers['content-type']||'').split(';')[0].trim().toLowerCase()!=='application/json')return send(415,{error:'JSON_REQUIRED'});
 const accept=req.headers.accept||'';if(!accept.includes('application/json')||!accept.includes('text/event-stream'))return send(406,{error:'MCP_ACCEPT_REQUIRED'});
 if(req.headers['mcp-protocol-version']&&req.headers['mcp-protocol-version']!==VERSION)return send(400,{error:'UNSUPPORTED_PROTOCOL'});
 let size=0,chunks=[];for await(const chunk of req){size+=chunk.length;if(size>65536){send(413,rpcError(null,-32600,'Request too large'));req.resume();return;}chunks.push(chunk);}
 let m;try{m=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return send(400,rpcError(null,-32700,'Parse error'));}
 const hasId=object(m)&&Object.hasOwn(m,'id');
 if(!object(m)||m.jsonrpc!=='2.0'||typeof m.method!=='string'||m.method.length>100||Object.keys(m).some(k=>!['jsonrpc','id','method','params'].includes(k))||hasId&&!(typeof m.id==='string'&&m.id.length<=200||Number.isSafeInteger(m.id))||m.params!==undefined&&!object(m.params))return send(400,rpcError(null,-32600,'Invalid Request'));
 const p=m.params||{},id=m.id;const invalid=()=>send(200,rpcError(id,-32602,'Invalid params'));
 if(!hasId){if(m.method==='notifications/initialized'&&Object.keys(p).length===0)return send(202);return send(400,rpcError(null,-32600,'Unsupported notification'));}
 const reply=result=>send(200,{jsonrpc:'2.0',id,result});
 if(m.method==='initialize'){
 if(Object.keys(p).some(k=>!['protocolVersion','capabilities','clientInfo'].includes(k))||typeof p.protocolVersion!=='string'||!object(p.capabilities)||!object(p.clientInfo)||typeof p.clientInfo.name!=='string'||typeof p.clientInfo.version!=='string')return invalid();
 return reply({protocolVersion:VERSION,capabilities:{tools:{listChanged:false}},serverInfo:{name:officialSource?'senior-jobs-official':'senior-jobs-local-fixture',version:officialSource?.guideTool?'0.3.0':'0.1.0'},instructions:officialSource?.guideTool?'Daily Seniorro region index and hourly partial employer index. Use guide_jobs for Korean answers. No live status.':officialSource?'Read-only official company job API. No snapshot or inferred posting links.':'Fixture only. No official adapter, live verification or platform persistence.'});}
 if(m.method==='ping'||m.method==='tools/list'){if(Object.keys(p).length)return invalid();return reply(m.method==='ping'?{}:{tools:availableTools});}
 if(m.method!=='tools/call')return send(200,rpcError(id,-32601,'Method not found'));
 if(Object.keys(p).some(k=>!['name','arguments'].includes(k)))return invalid();
 const tool=availableTools.find(t=>t.name===p.name);if(!tool)return invalid();const args=p.arguments??{};
 try{validateArgs(tool,args);}catch{return invalid();}
 try{const data=officialSource?await officialSource(p.name,args):await reader.read().then(({snapshot,state})=>service(p.name,args,snapshot,state));return reply({content:[{type:'text',text:data.answer??JSON.stringify(data)}],structuredContent:data,isError:false});}
 catch(error){
 const content=[{type:'text',text:officialSource?'OFFICIAL_SOURCE_UNAVAILABLE':'SNAPSHOT_UNAVAILABLE'}];
 if(OfficialRequestError&&error instanceof OfficialRequestError) content.push({type:'text',text:JSON.stringify(error.diagnostic)});
 return reply({isError:true,content});}
 }catch {if(!res.headersSent)send(500,rpcError(null,-32603,'Internal error'));else res.end();}
 });
 server.requestTimeout=10000;server.headersTimeout=10000;server.timeout=32000;server.maxHeadersCount=50;return server;
}
module.exports={createServer};
