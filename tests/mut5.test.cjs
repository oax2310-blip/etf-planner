const {test}=require('node:test');const fs=require('node:fs'),os=require('node:os'),path=require('node:path');const {spawn}=require('node:child_process');
const J='js/purchases.js',B1='누르는 사이 바뀐',B2='계획 수가 바뀐',B3='초점: Tab',B4='폭이 바뀐 PC';
const M=[['원본',B3],
 [B3,'||document.querySelector("dialog[open]"))return;\n  const sheet',')return;\n  const sheet'],];
test('mut',async()=>{fs.copyFileSync('cases/plan-sheet.test.cjs','tests/plan-sheet.case.cjs');const q=[...M];const work=async()=>{for(let e;(e=q.shift());){const plain=e[0]==='원본',[name,a,b]=plain?[e[1]]:e,dir=fs.mkdtempSync(path.join(os.tmpdir(),'mut-'));
  for(const n of ['js','css','tests','index.html'])fs.cpSync(n,path.join(dir,n),{recursive:true});
  if(!plain){const s=fs.readFileSync(path.join(dir,J),'utf8');if(s.split(a).length!==2){console.log('MEAS|못 찾음|'+a);continue;}fs.writeFileSync(path.join(dir,J),s.replace(a,()=>b));}
  const env={...process.env};delete env.NODE_TEST_CONTEXT;const p=spawn(process.execPath,['--test','--test-reporter=spec','--test-name-pattern',name,'tests/plan-sheet.case.cjs'],{cwd:dir,env});let out='';p.stdout.on('data',d=>out+=d);const code=await new Promise(r=>p.on('close',r));
  console.log(plain?`MEAS|원본 ${code?'실패':'통과'} ${name}${code?'\n'+out.slice(out.indexOf('failing tests')).split('\n').slice(3,14).map(l=>'MEAS|  '+l).join('\n'):''}`:`MEAS|${code?'잡음':'놓침'}|${name}|${a.slice(0,70).replace(/\n/g,' ')}|${(out.match(/Error[^\n]*: ([^\n]*)/)||[])[1]??''}`);}};
 await Promise.all([work(),work(),work(),work()]);});
