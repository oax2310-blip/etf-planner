// 모바일 계획 목록 창(js/purchases.js purchasePlanSheet)을 실제 index.html·앱 스크립트로 띄워 Chromium의 터치·키로 누른다. 줄 내용·순서 계산은 purchases.test.cjs가 본다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {withBrowser}=require('./helpers/browser-paint.cjs');
const {planSheetStorage}=require('./helpers/plan-sheet-app.cjs');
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
