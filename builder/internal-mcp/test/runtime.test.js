'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.join(__dirname,'..');
function run(mode){
 const calls=[];const module={};
 const process={env:{MODE:mode,PORT:'9999',HOST:'127.0.0.2'},once(){}};
 const requireMock=name=>name==='node:path'?path:{createServer(){calls.push('create');return {listen(port,host,cb){calls.push({port,host});cb();},close(){}};}};
 requireMock.main=module;
 vm.runInNewContext(fs.readFileSync(path.join(root,'server.js'),'utf8'),{require:requireMock,module,process,__dirname:root,console:{log(){},error(){}}});
 return {calls,process};
}
test('runtime fixes address despite conflicting PORT/HOST (mock listener, no socket)',()=>{
 const r=run('fixture');assert.equal(r.calls[0],'create');assert.equal(r.calls[1].port,8000);assert.equal(r.calls[1].host,'0.0.0.0');
});
test('runtime retains non-fixture guard before creating server',()=>{
 const r=run('production');assert.equal(r.process.exitCode,1);assert.deepEqual(r.calls,[]);
});
test('Dockerfile uses its own directory context, explicit UID, no reserved PORT ENV',()=>{
 const d=fs.readFileSync(path.join(root,'Dockerfile'),'utf8');
 assert.match(d,/^COPY --chown=1000:1000 \. \.\/$/m);
 assert.match(d,/^USER 1000:1000$/m);
 assert.doesNotMatch(d,/^ENV .*\b(?:PORT|HOST)=/m);
 assert.match(d,/^EXPOSE 8000$/m);
});
