const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

// 분할매도 비트코인 회차표(plans.js planRowPrice·planSaleRow): 매도 수량을 체결 칸 위에 BTC 소수로 쌓아 보인다. 가짜 종목·가격·수량만 사용한다.
const read=f=>fs.readFileSync(path.join(__dirname,'../js',f),'utf8');
const today=new Date().toISOString().slice(0,10);
function load(plan){
  const els={},handlers={},checks=plan.checked.map((checked,i)=>({checked,dataset:{stage:String(i)}}));
  const el=id=>els[id]??={id,value:'',dataset:{},style:{},innerHTML:'',textContent:'',events:{},addEventListener(kind,handler){this.events[kind]=handler;},
    getAttribute(){return null;},setCustomValidity(){},querySelectorAll:()=>[],querySelector:()=>el('inner'),classList:{toggle(){}},close(){},showModal(){},focus(){},append(){}};
  const form=el('planForm'),fields={endLabel:Object.assign(el('field:endLabel'),{value:''})};
  form.elements=fields;form.reset=()=>{fields.endLabel.value='';};
  const ctx=vm.createContext({$:el,$$:sel=>sel==="#planMain [data-stage]"?checks:[],addEventListener(){},save(){},render(){},onEdit:(sel,set)=>{handlers[sel]=set;},alert(){},
    document:{addEventListener(){},querySelectorAll:()=>[],createRange:()=>({selectNodeContents(){},getBoundingClientRect:()=>({width:0})}),createElement:()=>({value:'',dataset:{},setAttribute(){},append(){},focus(){}})},
    state:{plans:[plan],futures:{positions:[]},selectedPlan:plan.id},PENCIL:'',memoCount:()=>'',id:()=>'p1',
    won:new Intl.NumberFormat('ko-KR',{maximumFractionDigits:0}),decimal:new Intl.NumberFormat('ko-KR',{maximumFractionDigits:1}),usd:new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}),
    priceText:(v,c)=>c==='USD'?`$${v}`:`${v}원`,fxText:v=>`≈₩${v}`,
    esc:v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
    priceData:{updatedAt:new Date().toISOString(),stocks:{'BTC-USD':{kind:'코인',asOf:today,close:61000,ma:{'80일선':55555.55}},AAA:{kind:'해외',asOf:today,close:610,ma:{}}},futures:{}}});
  for(const f of ['money-input.js','ma-ladder.js','prices.js','assets-calc.js','stock-names.js','item-search.js','rebuy.js','trade-alerts.js','plans.js'])vm.runInContext(read(f),ctx);
  const draw=()=>{ctx.renderPlans();return els.planMain.innerHTML;};
  return {ctx,draw,check:(i,checked=true)=>{draw();checks[i].checked=checked;checks[i].onchange();},
    get:(expression)=>vm.runInContext(expression,ctx),row:i=>(draw().match(/<div class="purchase-row[^"]*"><label class="check"[\s\S]*?(?=<div class="purchase-row|<\/div><\/section>)/g)||[])[i]||'',
    fill:(i,v)=>{draw();handlers['#planMain [data-sale-filled]'](v,{dataset:{saleFilled:String(i)}});}};
}
// 합성 보유 0.0108402 BTC를 30회로: 옛 배정은 0.00036134, 새 배정은 0.0003 또는 0.0004.
const btc=(extra={})=>({id:'btc',title:'가상 비트코인',ticker:'BTC-USD',currency:'USD',fx:1000,startLabel:'직접',endLabel:'직접',startPrice:60000,endPrice:50000,stages:30,checked:Array(30).fill(false),holdings:[{name:'가상 비트코인',shares:0.0108402}],note:'',...extra});

test('BTC 매도 입력 단위는 숫자와 HTML 문자열 모두 정확히 0.0001이다',()=>{
  const {get}=load(btc());
  assert.equal(get('btcSaleUnit'),0.0001);
  assert.equal(get('String(btcSaleUnit)'),'0.0001');
  assert.equal(get('btcSaleDisplay(0.00009999)'),0);
  assert.equal(get('btcSaleDisplay(0.0001)'),0.0001);
});

test('비트코인 회차표는 매도·체결을 한 칸(머리 BTC)에 쌓고 수량은 BTC 네 자리까지, 기준가 칸은 센트 없이 보이며 기록은 바꾸지 않는다',()=>{
  const p=btc(),before=JSON.stringify(p),{draw,row}=load(p),html=draw();
  assert.match(html,/sale-table hide-completed no-alert btc" id="saleTable"/);
  assert.match(html,/<div class="purchase-table-head"><span>회차<\/span><span>기준가<\/span><span>매도 \/ 체결 <small>BTC<\/small><\/span><span>상태<\/span><\/div>/);
  assert.match(row(0),/class="purchase-qty">0\.0004<\/div><div class="purchase-fill"><input type="number" min="0" max="0\.0004" step="0\.0001" inputmode="decimal" data-sale-filled="0" value="0"/);
  assert.match(row(0),/aria-label="1회 매도 누적 체결 수량 \(BTC\)"/);
  assert.match(row(1),/<span class="price">\$59,655<\/span><span class="krw">≈₩59655172\.41/,'기준가 칸은 센트를 빼고 반올림($59,655.17), 원화 환산은 원래 가격');
  assert.match(html,/<div class="sale-line-mark" role="note" aria-label="80일선 \$55,556 위치"><span><b>80일선<\/b>\$55,556<\/span><\/div>/,'이평선 줄도 센트 없이');
  assert.equal(JSON.stringify(p),before,'화면 표시만 바꾼다');
  const css=fs.readFileSync(path.join(__dirname,'../css/purchases.css'),'utf8');
  assert.match(css,/\.purchase-table\.btc \.purchase-fill input\{width:86px;min-height:26px;padding:2px 5px;font-size:12px\}/,'BTC 입력칸 크기 유지');
});

test('옛 ETF 체결과 새 BTC 회차가 함께 있으면 표 머리에 두 단위를 모두 표시한다',()=>{
  const p=btc({holdings:[],valueKrw:10,valueBase:60000,fills:{0:{plannedValue:1/3,value:1/9,price:60000,execution:{ticker:'111111',sourceQty:1/18000,sourcePrice:60000,plannedQty:3,qty:1,price:1000,currency:'KRW'}}}}),t=load(p);
  assert.match(t.draw(),/매도 \/ 체결 <small>BTC·주<\/small>/);
  assert.match(t.draw(),/1주 매도, 2주 남음/);
});
test('BTC 분할매도는 비중을 적용한 뒤 내림하고, 정확히 배분하고, 보유 끝자리는 남긴다',()=>{
  for(const [held,pct,total] of [[0.0108402,100,0.0108],[0.0108402,50,0.0054],[0.01086,100,0.0108],[0.00019,60,0.0001],[0.002,100,0.002]]){
    const p=btc({holdings:[{name:'가상 비트코인',shares:held}],salePct:pct}),t=load(p);
    const rows=Array.from(t.get('state.plans[0].checked.map((_,i)=>planStageProgress(state.plans[0],i).target)'));
    assert.ok(rows.every(n=>n===Number(n.toFixed(4))));
    assert.equal(rows.reduce((n,q)=>n+Math.round(q*1e4),0),total*1e4);
    assert.ok(Math.max(...rows)-Math.min(...rows)<=0.000100000000001);
    rows.forEach((q,i)=>{if(q)t.check(i);});
    assert.equal(t.get('sharesLeft(state.plans[0])'),Number((held-total).toFixed(8)));
    if(held===0.0108402&&pct===100){
      assert.match(t.draw(),/계획 매도 완료/);assert.doesNotMatch(t.draw(),/전량 매도 완료/);
      assert.match(t.draw(),/남은 0\.0001 미만 BTC/);
    }
  }
});
test('20개 최소 단위를 30회로 나눈 0 BTC 회차는 주식처럼 체크할 수 있고 그때부터 알림이 끝난다',()=>{
  const p=btc({holdings:[{name:'가상 비트코인',shares:0.002}],notify:{start:true,sales:true}}),t=load(p);
  const zero=t.get('state.plans[0].checked.findIndex((_,i)=>planStageProgress(state.plans[0],i).target===0)');
  assert.ok(zero>=0);
  assert.match(t.row(zero),/class="purchase-qty">0<\/div>/);
  assert.match(t.row(zero),/class="status">대기<\/div>/);
  const rule=()=>t.get(`buildTradeAlertRules(state,null).some(rule=>rule.id==='trade:plan:btc:${zero}')`);
  assert.equal(rule(),true);
  t.fill(zero,'0.0001');assert.equal(p.checked[zero],false);
  t.check(zero);assert.equal(p.checked[zero],true);assert.equal(p.fills[zero].qty,0);assert.equal(rule(),false);
  assert.equal(t.get('sharesLeft(state.plans[0])'),0.002);
  t.check(zero,false);assert.equal(p.checked[zero],false);assert.equal(rule(),true);
});
test('새 누적 체결은 네 자리 단위만 입력하고 부분 체결 잔량을 표시한다',()=>{
  const p=btc(),{row,fill}=load(p);
  fill(0,'0.00012');assert.equal(p.fills,undefined);
  fill(0,'0.0001');assert.equal(p.fills[0].qty,0.0001);assert.equal(p.checked[0],false);
  assert.match(row(0),/<small>부분 체결<\/small>[\s\S]*class="purchase-qty"><small class="qty-left">남은<\/small>0\.0003<\/div>[\s\S]*value="0\.0001"/);
  for(const v of ['0.0005','0.00036134','-1'])fill(0,v);assert.equal(p.fills[0].qty,0.0001);
  fill(0,'0.0004');assert.equal(p.fills[0].qty,0.0004);assert.equal(p.checked[0],true);
  fill(0,'0');assert.equal(p.fills,undefined);assert.equal(p.checked[0],false);
});
test('옛 직접 BTC 숫자 문자열은 완료 체크와 해제에서도 기존 예정량을 쓴다',()=>{
  for(const [plannedQty,qty] of [['0.00036134','0.00032134'],['0.00036134',0.00032134],[0.00036134,'0.00032134']])for(const valued of [false,true]){
    const p=btc({...(valued?{holdings:[],valueKrw:10,valueBase:60000}:{}),fills:{0:{plannedQty,qty,price:60000,...(valued?{plannedValue:'2.16804',value:'1.92804'}:{})}},notify:{start:true}}),t=load(p);
    const before=JSON.stringify(p);
    assert.match(t.row(0),/남은<\/small>0\.0001 미만/);
    assert.equal(JSON.stringify(p),before);
    t.check(0);assert.equal(p.fills[0].qty,0.00036134);assert.equal(p.checked[0],true);
    t.check(0,false);assert.equal(p.fills,undefined);assert.equal(p.checked[0],false);
  }
});

test('옛 8자리 부분 체결은 그대로 보존하고 미만 잔량도 체크로 끝까지 체결한다',()=>{
  const p=btc({fills:{0:{plannedQty:0.00036134,qty:0.00032134,price:59700}}}),before=JSON.stringify(p),t=load(p);
  assert.match(t.row(0),/남은<\/small>0\.0001 미만<\/div>[\s\S]*value="0\.0003"/);
  assert.match(t.draw(),/0\.0003 BTC 매도, 0\.0001 미만 BTC 남음/);
  assert.equal(JSON.stringify(p),before);
  t.fill(0,'0.0003');assert.equal(JSON.stringify(p),before,'화면에 절삭 표시된 값을 다시 제출해도 원본 유지');
  t.fill(0,'0.00032134');assert.equal(p.fills[0].qty,0.00032134);
  t.check(0);assert.equal(p.fills[0].qty,0.00036134);assert.equal(p.fills[0].plannedQty,0.00036134);assert.equal(p.fills[0].price,59700);
  assert.match(t.row(0),/class="purchase-qty">0\.0003<\/div>/);
  t.check(0,false);assert.equal(p.fills,undefined);
});
test('평가액만 있는 BTC 계획의 새 0 수량 완료는 옛 8자리 체결로 재해석되지 않는다',()=>{
  const p=btc({holdings:[],valueKrw:0.1,valueBase:60000,stages:2,checked:[false,false]}),t=load(p);
  assert.equal(t.get('planQuantityProgress(state.plans[0],0).target'),0);
  t.check(0);
  assert.equal(t.get('planQuantityProgress(state.plans[0],0).amount'),0);
  assert.equal(t.get('planQuantityProgress(state.plans[0],0).target'),0);
  assert.equal(p.fills[0].value,0);
  assert.equal(p.checked[0],true);
});
test('평가액 BTC 계획은 정확히 0.0001인 회차를 0으로 깎지 않고 미만은 올리지 않는다',()=>{
  for(const [valueKrw,expected] of [[0.3,[0.0001,0.0001,0.0001]],[0.29999999999999993,[0.0001,0.0001,0]]]){
    const p=btc({holdings:[],valueKrw,valueBase:10000,startPrice:10000,endPrice:9000,stages:3,checked:[false,false,false]}),t=load(p);
    const targets=Array.from(t.get('state.plans[0].checked.map((_,i)=>planQuantityProgress(state.plans[0],i).target)'));
    assert.deepEqual(targets,expected);
  }
});
test('평가액 BTC 10만원의 30회 배정은 0.0016 BTC이며 실제 체결 후 잔량과 알림을 반영한다',()=>{
  const p=btc({holdings:[],valueKrw:10,valueBase:60000,endPct:16.66667,notify:{start:true,sales:true}}),t=load(p);
  const targets=()=>Array.from(t.get('state.plans[0].checked.map((_,i)=>planQuantityProgress(state.plans[0],i).target)'));
  const alerts=()=>t.get('buildTradeAlertRules(state,null).length');
  const before=targets();
  assert.equal(before.filter(q=>q===0.0001).length,16);
  assert.equal(before.filter(q=>q===0).length,14);
  assert.equal(alerts(),30);
  const zero=before.indexOf(0);
  t.check(zero);
  assert.equal(p.fills[zero].qty,0);
  assert.deepEqual(targets(),before);
  assert.equal(alerts(),29);
  before.forEach((_q,i)=>{if(i!==zero)t.check(i);});
  assert.equal(Object.values(p.fills).reduce((n,r)=>n+Math.round(r.qty*1e8),0),160000);
  assert.ok(Object.values(p.fills).some(r=>r.value>0));
  assert.ok(Object.values(p.fills).every(r=>r.plannedValue===r.value));
  assert.match(t.draw(),/계획 매도 완료/);
  assert.doesNotMatch(t.draw(),/전량 매도 완료/);
  assert.match(t.draw(),/예상 잔량 0\.0001 미만 BTC/);
  assert.match(t.draw(),/class="full-sell-state">계획 매도 완료<\/span>/);
  assert.doesNotMatch(t.draw(),/전액매도 완료/);
  assert.equal(alerts(),0);
  t.check(0,false);assert.equal(p.fills[0],undefined);assert.equal(alerts(),1);
  assert.equal(targets()[0],0.0001);
});
test('평가액 BTC 절반 매도는 환산 보유의 절반을 내림해 8회만 수량을 배정한다',()=>{
  const p=btc({holdings:[],valueKrw:10,valueBase:60000,salePct:50}),t=load(p);
  const targets=Array.from(t.get('state.plans[0].checked.map((_,i)=>planQuantityProgress(state.plans[0],i).target)'));
  assert.equal(targets.filter(q=>q===0.0001).length,8);
  assert.equal(targets.filter(q=>q===0).length,22);
});
test('평가액 BTC의 옛 8자리 부분 체결을 고정하고 잔량만 네 자리로 배분한다',()=>{
  const p=btc({holdings:[],valueKrw:10,valueBase:60000,fills:{0:{plannedQty:0.00005555,qty:0.00003123,plannedValue:0.3333,value:0.18738,price:60000}}}),before=JSON.stringify(p),t=load(p);
  const targets=Array.from(t.get('state.plans[0].checked.map((_,i)=>planQuantityProgress(state.plans[0],i).target)'));
  assert.equal(targets[0],0.00005555);
  assert.equal(targets.slice(1).filter(q=>q===0.0001).length,16);
  assert.match(t.row(0),/남은<\/small>0\.0001 미만/);
  assert.equal(JSON.stringify(p),before);
  t.check(0);assert.equal(p.fills[0].qty,0.00005555);assert.equal(p.fills[0].price,60000);assert.equal(p.fills[0].plannedValue,0.3333);
  t.check(0,false);assert.equal(p.fills,undefined);
});
test('평가액 BTC 총량이 정확히 단위 경계면 옛 예정량을 먼저 예약해 초과 배정을 막는다',()=>{
  const p=btc({holdings:[],valueKrw:9.6,valueBase:60000,fills:{0:{plannedQty:0.00005555,qty:0.00003123,plannedValue:0.3333,value:0.18738,price:60000}}}),t=load(p);
  const targets=Array.from(t.get('state.plans[0].checked.map((_,i)=>planQuantityProgress(state.plans[0],i).target)'));
  assert.equal(targets[0],0.00005555);
  assert.equal(targets.slice(1).filter(q=>q===0.0001).length,15);
  assert.ok(targets.reduce((a,b)=>a+b,0)<=0.0016);
});
test('배정할 BTC가 없어서 전부 0으로 체크해도 전량 매도 완료라고 표시하지 않는다',()=>{
  const p=btc({holdings:[],valueKrw:0.01,valueBase:60000,stages:2,checked:[false,false]}),t=load(p);
  t.check(0);t.check(1);
  assert.match(t.draw(),/계획 매도 완료/);
  assert.doesNotMatch(t.draw(),/전량 매도 완료/);
});
test('이전 BTC 보유가 여러 줄이면 각 줄이 아니라 계획 보유 합계에 비중을 적용한다',()=>{
  const p=btc({holdings:[{name:'가상 A',shares:0.00019},{name:'가상 B',shares:0.00019}],salePct:60}),t=load(p);
  const rows=Array.from(t.get('state.plans[0].checked.map((_,i)=>planStageProgress(state.plans[0],i).target)'));
  assert.equal(rows.reduce((n,q)=>n+Math.round(q*1e4),0),2);
});
test('옛 체크만 있는 완료 회차의 수량을 보존하고 새 회차까지 합쳐 보유량을 넘지 않는다',()=>{
  const p=btc();p.checked[0]=true;const t=load(p),before=JSON.stringify(p);
  assert.equal(t.get('planStageProgress(state.plans[0],0).qty'),0.00036134);
  assert.equal(JSON.stringify(p),before);
  const rows=Array.from(t.get('state.plans[0].checked.map((_,i)=>planStageProgress(state.plans[0],i).target)'));
  assert.equal(rows.slice(1).reduce((n,q)=>n+Math.round(q*1e4),0),104);
  assert.ok(rows.reduce((n,q)=>n+q,0)<=0.0108402);
});
test('주식 회차표와 진행 카드 등 다른 표시는 그대로',()=>{
  const p=btc({id:'stock',ticker:'AAA',startPrice:600,endPrice:500,holdings:[{name:'가상 ETF',shares:60}]}),{draw,row,fill}=load(p);
  assert.doesNotMatch(draw(),/ btc"|qty-left|매도 \/ 체결/);
  assert.match(draw(),/<span>매도<\/span><span>체결<\/span>/);
  assert.match(row(1),/<span class="price[^"]*">\$596\.551724137931<\/span>/,'주식 기준가는 원래 표시(priceText) 그대로');
  assert.match(row(0),/class="purchase-qty">2주<\/div>[\s\S]*max="2" step="1" inputmode="numeric" data-sale-filled="0" value="0"/);
  fill(0,'1');assert.equal(p.fills[0].qty,1);
  const t=load(btc());t.fill(0,'0.0001');
  assert.match(t.draw(),/0\.0001 BTC 매도, 0\.0003 BTC 남음/,'진행 카드는 단위까지 그대로');
});

test('비트코인 진행 카드의 현재가·끝 기준가·다음 회차는 회차표처럼 센트 없이, 첫 매도 기준가 입력칸과 주식 카드는 그대로',()=>{
  const p=btc({endPrice:50000.55}),before=JSON.stringify(p),html=load(p).draw(),card=html.slice(html.indexOf('<section class="card buy-track sale-track"'),html.indexOf('</section>',html.indexOf('<section class="card buy-track sale-track"')));
  assert.match(card,/<em class="buy-track-now [a-z]+"><span>현재 <b>\$61,000<\/b><\/span><\/em>/);
  assert.match(card,/<div class="buy-track-end"><b>\$50,001<\/b>/,'왼쪽 끝 마지막 매도 기준가($50,000.55)');
  assert.match(card,/<span class="next">다음 1회 <b>\$60,000<\/b>/);
  assert.match(card,/<input id="startPrice"[^>]*value="60,000\.00"/,'입력칸은 소수 정밀도를 유지하고 쉼표 표시');
  assert.equal(JSON.stringify(p),before,'화면 표시만 바꾼다');
  const stock=load(btc({id:'stock',ticker:'AAA',startPrice:600,endPrice:500.55,holdings:[{name:'가상 ETF',shares:60}]})).draw();
  assert.match(stock,/<div class="buy-track-end"><b>\$500\.55<\/b>/,'주식은 원래 표시(priceText)');
});
