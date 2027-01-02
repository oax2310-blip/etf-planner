// 계획 목록 창을 실제 앱으로 여는 합성 기록. 이름·가격은 모두 지어낸 값이고, 실제 기록의 모양(돌파·직접 입력·매수대기·부분 체결·목표 도달·시세 없음·예산 없음·긴 이름·달러)을 섞는다.
const day=new Date(Date.now()+9*3600e3).toISOString().slice(0,10);
function planSheetStorage({plans=null}={}){
  const stocks={},items=[];
  const add=(id,name,ticker,close,buyPlan,{ma,cur='국내',...extra}={})=>{items.push({id,name,ticker,shares:1,amount:0,target:5,buyPlan,...extra});if(close!==null)stocks[ticker]={kind:cur,close,asOf:day,...(ma?{ma}:{})};};
  const ladder=(names,budget=4800)=>({lines:{names,budget}});
  const ma=(a,b,c)=>({'25일선':a,'60일선':b,'125일선':c});
  const names=['25일선','60일선','125일선'];
  add('goal','목표 채운 채권','100001',100,{stages:[{id:'g',price:100,shares:1,done:true,actual:.01}]},{target:0,shares:10});
  add('full','모두 산 지수 ETF','100002',100,{stages:[{id:'f',price:100,shares:1,done:true,actual:.01}]});
  add('wait1','기다리는 반도체','100003',1000,{wait:{line:'25일선'}},{ma:{'25일선':982}});
  add('seen','보던 국제금 ETF','100004',9880,ladder(names),{ma:ma(10000,10250,11000)});
  add('long','아주 긴 이름을 가진 미국 배당 성장 커버드콜 액티브 월배당 ETF 합성 환헤지 플러스','100005',10000,ladder(names),{ma:ma(10300,11200,12000)});
  add('due2','살 차례 두 번 ETF','100006',11100,ladder(names),{ma:ma(10000,13000,15000)});
  add('due9','여러 선을 넘은 기술주 긴 이름 ETF','100007',16000,ladder(names),{ma:ma(10000,13000,15000)});
  add('hit','선에 닿은 대기 종목','100008',950,{wait:{line:'60일선'}},{ma:{'60일선':980}});
  add('part','일부만 산 ETF','100009',100,{stages:[{id:'p1',price:120,shares:1,plannedShares:3,partial:true,actual:.01},{id:'p2',price:80,shares:1}]});
  add('usd','GLOBEX','GLBX',100.5,ladder(names),{ma:ma(101,120,140),cur:'해외'});
  add('wait2','먼 대기 종목','100010',1000,{wait:{line:'125일선'}},{ma:{'125일선':930}});
  add('none','시세 없는 ETF','100011',null,{stages:[{id:'n',price:100,shares:1}]});
  add('nobudget','예산 없는 ETF','100012',1000,{lines:{names}},{ma:ma(1100,1200,1300)});
  add('far','많이 먼 중국 ETF','100013',10000,ladder(names),{ma:ma(10540,11200,12000)});
  add('stage','직접 입력 ETF','100014',100,{stages:[{id:'s0',price:99,shares:1,done:true,actual:.01},{id:'s1',price:97,shares:1},{id:'s2',price:90,shares:1}]});
  const doc={version:1,allocation:{total:100000,groups:[{id:'grp',name:'합성 계좌',target:100,items:plans?items.filter(it=>plans.includes(it.id)):items}]}};
  const prices={fx:{close:1400,asOf:day},stocks,futures:{}};
  return {'etf-planner-assets-v1':JSON.stringify(doc),'etf-planner-assets-prices':JSON.stringify({...prices,format:2}),'etf-planner-prices':JSON.stringify(prices)};
}
// 연결된 저장소를 흉내 내는 페이지 안의 가짜 GitHub. 앱의 실제 동기화(syncNow → records-sync.js)가 그대로 지나간다. 저장소·토큰은 지어낸 값이다.
const connection={'etf-planner-data-repo':'tester/plan-sheet-records','etf-planner-github-token':'test-only-token'};
async function connectRecords(app){
  await app.evaluate(async()=>{
    const names=['etf-planner-data.json','etf-planner-assets.json'],blobs=new Map(),files={},trees=new Map(),commits=new Map();let serial=0,head;
    const sha=()=>(++serial).toString(16).padStart(40,'0'),encode=text=>btoa(String.fromCharCode(...new TextEncoder().encode(text)));
    const put=text=>{const id=sha();blobs.set(id,text);return id;},commit=()=>{const tree=sha();trees.set(tree,{...files});head=sha();commits.set(head,tree);};
    commit();
    // 다른 기기가 저장소의 자산 기록을 바꾼 것처럼 새 커밋을 올린다.
    globalThis.pushRemote=change=>{const next=JSON.parse(JSON.stringify(assetStore.doc));change(next.allocation.groups[0].items,next);next.allocation.savedAt=new Date(Date.now()+1000).toISOString();files[names[1]]=put(JSON.stringify(next));commit();};
    globalThis.fetch=async(url,{method='GET',body}={})=>{
      const path=new URL(url).pathname.replace('/repos/tester/plan-sheet-records',''),data=body?JSON.parse(body):null,reply=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
      if(path==='')return reply({private:true,full_name:'tester/plan-sheet-records',default_branch:'main'});
      if(method==='GET'){
        const id=path.split('/').at(-1);
        if(path.startsWith('/git/ref/'))return reply({object:{sha:head}});
        if(path.startsWith('/git/commits/'))return reply({tree:{sha:commits.get(id)}});
        if(path.startsWith('/git/trees/'))return reply({truncated:false,tree:Object.entries(trees.get(id)).map(([path,sha])=>({path,sha,type:'blob',mode:'100644'}))});
        if(path.startsWith('/git/blobs/'))return reply({encoding:'base64',content:encode(blobs.get(id))});
        return reply({message:'Not Found'},404);
      }
      if(path==='/git/blobs')return reply({sha:put(new TextDecoder().decode(Uint8Array.from(atob(data.content),c=>c.charCodeAt(0))))},201);
      if(path==='/git/trees'){for(const entry of data.tree)files[entry.path]=entry.sha;const id=sha();trees.set(id,{...files});return reply({sha:id},201);}
      if(path==='/git/commits'){const id=sha();commits.set(id,data.tree);return reply({sha:id},201);}
      if(method==='PATCH'){head=data.sha;return reply({object:{sha:head}});}
      return reply({message:'Not Found'},404);
    };
    await syncNow();
  });
  await app.until(()=>assetStore.status.state==='done',null,'첫 동기화');
}
// 창을 쓰는 동안 다른 기기(실제 동기화) 또는 다른 탭(storage 알림)이 기록을 바꾼다. change는 페이지에서 실행할 (items, doc) 함수다.
async function changeRecords(app,via,change){
  await app.evaluate(new Function('via',`return (async()=>{const change=${change};
    if(via==='sync'){pushRemote(change);await syncNow();return;}
    const key='etf-planner-assets-v1',next=JSON.parse(JSON.stringify(assetStore.doc));change(next.allocation.groups[0].items,next);next.allocation.savedAt=new Date(Date.now()+1000).toISOString();
    const newValue=JSON.stringify(next);localStorage.setItem(key,newValue);dispatchEvent(new StorageEvent('storage',{key,newValue,storageArea:localStorage}));})()`),via);
  await app.settle();
}
module.exports={planSheetStorage,connection,connectRecords,changeRecords};
