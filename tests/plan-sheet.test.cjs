// 모바일 계획 목록 창(js/purchases.js purchasePlanSheet)을 실제 index.html·앱 스크립트로 띄워 Chromium의 터치·키로 누른다. 줄 내용·순서 계산은 purchases.test.cjs가 본다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {withBrowser}=require('./helpers/browser-paint.cjs');
const {planSheetStorage,connection,connectRecords,changeRecords}=require('./helpers/plan-sheet-app.cjs');
const isOpen=app=>app.evaluate(()=>!!document.querySelector('.plan-sheet'));
const openSheet=async app=>{await app.tap('#purchasePlansToggle');assert.ok(await isOpen(app),'이름을 누르면 열림');};
const box=(app,s)=>app.evaluate(s=>{const r=document.querySelector(s).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,height:r.height};},s);
// 화면에 보이는 줄의 이름과 오른쪽 내용이 겹치거나 창 밖으로 나가지 않는지 잰다.
const layout=app=>app.evaluate(()=>{
  const sheet=document.querySelector('.plan-sheet').getBoundingClientRect(),problems=[];
  for(const row of document.querySelectorAll('.ps-row')){
    if(!row.getClientRects().length)continue;
    const main=row.querySelector('.ps-main').getBoundingClientRect(),end=row.querySelector('.ps-end').getBoundingClientRect(),name=row.querySelector('strong').getBoundingClientRect(),seen=row.querySelector('em')?.getBoundingClientRect(),id=row.dataset.purchaseSelect;
    if(main.right>end.left-9.5)problems.push(id+' 이름과 오른쪽 내용 사이 '+(end.left-main.right));
    if(end.right>sheet.right-25.5||main.left<sheet.left+25.5)problems.push(id+' 좌우 여백');
    if(name.right>main.right+.5||seen&&(seen.right>main.right+.5||seen.left<name.right))problems.push(id+' 이름 칸 넘침');
    if(name.width<40)problems.push(id+' 이름 칸이 너무 좁음 '+name.width);
    for(const n of row.querySelectorAll('strong,.ps-sub,.ps-end>*'))if(n.getBoundingClientRect().height>36)problems.push(id+' 두 줄이 됨');
  }
  return {problems,rows:[...document.querySelectorAll('.ps-row')].filter(r=>r.getClientRects().length).length,wide:document.documentElement.scrollWidth-innerWidth,bodyWide:document.querySelector('.ps-body').scrollWidth-document.querySelector('.ps-body').clientWidth};
});
test('계획 목록 창 실제 Chromium 배치: 393px 다크·라이트에서 창·머리·목록·검색칸이 제자리에 있고 긴 이름이 넘치지 않는다',async()=>withBrowser(async b=>{
  for(const theme of ['dark','light']){
    const app=await b.app({storage:planSheetStorage(),theme});await openSheet(app);
    const sheet=await box(app,'.plan-sheet'),foot=await box(app,'.ps-foot'),search=await box(app,'.ps-search'),body=await box(app,'.ps-body');
    assert.deepEqual([sheet.left,sheet.right,sheet.top,sheet.bottom],[0,393,64,852],theme+' 창 자리');
    assert.equal(foot.bottom,852);assert.equal(search.height,44);assert.ok(Math.abs(body.bottom-foot.top)<1,'목록은 검색칸 위까지');
    assert.deepEqual(await layout(app),{problems:[],rows:15,wide:0,bodyWide:0},theme);
    // 계획마다 떨어진 카드이고, 윗줄 길이는 그 계획의 완료 회차 비율이다. 카드 가장자리를 눌러도 열린다.
    const cards=await app.evaluate(()=>[...document.querySelectorAll('.plan-cell')].map(c=>{const r=c.getBoundingClientRect(),row=c.querySelector('.ps-row').getBoundingClientRect(),line=getComputedStyle(c,'::before');return {top:r.top,bottom:r.bottom,flush:row.left===r.left&&row.right===r.right&&row.height===r.height,group:c.dataset.planGroup,count:c.querySelector('.ps-sub')?.textContent.match(/(\d+)\/(\d+)회/)?.slice(1).map(Number),line:line.content==='none'?null:parseFloat(line.backgroundSize)};}));
    cards.forEach((c,i)=>{if(i)assert.ok(c.top-cards[i-1].bottom>=6,`카드 사이 ${c.top-cards[i-1].bottom}`);assert.ok(c.flush,'줄이 카드를 가득 채움');assert.equal(c.line,c.group==='done'?null:c.count?+(c.count[0]/c.count[1]*100).toFixed(1):0,JSON.stringify(c));});
    assert.ok(cards.some(c=>c.line>0),'체결한 회차가 있는 카드');
    // 창 밖은 모두 배경이 덮는다(머리말·탭이 창 위로 올라오지 않음).
    assert.deepEqual(await app.evaluate(()=>[[30,20],[200,50],[200,300],[40,820]].map(([x,y])=>{const n=document.elementFromPoint(x,y);return n.closest('.plan-sheet')?'창':n.className;})),['bp-plans-backdrop','bp-plans-backdrop','창','창']);
    // 끝까지 내리면 마지막 줄이 검색칸과 옅어지는 자리 위에 온다.
    const last=await app.evaluate(()=>{const b=document.querySelector('.ps-body');b.scrollTop=b.scrollHeight;return [...document.querySelectorAll('.ps-row')].at(-1).getBoundingClientRect().bottom;});
    assert.ok(last<=foot.top-20,`마지막 줄 ${last} / 검색칸 ${foot.top}`);
    assert.deepEqual(app.errors,[]);await app.close();
  }
}));
test('계획 목록 창 실제 Chromium 닫기: 배경·손잡이·90px 넘게 끌기·Esc(뒤로 가기)는 창만 닫고, 덜 끌면 제자리로 돌아온다',async()=>withBrowser(async b=>{
  const app=await b.app({storage:planSheetStorage()});
  const focus=()=>app.evaluate(()=>document.activeElement.id);
  for(const [name,close] of [['배경',()=>app.tap([200,30])],['손잡이',()=>app.tap('#purchaseSheetClose')],['손잡이 끌기',()=>app.drag('#purchaseSheetClose',140)],['제목 끌기',()=>app.drag('#purchaseSheetTitle',140)],['Esc',()=>app.key('Escape','Escape',27)]]){
    await openSheet(app);await close();assert.equal(await isOpen(app),false,name);assert.equal(await focus(),'purchasePlansToggle',name+': 초점은 이름으로');
    assert.equal(await app.evaluate(()=>document.querySelector('#purchaseMain').inert),false,name);
  }
  await openSheet(app);await app.drag('#purchaseSheetClose',80);assert.ok(await isOpen(app),'80px');assert.equal((await box(app,'.plan-sheet')).top,64);
  await app.drag('#purchaseSheetClose',60,{drop:false});assert.ok(Math.abs((await box(app,'.plan-sheet')).top-124)<2,'손가락을 따라옴');await app.lift();assert.equal((await box(app,'.plan-sheet')).top,64);
  // 검색칸에 초점이 있어도(키보드가 올라온 상태) 끌어내리면 바로 닫힌다.
  await app.tap('#purchasePlanSearch');assert.equal(await focus(),'purchasePlanSearch');await app.drag('#purchaseSheetClose',140);assert.equal(await isOpen(app),false,'검색 중 끌기');
  // 길게 눌러 뜬 이름 창에서는 뒤로 가기 한 번에 그 창만 닫힌다.
  const named=()=>app.evaluate(()=>!!document.querySelector('dialog[open]'));
  await openSheet(app);await app.tap('[data-purchase-select=seen]',650);assert.ok(await named(),'길게 누르면 이름 창');assert.ok(await isOpen(app));
  await app.key('Escape','Escape',27);assert.equal(await named(),false);assert.ok(await isOpen(app),'목록 창은 남음');
  await app.key('Escape','Escape',27);assert.equal(await isOpen(app),false);
  assert.deepEqual(app.errors,[]);await app.close();
}));
test('계획 목록 창 실제 Chromium 스크롤: 목록 끝에서 더 밀어도 뒤 화면은 움직이지 않고, 다시 그려도 보던 자리와 창이 그대로다',async()=>withBrowser(async b=>{
  const app=await b.app({storage:planSheetStorage()});
  await app.evaluate(()=>{purchasePlanner.select('seen');purchasePlanner.render();scrollTo(0,60);});await app.settle();
  const page=()=>app.evaluate(()=>[scrollY,Math.round(document.querySelector('.top').getBoundingClientRect().top)]),before=await page();assert.equal(before[0],60);
  await openSheet(app);assert.deepEqual(await page(),before);
  const top=()=>app.evaluate(()=>Math.round(document.querySelector('.ps-body').scrollTop)),max=await app.evaluate(()=>{const b=document.querySelector('.ps-body');return b.scrollHeight-b.clientHeight;});
  assert.ok(max>100,'스크롤할 만큼 김');
  for(let i=0;i<6;i++)await app.drag([200,600],-380,{steps:10});
  assert.ok(Math.abs(await top()-max)<=1,'목록 끝까지');assert.deepEqual(await page(),before,'뒤 화면은 그대로');
  await app.drag([200,40],200,{steps:10});assert.ok(await isOpen(app));assert.deepEqual(await page(),before,'배경을 끌어도 그대로');
  assert.equal(await app.evaluate(()=>{document.querySelector('#purchasePlansToggle').focus();return document.activeElement.id;}),'purchasePlans','뒤 화면에는 초점이 가지 않음');
  await app.drag([200,300],150,{steps:10});const spot=await top();assert.ok(spot>0&&spot<max);
  await app.evaluate(()=>{const n=document.querySelector('.plan-sheet');purchasePlanner.render();const next=document.querySelector('.plan-sheet');globalThis.redrawn=n!==next&&next.getAnimations().length===0;});await app.settle();
  assert.ok(await app.evaluate(()=>redrawn),'다시 올라오지 않음');assert.ok(Math.abs(await top()-spot)<=1,'다시 그려도 보던 자리');
  await app.tap([200,30]);assert.equal(await isOpen(app),false);assert.deepEqual(await page(),before,'닫은 뒤에도 그대로');
  assert.deepEqual(app.errors,[]);await app.close();
}));
test('계획 목록 창 실제 Chromium 검색·거르기: 키보드 위로 검색칸이 올라오고, 모든 계획에서 찾으며, 지우면 거르던 목록으로 돌아온다',async()=>withBrowser(async b=>{
  const app=await b.app({storage:planSheetStorage()});await openSheet(app);
  const shown=()=>app.evaluate(()=>[...document.querySelectorAll('.ps-row')].filter(r=>r.getClientRects().length).map(r=>r.dataset.purchaseSelect)),title=()=>app.evaluate(()=>document.querySelector('#purchaseSheetTitle').textContent);
  assert.deepEqual(await app.evaluate(()=>[...document.querySelectorAll('[data-plan-filter]')].map(n=>n.textContent)),['전체 15','살 차례 3','진행 8','대기 2','완료 2']);
  await app.tap('[data-plan-filter=due]');assert.deepEqual(await shown(),['due2','due9','hit']);assert.deepEqual((await layout(app)).problems,[]);
  await app.tap('#purchasePlanSearch');
  // 안드로이드 키보드는 화면 크기를 두고 visualViewport만 줄인다. 그 상태를 만든다.
  await app.evaluate(()=>{Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>532});visualViewport.dispatchEvent(new Event('resize'));});await app.settle();
  assert.equal((await box(app,'.ps-foot')).bottom,532,'검색칸은 키보드 바로 위');assert.equal((await box(app,'.plan-sheet')).top,64);
  await app.type('긴 etf');assert.equal(await title(),'검색 결과 2');assert.deepEqual((await shown()).sort(),['due9','long'],'거르던 묶음 밖에서도 찾음');
  assert.deepEqual(await app.evaluate(()=>[...document.querySelectorAll('[data-purchase-select=due9] mark')].map(n=>n.textContent)),['긴','ETF']);
  assert.deepEqual(await app.evaluate(()=>['.ps-chips','.ps-add','.ps-clear'].map(s=>getComputedStyle(document.querySelector(s)).display!=='none')),[false,true,true]);
  await app.tap('#purchasePlanClear');assert.equal(await title(),'분할매수 15');assert.deepEqual(await shown(),['due2','due9','hit']);assert.equal(await app.evaluate(()=>document.activeElement.id),'purchasePlanSearch','지운 뒤 이어서 입력');
  await app.type('없는이름');assert.equal(await title(),'검색 결과 0');assert.ok(await app.evaluate(()=>document.querySelector('#purchasePlanNone').getClientRects().length>0));
  await app.tap('#purchasePlanClear');await app.type('월배당');await app.tap('[data-purchase-select=long]');assert.equal(await isOpen(app),false,'키보드가 올라온 채 찾은 줄을 눌러도 바로 열림');
  assert.equal(await app.evaluate(()=>document.querySelector('[data-purchase-item]').dataset.purchaseItem),'long');await openSheet(app);assert.equal(await title(),'분할매수 15','검색어는 남지 않음');
  await app.evaluate(()=>{delete visualViewport.height;visualViewport.dispatchEvent(new Event('resize'));});await app.settle();assert.equal((await box(app,'.ps-foot')).bottom,852,'키보드가 내려가면 제자리');
  assert.deepEqual(app.errors,[]);await app.close();
}));
test('계획 목록 창 실제 Chromium: 줄마다 누른 계획이 열리고 도달·다음 회차가 그 계획의 화면과 같다',async()=>withBrowser(async b=>{
  const app=await b.app({storage:planSheetStorage()});await openSheet(app);
  const rows=await app.evaluate(()=>[...document.querySelectorAll('.ps-row')].map(r=>({id:r.dataset.purchaseSelect,name:r.querySelector('strong').textContent,sub:r.querySelector('.ps-sub')?.textContent??'',end:r.querySelector('.ps-end').textContent})));
  assert.equal(rows.length,15);let compared=0;
  for(const row of rows){
    await app.evaluate(id=>document.querySelector(`[data-purchase-select="${id}"]`).scrollIntoView({block:'center'}),row.id);await app.settle();
    await app.tap(`[data-purchase-select="${row.id}"]`);assert.equal(await isOpen(app),false,row.id);
    const seen=await app.evaluate(()=>({id:document.querySelector('[data-purchase-item]').dataset.purchaseItem,name:document.querySelector('.bp-title-text').textContent,badge:document.querySelector('.bp-price')?.textContent??'',wait:document.querySelector('.buy-track-count')?.textContent??''}));
    assert.equal(seen.id,row.id);assert.equal(seen.name.replace(/ 매수대기$/,''),row.name);
    const due=/도달 (\d+)회/.exec(seen.badge),next=/다음 (.+?) ([+−][\d.,]+%)/.exec(seen.badge);
    if(due){assert.equal(row.end,`${due[1]}회 도달`,row.id);compared++;}
    else if(next){assert.ok(row.end.startsWith(next[2])&&row.sub.startsWith(`다음 ${next[1]}`),`${seen.badge} / ${row.sub} ${row.end}`);compared++;}
    else if(seen.wait&&row.end!=='도달'){assert.ok(row.end.startsWith(seen.wait.replace('-','−')),`${seen.wait} / ${row.end}`);compared++;}
    await openSheet(app);assert.equal(await app.evaluate(()=>document.querySelector('.ps-row.active').dataset.purchaseSelect),row.id,'보는 중');
  }
  assert.ok(compared>=9,`비교한 계획 ${compared}`);
  assert.deepEqual(app.errors,[]);await app.close();
}));
test('계획 목록 창 실제 Chromium 다른 화면: 가로로 돌려도 검색칸까지 보이고, 탭을 옮기면 닫히며, PC는 옆 목록만 쓴다',async()=>withBrowser(async b=>{
  const app=await b.app({storage:planSheetStorage()});await openSheet(app);
  await app.resize(852,393);const sheet=await box(app,'.plan-sheet'),foot=await box(app,'.ps-foot'),body=await box(app,'.ps-body');
  assert.deepEqual([sheet.top,sheet.bottom,foot.bottom],[64,393,393]);assert.ok(body.height>=100,`가로 목록 높이 ${body.height}`);assert.ok(sheet.left>0&&Math.abs(sheet.left-(852-sheet.right))<1,'가운데');
  await app.resize(393,852);assert.ok(await isOpen(app));
  await app.evaluate(()=>openTab('plans'));await app.settle();await app.evaluate(()=>openTab('buys'));await app.settle();assert.equal(await isOpen(app),false,'다른 탭을 다녀오면 닫힘');
  assert.deepEqual(app.errors,[]);await app.close();
  const pc=await b.app({storage:planSheetStorage(),width:1280,height:900,touch:false});
  await pc.evaluate(()=>document.querySelector('#purchasePlansToggle').click());await pc.settle();assert.equal(await isOpen(pc),false);
  assert.deepEqual(await pc.evaluate(()=>[...document.querySelectorAll('#purchasePlans .plan-item')].map(n=>n.dataset.purchaseSelect)),['goal','full','wait1','seen','long','due2','due9','hit','part','usd','wait2','none','nobudget','far','stage'],'자산 배분 순서 그대로');
  // 창의 카드 모양은 같은 칸(.plan-cell)을 쓰는 PC 옆 목록에 묻지 않는다.
  assert.deepEqual(await pc.evaluate(()=>[...new Set([...document.querySelectorAll('#purchasePlans .plan-cell')].map(n=>{const c=getComputedStyle(n);return [c.backgroundImage,c.backgroundColor,c.boxShadow,c.marginBottom,c.borderRadius,getComputedStyle(n,'::before').content,getComputedStyle(n,'::after').content].join('|');}))]),['none|rgba(0, 0, 0, 0)|none|0px|0px|none|none']);
  assert.ok((await box(pc,'#purchasePlans')).right<(await box(pc,'#purchaseMain')).left);assert.deepEqual(pc.errors,[]);await pc.close();
}));
// 창이 닫힌 뒤 남으면 안 되는 것: 창·inert·스크롤 잠금·뒤로 가기 감시·누름 표시(남으면 다시 그리기가 미뤄진다). watchBack은 CloseWatcher를 세도록 감싼다.
const watchBack=app=>app.evaluate(()=>{const Native=CloseWatcher;globalThis.backWatchers=new Set();globalThis.CloseWatcher=class extends Native{constructor(){super();backWatchers.add(this);this.addEventListener('close',()=>backWatchers.delete(this));}destroy(){backWatchers.delete(this);super.destroy();}};});
const left=app=>app.evaluate(()=>{const main=document.querySelector('#purchaseMain'),found={sheet:!!document.querySelector('.plan-sheet'),inert:main.inert,lock:getComputedStyle(document.documentElement).overflowY==='hidden',back:backWatchers.size};purchasePlanner.render();return {...found,held:document.querySelector('#purchaseMain')===main};});
const closed={sheet:false,inert:false,lock:false,back:0,held:false};
const focused=app=>app.evaluate(()=>{const n=document.activeElement;return n.id||n.dataset.purchaseSelect||n.dataset.planFilter||n.tagName;});
const rowsShown=app=>app.evaluate(()=>[...document.querySelectorAll('#purchasePlans [data-purchase-select]')].filter(r=>r.getClientRects().length).map(r=>r.dataset.purchaseSelect));
const openPlan=app=>app.evaluate(()=>document.querySelector('[data-purchase-item]')?.dataset.purchaseItem??null);
// 누른 계획의 기록만 바뀐 경우는 그 계획을 열고, 누른 계획이 어느 것인지 알 수 없게 된 경우(삭제·같은 id 둘)는 누름을 버린다.
const CHANGES=[
  ['모두 체결','stage',`items=>{for(const s of items.find(i=>i.id==='stage').buyPlan.stages)Object.assign(s,{done:true,actual:.01});}`,true],
  ['체결 취소','full',`items=>{const s=items.find(i=>i.id==='full').buyPlan.stages[0];delete s.done;delete s.actual;}`,true],
  ['메모만 바뀜','stage',`items=>{items.find(i=>i.id==='stage').buyPlan.note='합성 메모';}`,true],
  ['삭제','stage',`items=>{items.splice(items.findIndex(i=>i.id==='stage'),1);}`,false],
  ['같은 id 둘','stage',`items=>{items.push({...structuredClone(items.find(i=>i.id==='stage')),name:'겹친 계획',ticker:'100099'});}`,false]];
const WORDS={stage:'직접 입력 etf',full:'모두 산'};
test('계획 목록 창 실제 Chromium 누르는 사이 바뀐 기록: 다른 탭의 저장과 실제 동기화 모두 누른 계획을 열고, 삭제·중복이면 열지 않는다',async()=>withBrowser(async b=>{
  for(const via of ['storage','sync'])for(const [name,id,change,opens] of CHANGES){
    const label=`${via} ${name}`,row=`[data-purchase-select=${id}]`;
    // 동기화는 입력 중이면 기다렸다가 검색칸을 떠날 때(계획을 누를 때) 이어지므로, 마우스를 누른 채 기록이 바뀌게 한다.
    const app=await b.app({storage:{...planSheetStorage(),...(via==='sync'?connection:{})},...(via==='sync'?{touch:false}:{})});
    if(via==='sync')await connectRecords(app);await watchBack(app);
    await app.evaluate(()=>document.querySelector('#purchasePlansToggle').click());await app.settle();
    await app.evaluate(()=>document.querySelector('#purchasePlanSearch').focus());await app.type(WORDS[id]);const before=await rowsShown(app);assert.ok(before.includes(id),label);
    if(via==='sync'){
      const was=await app.evaluate(()=>JSON.stringify(assetStore.doc.allocation));await changeRecords(app,via,change);assert.equal(await app.evaluate(()=>JSON.stringify(assetStore.doc.allocation)),was,label+': 입력 중에는 기다림');
      const release=await app.press(row);await app.until(was=>JSON.stringify(assetStore.doc.allocation)!==was&&assetStore.status.state==='done',was,label+' 동기화');await release();
    }else{await changeRecords(app,via,change);assert.deepEqual(await rowsShown(app),before,label+': 입력 중에는 다시 그리지 않음');await app.tap(row);}
    if(opens){assert.equal(await openPlan(app),id,label);assert.equal(await focused(app),'purchasePlansToggle',label);assert.deepEqual(await left(app),closed,label);}
    else{
      assert.ok(await isOpen(app),label+': 창은 남음');assert.equal(await openPlan(app),'goal',label);assert.equal((await rowsShown(app)).includes(id),name!=='삭제',label);
      await app.evaluate(()=>document.querySelector('.bp-plans-backdrop').click());await app.settle();assert.deepEqual(await left(app),closed,label);
    }
    assert.deepEqual(app.errors,[],label);await app.close();
  }
  // 길게 눌러 이름을 바꾸는 동작도 같은 버튼으로 이어진다.
  const app=await b.app({storage:planSheetStorage()});await openSheet(app);await app.tap('#purchasePlanSearch');await app.type(WORDS.stage);await changeRecords(app,'storage',CHANGES[0][2]);
  await app.tap('[data-purchase-select=stage]',650);assert.ok(await app.evaluate(()=>document.querySelector('#nameDialog').open),'이름 창');assert.deepEqual(app.errors,[]);await app.close();
}));
test('계획 목록 창 실제 Chromium 계획 수가 바뀐 검색: 하나만 남으면 검색어와 관계없이 보이고, 모두 없어지면 창이 닫히며, 다시 늘면 검색칸이 비어 있다',async()=>withBrowser(async b=>{
  const view=app=>app.evaluate(()=>{const seen=s=>!!document.querySelector(s)?.getClientRects().length;return {title:document.querySelector('#purchaseSheetTitle').textContent,search:seen('#purchasePlanSearch'),clear:seen('#purchasePlanClear'),none:seen('#purchasePlanNone')};});
  const keep=n=>`items=>{globalThis.kept??=structuredClone(items);items.splice(0,items.length,...structuredClone(kept.slice(0,${n})));}`;
  for(const word of ['없는이름','목표'])for(const leave of ['초점 해제','지우기','닫기']){
    const label=`${word} ${leave}`,app=await b.app({storage:planSheetStorage()});await watchBack(app);await openSheet(app);await app.tap('#purchasePlanSearch');await app.type(word);
    await changeRecords(app,'storage',keep(1));
    if(leave==='초점 해제'){await app.evaluate(()=>document.activeElement.blur());await app.settle();}
    else if(leave==='지우기')await app.tap('#purchasePlanClear');
    else{await app.tap('#purchaseSheetClose');assert.deepEqual(await left(app),closed,label);await openSheet(app);}
    assert.deepEqual(await rowsShown(app),['goal'],label);assert.deepEqual(await view(app),{title:'분할매수 1',search:false,clear:false,none:false},label);
    await changeRecords(app,'storage',keep(3));assert.deepEqual((await rowsShown(app)).sort(),['full','goal','wait1'],label+': 다시 늘어남');assert.deepEqual(await view(app),{title:'분할매수 3',search:true,clear:false,none:false},label);
    // 둘 이상이면 검색어를 지키고, 없으면 안내와 지우기가 있다.
    await app.tap('#purchasePlanSearch');await app.type(word);await changeRecords(app,'storage',keep(2));await app.evaluate(()=>document.activeElement.blur());await app.settle();
    assert.deepEqual(await rowsShown(app),word==='목표'?['goal']:[],label);assert.deepEqual(await view(app),{title:`검색 결과 ${word==='목표'?1:0}`,search:true,clear:true,none:word!=='목표'},label);
    await changeRecords(app,'storage',keep(0));assert.deepEqual(await left(app),closed,label+': 계획이 없으면 닫힘');
    await changeRecords(app,'storage',keep(2));assert.equal(await isOpen(app),false,label);await openSheet(app);assert.deepEqual(await rowsShown(app),['goal','full'],label);
    assert.deepEqual(app.errors,[],label);await app.close();
  }
}));
test('계획 목록 창 실제 Chromium 초점: Tab·Shift+Tab은 창 안에서 돌고, 다시 그려도 그 자리에 있으며, 닫으면 이름으로 돌아온다',async()=>withBrowser(async b=>{
  const app=await b.app({storage:planSheetStorage()});await watchBack(app);const tab=(back=false)=>app.key('Tab','Tab',9,back?8:0);
  await openSheet(app);assert.equal(await focused(app),'purchasePlans');
  const stops=await app.evaluate(()=>[...document.querySelectorAll('.plan-sheet button,.plan-sheet input')].filter(n=>n.getClientRects().length).map(n=>n.id||n.dataset.purchaseSelect||n.dataset.planFilter));assert.equal(stops.at(-1),'purchasePlanSearch');assert.equal(stops.length,23);
  for(const stop of [...stops,stops[0]]){await tab();assert.equal(await focused(app),stop);}
  await tab(true);assert.equal(await focused(app),'purchasePlanSearch','처음에서 뒤로');await tab(true);assert.equal(await focused(app),stops.at(-2));
  await app.tap('#purchasePlanSearch');await app.type('없는이름');await tab();assert.equal(await focused(app),'purchasePlanClear');await tab();assert.equal(await focused(app),'purchaseSheetClose');
  await app.tap('#purchasePlanClear');for(const back of [false,true]){await app.evaluate(()=>document.activeElement.blur());await tab(back);assert.equal(await focused(app),back?'purchasePlanSearch':'purchaseSheetClose','초점을 잃은 뒤');}
  assert.equal(await app.evaluate(()=>{document.querySelector('#themeSettingsBtn').focus();return document.activeElement.id;}),'purchasePlans','창 밖으로 간 초점은 되돌림');
  for(const s of ['[data-plan-filter=run]','[data-purchase-select=far]','#addPurchase']){await app.evaluate(s=>{document.querySelector(s).focus();purchasePlanner.render();},s);assert.ok(await app.evaluate(s=>document.activeElement===document.querySelector(s),s),'다시 그린 뒤 '+s);}
  await app.evaluate(()=>document.querySelector('[data-purchase-select=stage]').focus());await changeRecords(app,'storage',CHANGES[3][2]);assert.equal(await focused(app),'purchasePlans','초점을 둔 계획이 없어지면 창으로');
  // 이름 변경 창이 뜨면 초점을 빼앗지 않고, 닫으면 다시 창 안에서 돈다.
  await app.tap('[data-purchase-select=due2]',650);const naming=()=>app.evaluate(()=>!!document.activeElement.closest('#nameDialog'));assert.ok(await naming());await tab();assert.equal(await app.evaluate(()=>document.activeElement.type),'submit','이름 칸에서 저장 버튼으로');
  await app.key('Escape','Escape',27);assert.ok(await isOpen(app));await tab();assert.ok(await app.evaluate(()=>!!document.activeElement.closest('.plan-sheet')));
  // 닫는 길마다 이름으로 돌아오고 남는 것이 없다.
  await app.key('Escape','Escape',27);assert.deepEqual(await left(app),closed);
  for(const [name,close] of [['배경',()=>app.tap([200,30])],['손잡이',()=>app.tap('#purchaseSheetClose')],['끌기',()=>app.drag('#purchaseSheetTitle',140)],['뒤로 가기',()=>app.key('Escape','Escape',27)],['Enter로 닫기',async()=>{await tab();await app.evaluate(()=>document.activeElement.click());await app.settle();}],['계획 고르기',()=>app.tap('[data-purchase-select=due2]')]]){
    await openSheet(app);await close();assert.equal(await focused(app),'purchasePlansToggle',name);assert.deepEqual(await left(app),closed,name);
  }
  await changeRecords(app,'storage',`items=>{delete items.find(i=>i.id==='far').buyPlan;}`); // 계획 없는 종목이 있어야 추가 창이 열린다
  await openSheet(app);await app.tap('#addPurchase');assert.ok(await app.evaluate(()=>document.querySelector('#purchaseDialog').open));await app.key('Escape','Escape',27);assert.equal(await focused(app),'purchasePlansToggle','추가 창을 닫은 뒤');assert.deepEqual(await left(app),closed,'추가');
  // 자산 배분·알림에서 온 이동과 다른 탭
  for(const [name,hash,id] of [['자산 이동','#go?tab=buys&id=seen','seen'],['알림 이동','#alert?ticker=100009&line='+encodeURIComponent('분할매수 2차'),'part']]){
    await openSheet(app);await app.evaluate(hash=>{location.hash=hash;},hash);await app.settle();await app.until(id=>document.querySelector('[data-purchase-item]')?.dataset.purchaseItem===id,id,name);assert.deepEqual(await left(app),closed,name);
  }
  await openSheet(app);await app.evaluate(()=>openTab('plans'));await app.settle();await tab();assert.ok(await app.evaluate(()=>!document.activeElement.closest('#buysView')),'다른 탭에서는 초점을 붙잡지 않음');
  await app.evaluate(()=>openTab('buys'));await app.settle();assert.deepEqual(await left(app),closed,'다른 탭');
  assert.deepEqual(app.errors,[]);await app.close();
}));
test('계획 목록 창 실제 Chromium 폭이 바뀐 PC: 좁혀 연 창은 넓히면 닫히고 옆 목록·검색어·초점이 이어지며, 휴대폰을 돌릴 때는 창이 남는다',async()=>withBrowser(async b=>{
  for(const word of ['','etf']){
    const app=await b.app({storage:planSheetStorage(),width:650,height:900,touch:false});await watchBack(app);const toggle=async()=>{await app.evaluate(()=>document.querySelector('#purchasePlansToggle').click());await app.settle();};
    await toggle();assert.ok(await isOpen(app));await app.resize(690,900);assert.ok(await isOpen(app),'700px까지는 창');
    if(word){await app.evaluate(()=>document.querySelector('#purchasePlanSearch').focus());await app.type(word);await app.evaluate(()=>document.activeElement.setSelectionRange(1,2));}
    const shown=(await rowsShown(app)).sort();await app.resize(1280,900);assert.deepEqual(await left(app),closed,'1280px');
    assert.ok((await box(app,'aside#purchasePlans')).right<(await box(app,'#purchaseMain')).left,'옆 목록');assert.deepEqual((await rowsShown(app)).sort(),shown);assert.equal(await app.evaluate(()=>document.querySelector('#purchasePlanSearch').value),word);
    await app.resize(650,900);assert.equal(await isOpen(app),false);await toggle();assert.equal((await rowsShown(app)).length,15,'새로 열면 처음부터');
    await app.resize(1280,900);assert.equal(await focused(app),'purchasePlansToggle');assert.deepEqual(await left(app),closed);
    assert.deepEqual(app.errors,[]);await app.close();
  }
  const pc=await b.app({storage:planSheetStorage(),width:650,height:900,touch:false});await pc.evaluate(()=>document.querySelector('#purchasePlansToggle').click());await pc.settle();await pc.evaluate(()=>document.querySelector('#purchasePlanSearch').focus());await pc.type('etf');await pc.evaluate(()=>document.activeElement.setSelectionRange(1,2));
  await pc.resize(1280,900);assert.deepEqual(await pc.evaluate(()=>[document.activeElement.id,document.activeElement.selectionStart,document.activeElement.selectionEnd]),['purchasePlanSearch',1,2],'이어서 입력');await pc.close();
  const app=await b.app({storage:planSheetStorage()});await openSheet(app);await app.tap('#purchasePlanSearch');await app.type('etf');const shown=await rowsShown(app);
  for(const size of [[852,393],[393,852]]){await app.resize(...size);assert.ok(await isOpen(app));assert.deepEqual(await rowsShown(app),shown);assert.equal(await focused(app),'purchasePlanSearch');}
  assert.deepEqual(app.errors,[]);await app.close();
}));
// 현재 상세 계획과 목록에서 누른 대상은 별개다. 두 개의 기록 변경 경로에서 상세 계획이 사라진 뒤에도 남은 목록 동작은 처리한다.
const removeViewed='items=>{delete items.find(i=>i.id==="seen").buyPlan;}';
const replacePressed='items=>{items.find(i=>i.id==="stage").ticker="100099";}';
const changeViewed=(extra='')=>`items=>{delete items.find(i=>i.id==="seen").buyPlan;${extra}}`;
async function openViewed(app,mouse=false){
  await app.evaluate(()=>{purchasePlanner.select('seen');purchasePlanner.render();});
  if(mouse){await app.evaluate(()=>document.querySelector('#purchasePlansToggle').click());await app.settle();}
  else await openSheet(app);
  assert.equal(await openPlan(app),'seen');assert.ok(await isOpen(app));
}
test('계획 목록 창 실제 Chromium 상세 계획 삭제: 보는 계획만 없어져도 목록 닫기·선택·추가·검색·거르기·이름 변경은 누른 대상으로 처리한다',async()=>withBrowser(async b=>{
  for(const via of ['storage','sync'])for(const [label,selector] of [['닫기','#purchaseSheetClose'],['계획 선택','[data-purchase-select=stage]'],['기본으로 바뀐 계획 선택','[data-purchase-select=goal]'],['추가','#addPurchase'],['검색 지우기','#purchasePlanClear'],['거르기','[data-plan-filter=run]'],['길게 누르기','[data-purchase-select=stage]']]){
    if(via==='sync'&&label==='길게 누르기')continue; // 실제 sync는 마우스 누름/뗌, 길게 누르기는 storage 터치 경로에서 확인
    const mouse=via==='sync'||label==='거르기',app=await b.app({storage:{...planSheetStorage(),...(via==='sync'?connection:{})},...(mouse?{touch:false}:{} )});
    if(via==='sync')await connectRecords(app);await watchBack(app);await openViewed(app,mouse);
    if(label!=='거르기'){await app.evaluate(()=>document.querySelector('#purchasePlanSearch').focus());await app.type(label==='기본으로 바뀐 계획 선택'?'목표':WORDS.stage);}
    const was=await app.evaluate(()=>JSON.stringify(assetStore.doc.allocation));
    if(label==='거르기'){
      const release=await app.press(selector);await changeRecords(app,via,removeViewed);
      await app.until(was=>JSON.stringify(assetStore.doc.allocation)!==was,was,'누르는 사이 기록 갱신');await release();
    }else{
      await changeRecords(app,via,removeViewed);assert.equal(await openPlan(app),'seen','검색 중에는 이전 화면');
      if(via==='sync'){
        const release=await app.press(selector);await app.until(was=>JSON.stringify(assetStore.doc.allocation)!==was&&assetStore.status.state==='done',was,'실제 동기화');await release();
      }else await app.tap(selector,label==='길게 누르기'?650:0);
    }
    assert.equal(await openPlan(app),label==='계획 선택'?'stage':'goal',via+' '+label);
    if(['닫기','계획 선택','기본으로 바뀐 계획 선택','추가'].includes(label)){
      assert.equal(await isOpen(app),false,via+' '+label);
      if(label==='추가'){assert.ok(await app.evaluate(()=>document.querySelector('#purchaseDialog').open),'실제 추가 창');await app.key('Escape','Escape',27);}
      assert.deepEqual(await left(app),closed,via+' '+label);
    }else{
      assert.ok(await isOpen(app),via+' '+label);
      if(label==='검색 지우기')assert.deepEqual(await app.evaluate(()=>[document.querySelector('#purchasePlanSearch').value,document.activeElement.id]),['','purchasePlanSearch']);
      if(label==='거르기')assert.equal(await app.evaluate(()=>document.querySelector('[data-plan-filter=run]').getAttribute('aria-pressed')),'true');
      if(label==='길게 누르기'){
        assert.ok(await app.evaluate(()=>document.querySelector('#nameDialog').open),'이름 창');
        assert.match(await app.evaluate(()=>document.querySelector('#nameTitle').textContent),/직접 입력/);
        await app.key('Escape','Escape',27);
      }
      await app.evaluate(()=>document.querySelector('#purchasePlansBackdrop').click());await app.settle();assert.deepEqual(await left(app),closed,via+' '+label);
    }
    assert.deepEqual(app.errors,[]);await app.close();
  }
}));
test('계획 목록 창 실제 Chromium 누른 대상 검증: 보는 계획 삭제와 함께 누른 계획이 삭제·중복·같은 ID 다른 종목으로 대체되면 열거나 이름을 바꾸지 않는다',async()=>withBrowser(async b=>{
  const bad=[
    ['삭제',changeViewed('delete items.find(i=>i.id==="stage").buyPlan;')],
    ['중복',changeViewed('items.push({...structuredClone(items.find(i=>i.id==="stage")),name:"겹친 계획",ticker:"100099"});')],
    ['교체',changeViewed('items.find(i=>i.id==="stage").ticker="100099";')],
    ['보는 계획은 그대로, 교체',replacePressed]
  ];
  for(const [name,change] of bad)for(const hold of [0,650]){
    const app=await b.app({storage:planSheetStorage()});await watchBack(app);await openViewed(app);await app.tap('#purchasePlanSearch');await app.type(WORDS.stage);
    await changeRecords(app,'storage',change);await app.tap('[data-purchase-select=stage]',hold);
    assert.ok(await isOpen(app),name+' '+hold);assert.equal(await openPlan(app),name.startsWith('보는 계획은')?'seen':'goal',name+' '+hold);
    assert.equal(await app.evaluate(()=>document.querySelector('#nameDialog').open),false,name+' '+hold);
    await app.tap('#purchaseSheetClose');assert.deepEqual(await left(app),closed);
    assert.deepEqual(app.errors,[]);await app.close();
  }
}));
test('계획 목록 창 실제 Chromium 바깥 누름: 마우스로 누르는 동안 기록이 바뀌어도 배경은 뗄 때까지 살아 있고 한 번에 닫힌다',async()=>withBrowser(async b=>{
  for(const via of ['none','storage','sync']){
    const app=await b.app({storage:{...planSheetStorage(),...(via==='sync'?connection:{})},width:650,height:852,touch:false});
    if(via==='sync')await connectRecords(app);await watchBack(app);await openViewed(app,true);
    await app.evaluate(()=>document.querySelector('#purchasePlanSearch').focus());await app.type(WORDS.stage);
    const was=await app.evaluate(()=>{globalThis.beforeBackdrop=document.querySelector('#purchasePlansBackdrop');return JSON.stringify(assetStore.doc.allocation);});
    if(via!=='none')await changeRecords(app,via,CHANGES[2][2]);
    const release=await app.press([200,30]);
    if(via!=='none')await app.until(was=>JSON.stringify(assetStore.doc.allocation)!==was,was,'누르는 사이 기록 갱신');
    await new Promise(r=>setTimeout(r,180));await app.settle();
    assert.ok(await app.evaluate(()=>document.querySelector('#purchasePlansBackdrop')===beforeBackdrop),via+': 누르던 배경 보존');
    await release();assert.equal(await focused(app),'purchasePlansToggle');assert.deepEqual(await left(app),closed,via);assert.equal(await openPlan(app),'seen');assert.deepEqual(app.errors,[]);await app.close();
  }
}));
const hidePressed='items=>{const x=items.find(i=>i.id==="stage");x.name="다른 종목";x.buyPlan.cardName="다른 이름";}';
test('계획 목록 창 실제 Chromium 행 초점: PC로 넓힐 때 같은 계획을 잇고 삭제·중복·교체·검색에서 숨은 행은 잇지 않는다',async()=>withBrowser(async b=>{
  const cases=[
    ['그대로',null,'stage'],['체결 변경',CHANGES[0][2],'stage'],['삭제',CHANGES[3][2],'purchasePlansToggle'],
    ['중복',CHANGES[4][2],'purchasePlansToggle'],['교체',replacePressed,'purchasePlansToggle'],
    ['검색에서 숨김',hidePressed,'purchasePlansToggle']
  ];
  for(const [name,change,want] of cases){
    const app=await b.app({storage:planSheetStorage(),width:650,height:852,touch:false});await watchBack(app);await openViewed(app,true);
    await app.evaluate(()=>document.querySelector('#purchasePlanSearch').focus());await app.type(WORDS.stage);
    const row='[data-purchase-select=stage]';await app.evaluate(row=>document.querySelector(row).focus(),row);await app.settle();assert.equal(await focused(app),'stage');
    let release=null;
    if(change){// 누름 중 갱신으로 이전 행이 화면에 남은 상태에서 폭을 바꾼다.
      release=await app.press(row);await changeRecords(app,'storage',change);assert.equal(await focused(app),'stage');
    }
    await app.resize(1280,900);
    assert.equal(await focused(app),want,name);
    if(want==='stage')assert.ok(await app.evaluate(()=>!!document.activeElement.closest('aside#purchasePlans')&&document.activeElement.getClientRects().length>0),name+' 옆 목록의 실제 표시 행');
    assert.equal(await app.evaluate(()=>document.querySelector('#purchasePlanSearch').value),WORDS.stage,name+' 검색어 보존');
    if(release)await release();
    assert.deepEqual(await left(app),closed,name);
    assert.deepEqual(app.errors,[]);await app.close();
  }
}));
test('계획 목록 창 실제 Chromium 다시 그린 뒤 초점: 거르기·검색으로 행이 숨겨지거나 ID가 중복·교체되면 보이는 창에 초점을 둔다',async()=>withBrowser(async b=>{
  const scenarios=[
    ['살 차례에서 완료','due2','items=>{items.find(i=>i.id==="due2").buyPlan={stages:[{id:"z",price:1,shares:1,done:true,actual:.01}]};}'],
    ['검색에서 사라짐','stage',hidePressed],
    ['중복','stage',CHANGES[4][2]],['교체','stage',replacePressed],['체결 변경','stage',CHANGES[0][2],'stage']
  ];
  for(const [name,id,change,want='purchasePlans'] of scenarios){
    const app=await b.app({storage:planSheetStorage()});await openSheet(app);
    if(id==='due2')await app.tap('[data-plan-filter=due]');
    else{await app.tap('#purchasePlanSearch');await app.type(WORDS.stage);}
    await app.evaluate(id=>document.querySelector(`[data-purchase-select=${id}]`).focus(),id);await app.settle();assert.equal(await focused(app),id);
    await changeRecords(app,'storage',change);
    assert.equal(await focused(app),want,name);assert.ok(await app.evaluate(()=>!!document.activeElement.closest('.plan-sheet')&&document.activeElement.getClientRects().length>0),name+' 창에 보임');
    if(want==='purchasePlans'){await app.key('Tab','Tab',9);assert.equal(await focused(app),'purchaseSheetClose',name);}
    assert.deepEqual(app.errors,[]);await app.close();
  }
}));
test('계획 목록 창 실제 Chromium 외부 이동: 누르는 동안 알림·자산 배분·다른 탭으로 이동하면 옛 창의 늦은 누름은 새 화면을 바꾸지 않는다',async()=>withBrowser(async b=>{
  for(const changed of [false,true])for(const [name,hash,id] of [['자산 이동','#go?tab=buys&id=due2','due2'],['알림 이동','#alert?ticker=100009&line='+encodeURIComponent('분할매수 2차'),'part'],['다른 탭','#plans','seen']]){
    const app=await b.app({storage:planSheetStorage(),width:650,height:852,touch:false});await watchBack(app);await openViewed(app,true);
    await app.evaluate(()=>document.querySelector('#purchasePlanSearch').focus());await app.type(WORDS.stage);
    if(changed)await changeRecords(app,'storage',CHANGES[2][2]);
    const release=await app.press('[data-purchase-select=stage]');
    await app.evaluate(hash=>{location.hash=hash;},hash);await app.settle();
    if(name!=='다른 탭'){assert.equal(await openPlan(app),id,name+' 누르는 중 실제 이동');assert.equal(await isOpen(app),false,name);}
    await release();
    if(name==='다른 탭'){assert.equal(await app.evaluate(()=>state.tab),'plans');await app.evaluate(()=>openTab('buys'));await app.settle();}
    assert.equal(await openPlan(app),id,name+' 늦은 누름 방지');assert.deepEqual(await left(app),closed,name);
    assert.deepEqual(app.errors,[]);await app.close();
  }
}));
test('계획 목록 창 실제 Chromium 제목 누름: 보는 계획 삭제 중에도 목록을 열거나 PC의 새 현재 행에 초점을 두되 외부 이동·계획 0개는 열지 않는다',async()=>withBrowser(async b=>{
  for(const via of ['storage','sync'])for(const width of [650,1280]){
    const app=await b.app({storage:{...planSheetStorage(),...(via==='sync'?connection:{})},width,height:852,touch:false});
    if(via==='sync')await connectRecords(app);await watchBack(app);
    await app.evaluate(()=>{purchasePlanner.select('seen');purchasePlanner.render();});await app.settle();
    const release=await app.press('#purchasePlansToggle');await changeRecords(app,via,removeViewed);assert.equal(await openPlan(app),'seen','누르는 동안 화면 보존');
    await release();assert.equal(await openPlan(app),'goal',via+' '+width);
    if(width===650){assert.ok(await isOpen(app),via);await app.tap('#purchaseSheetClose');}
    else{assert.equal(await isOpen(app),false,via);assert.equal(await focused(app),'goal',via+' 옆 목록');}
    assert.deepEqual(await left(app),closed);assert.deepEqual(app.errors,[]);await app.close();
  }
  for(const mode of ['0개','외부 이동']){
    const app=await b.app({storage:planSheetStorage(),width:650,height:852,touch:false});await watchBack(app);
    await app.evaluate(()=>{purchasePlanner.select('seen');purchasePlanner.render();});await app.settle();
    const release=await app.press('#purchasePlansToggle');
    await changeRecords(app,'storage',mode==='0개'?'items=>{for(const i of items)delete i.buyPlan;}':removeViewed);
    if(mode==='외부 이동'){await app.evaluate(()=>{location.hash='#go?tab=buys&id=due2';});await app.settle();}
    await release();assert.equal(await openPlan(app),mode==='0개'?null:'due2',mode);
    assert.deepEqual(await left(app),closed,mode);assert.deepEqual(app.errors,[]);await app.close();
  }
}));
test('계획 목록 창 실제 Chromium 새 정렬 초점: 완료로 재정렬되어 행이 스크롤 영역 밖으로 옮겨가면 기존 스크롤을 유지하고 창에 초점을 둔다',async()=>withBrowser(async b=>{
  const app=await b.app({storage:planSheetStorage()});await openSheet(app);
  const row='[data-purchase-select=due2]';
  const read=app=>app.evaluate(row=>{const body=document.querySelector('.ps-body'),n=document.querySelector(row),r=n.getBoundingClientRect(),clip=body.getBoundingClientRect();return {top:body.scrollTop,inside:r.bottom>clip.top&&r.top<clip.bottom};},row);
  await app.evaluate(row=>document.querySelector(row).focus(),row);await app.settle();assert.equal(await focused(app),'due2');
  const before=await read(app);assert.ok(before.inside);
  await changeRecords(app,'storage','items=>{items.find(i=>i.id==="due2").buyPlan.note="합성 메모";}');
  assert.equal(await focused(app),'due2','같은 위치에 남는 행');assert.deepEqual(await read(app),before);
  await changeRecords(app,'storage','items=>{items.find(i=>i.id==="due2").buyPlan={stages:[{id:"z",price:1,shares:1,done:true,actual:.01}]};}');
  const after=await read(app);assert.equal(after.inside,false,'행은 실제 목록 밖');assert.equal(after.top,before.top,'보던 스크롤 유지');assert.equal(await focused(app),'purchasePlans');await app.key('Tab','Tab',9);assert.equal(await focused(app),'purchaseSheetClose');assert.deepEqual(app.errors,[]);await app.close();
}));
test('계획 목록 창 실제 Chromium PC 옆 목록 초점: 마지막 행까지 목록만 스크롤해 보이게 하고 페이지 위치는 유지한다',async()=>withBrowser(async b=>{
  const app=await b.app({storage:planSheetStorage(),width:650,height:852,touch:false});await watchBack(app);await openViewed(app,true);
  await app.evaluate(()=>document.querySelector('[data-purchase-select=stage]').focus());await app.settle();assert.equal(await focused(app),'stage');
  const y=await app.evaluate(()=>scrollY);await app.resize(1280,852);
  assert.equal(await focused(app),'stage');
  const after=await app.evaluate(()=>{const list=document.querySelector('#purchaseList'),r=document.activeElement.getBoundingClientRect(),clip=list.getBoundingClientRect();return {y:scrollY,top:list.scrollTop,scrollable:list.scrollHeight>list.clientHeight,visible:r.top>=clip.top-1&&r.bottom<=clip.bottom+1};});
  assert.equal(after.y,y,'페이지 스크롤 유지');assert.ok(after.visible,'목록 안의 초점 행');if(after.scrollable)assert.ok(after.top>0,'목록 자체 스크롤');assert.deepEqual(await left(app),closed);assert.deepEqual(app.errors,[]);await app.close();
}));
test('계획 목록 창 실제 Chromium 이전 세션: 닫고 다시 연 뒤 이전 창에서 지연된 동작은 새 창의 선택·이름·추가·필터·지우기를 바꾸지 않는다',async()=>withBrowser(async b=>{
  // 실제 pointer 이벤트로 이동하는 대조는 위 외부 이동 시험. 여기서는 분리된 옛 노드로 지연 click/길게 누르기 콜백까지 들어오는 경계도 확인한다.
  const app=await b.app({storage:planSheetStorage()});await watchBack(app);await openViewed(app);
  await app.tap('[data-plan-filter=due]');await app.tap('#purchasePlanSearch');await app.type(WORDS.stage);
  await app.evaluate(()=>{globalThis.oldControls=Object.fromEntries(['[data-purchase-select=stage]','#purchaseSheetClose','#addPurchase','[data-plan-filter=due]','#purchasePlanClear'].map(s=>[s,document.querySelector(s)]));});
  await app.tap('#purchaseSheetClose');assert.equal(await isOpen(app),false);await openSheet(app);
  await app.tap('#purchasePlanSearch');await app.type(WORDS.stage);
  const before=await rowsShown(app);
  for(const s of ['[data-purchase-select=stage]','#purchaseSheetClose','#addPurchase','[data-plan-filter=due]','#purchasePlanClear']){
    await app.evaluate(s=>oldControls[s].click(),s);await app.settle();assert.ok(await isOpen(app),s);assert.equal(await openPlan(app),'seen',s);
    assert.deepEqual(await rowsShown(app),before,s);assert.equal(await app.evaluate(()=>document.querySelector('#purchasePlanSearch').value),WORDS.stage,s);
    assert.equal(await app.evaluate(()=>!!document.querySelector('dialog[open]')),false,s);
  }
  await app.evaluate(()=>{const b=oldControls['[data-purchase-select=stage]'];b.ontouchstart({touches:[{clientX:0,clientY:0}]});});
  await new Promise(r=>setTimeout(r,550));await app.settle();assert.equal(await app.evaluate(()=>document.querySelector('#nameDialog').open),false);
  await app.tap('[data-purchase-select=stage]');assert.equal(await openPlan(app),'stage','새 창의 정상 누름');assert.deepEqual(await left(app),closed);assert.deepEqual(app.errors,[]);await app.close();
}));
