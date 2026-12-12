'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {makeServer}=require('./server');
test('Agent proxy passes only chat input and returns only answer',async t=>{
 const env={BMA_RUN_URL:'https://example.invalid/agent/v1/run',BMA_API_KEY:'mock-test-only'};
 const server=makeServer({env,fetcher:async(url,options)=>{
  assert.equal(String(url),env.BMA_RUN_URL);
  assert.equal(options.headers['x-api-key'],env.BMA_API_KEY);
  assert.equal(options.redirect,'error');
  assert.deepEqual(JSON.parse(options.body),{input_value:'포항',input_type:'chat',output_type:'chat'});
  return Response.json({outputs:[{outputs:[{results:{message:{text:'결과'}}}]}],extra:'hidden'});
 }});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
 const post=(query,headers={})=>fetch('http://127.0.0.1:'+server.address().port+'/ask',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify({query})});
 assert.deepEqual(await (await post('포항')).json(),{answer:'결과'});
 assert.equal((await post('')).status,400);
 assert.equal((await post('x'.repeat(201))).status,400);
 assert.equal((await post('포항',{'content-type':'text/plain'})).status,403);
 delete env.BMA_API_KEY;
 assert.equal((await post('포항')).status,503);
});
