const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const source=['linked-records.js','split-adjust.js','alloc-link.js','ma-ladder.js','prices.js','assets-calc.js',
  'item-search.js','rebuy.js','data-validation.js'].map(file=>fs.readFileSync(path.join(__dirname,'../js',file),'utf8')).join('\n;\n');
const key='rebuy:example-rebuy:25선:0', ticker='111111';

function fixture({initialRebuy=true}={}){
  const elements=new Map(), editors=new Map(), writes=[], errors=[];
  const el=id=>{
    if(!elements.has(id))elements.set(id,{value:'',textContent:'',innerHTML:'',classList:{toggle(){}},focus(){},
      append(){},setAttribute(){},querySelectorAll:()=>[],dataset:{}});
    return elements.get(id);
  };
  el('rebuyForm').elements={name:{value:''},ticker:{value:''},holding:{value:''}};
  const item={id:'asset-example',name:'가상 ETF',ticker,shares:0};
  const allocation={groups:[{id:'example',name:'가상 계좌',items:[item]}]};
  const card={id:'example-rebuy',name:'가상 ETF',ticker,lowPrice:11000,currentPrice:9000,shares:40,
    steps:4,sellPct:25,cuts:[{shares:10,price:10000}],stages:[{name:'25선',price:9000}]};
  const state={rebuy:{items:[card]}};
  const assetStore={doc:{allocation},prices:{stocks:{[ticker]:{kind:'국내',close:9000}}},subscribe(){},
    saveSection:section=>writes.push(section)};
  const ctx=vm.createContext({...require('./helpers/money-input.cjs'),state,assetStore,$:el,$$:()=>[],
    onEdit:(selector,fn)=>editors.set(selector,fn),save:()=>writes.push('planner'),toast:message=>errors.push(message),
    confirm:()=>true,setTimeout:()=>0,clearTimeout(){},id:()=> 'example-generated',PENCIL:'',
    document:{activeElement:null,body:{append(){}},createElement:()=>({setAttribute(){},
      classList:{add(){},remove(){}},set textContent(value){errors.push(value);}})},esc:String,money:String,priceText:String,
    usd:new Intl.NumberFormat('en-US'),won:new Intl.NumberFormat('ko-KR'),decimal:new Intl.NumberFormat('ko-KR'),
    shown:String,memoCount:()=>'',stockEntry:()=>null,priceData:null,priceStamp:()=>'',priceWarning:()=>''});
  vm.runInContext(source,ctx);
  ctx.renderRebuy();
  const input=(selector,dataset,value)=>editors.get(selector)(String(value),{value:String(value),
    dataset:{[dataset]:'0:0'},setCustomValidity(){},getAttribute:()=>null});
  const qty=value=>input('[data-tranche-qty]','trancheQty',value);
  const price=value=>input('[data-tranche-exec]','trancheExec',value);
  if(initialRebuy){
    qty(2);
    assert.equal(allocation.trades[key].items[0].avgFresh,true);
    assert.deepEqual([item.shares,item.averagePrice],[2,9000]);
  }
  return {state,assetStore,allocation,item,qty,price,writes,errors,
    api:vm.runInContext('allocLink',ctx),validate:vm.runInContext('externalData.assets',ctx)};
}

test('무효 체결 시각이 있는 백업은 그대로 읽고 단일 최초 매수의 정정·취소는 보류한다',async t=>{
  for(const at of ['legacy-invalid',null,undefined,0,1," "]){
    for(const edit of ['price','cancel']){
      await t.test(`${at}/${edit}`,()=>{
        const h=fixture(), entry=h.allocation.trades[key];
        if(at===undefined)delete entry.at;
        else entry.at=at;
        h.item.averagePrice=11000;
        const before=JSON.stringify([h.state,h.assetStore.doc]), count=h.writes.length;
        assert.equal(h.validate(h.assetStore.doc),h.assetStore.doc,'외부 백업은 검사 과정에서 변경하지 않는다');
        assert.equal(JSON.stringify([h.state,h.assetStore.doc]),before);
        if(edit==='price')h.price(8000);else h.qty(0);
        assert.equal(h.item.shares,2);
        assert.equal(h.item.averagePrice,11000);
        assert.equal(JSON.stringify([h.state,h.assetStore.doc]),before,'두 원본을 모두 보존');
        assert.equal(h.writes.length,count);
        assert.match(h.errors.at(-1)||'',/평균매수가/);
      });
    }
  }
});

test('다른 계좌 원장 행이 없는 단일 표식은 시각을 몰라도 수량·원가 일치 시 재매수 체결가 정정 및 0주 취소를 허용한다',()=>{
  for(const at of ['2026-12-04T09:00:00Z','legacy-invalid']){
    const h=fixture();
    h.allocation.trades[key].at=at;
    h.price(8000);
    assert.deepEqual([h.item.shares,h.item.averagePrice,h.allocation.trades[key].items[0].execPrice],[2,8000,8000]);
    h.qty(0);
    assert.equal(h.item.shares,0);
    assert.equal(h.allocation.trades?.[key],undefined);
  }
});


test('같은 계좌의 다른 원장 증감이나 분할을 기록했다면 시각 없는 표식의 수량과 원가가 같아도 변경을 보류한다',async t=>{
  for(const mode of ['other-fill','sale','split'])for(const edit of ['price','cancel']){
    await t.test(`${mode}/${edit}`,()=>{
      const h=fixture();
      h.allocation.trades[key].at='legacy-invalid';
      if(mode==='other-fill')h.allocation.trades['buy:asset-example:other']={
        at:'2026-12-04T09:00:00Z',items:[{id:h.item.id,shares:1,execPrice:9000}]};
      else if(mode==='sale')h.allocation.trades['cut:example-other:0']={
        at:'2026-12-04T09:00:00Z',items:[{id:h.item.id,shares:-1}]};
      else h.state.splitLog=[{id:'example-split',ticker,from:1,to:2,planner:false,assets:true,appliedAt:'2026-12-04T09:00:00Z'}];
      const before=JSON.stringify([h.state,h.assetStore.doc]), count=h.writes.length;
      if(edit==='price')h.price(8000);else h.qty(0);
      assert.equal(JSON.stringify([h.state,h.assetStore.doc]),before);
      assert.equal(h.writes.length,count);
    });
  }
});

test('같은 평단만으로는 시각 없는 최초 매수와 현재 보유가 같은 구간임을 입증할 수 없다',()=>{
  const h=fixture();
  h.allocation.trades[key].at='legacy-invalid';
  h.item.shares=3;
  const before=JSON.stringify([h.state,h.assetStore.doc]), count=h.writes.length;
  h.price(8000);
  assert.equal(JSON.stringify([h.state,h.assetStore.doc]),before);
  assert.equal(h.writes.length,count);
});

test('숫자 체결 시각은 자바스크립트의 임의 연도로 해석해 같은 계좌 원장의 다른 행을 건너뛰지 않는다',async t=>{
  for(const numericAt of ['edited','other'])for(const edit of ['price','cancel']){
    await t.test(`${numericAt}/${edit}`,()=>{
      const h=fixture();
      h.allocation.trades[key].at=numericAt==='edited'?0:'2026-12-04T09:00:00Z';
      h.allocation.trades['buy:asset-example:other']={
        at:numericAt==='other'?0:'1999-12-31T09:00:00Z',items:[{id:h.item.id,shares:1,execPrice:9000}]};
      const before=JSON.stringify([h.state,h.assetStore.doc]), count=h.writes.length;
      assert.equal(h.validate(h.assetStore.doc),h.assetStore.doc);
      assert.equal(JSON.stringify([h.state,h.assetStore.doc]),before,'숫자 시각 백업은 원형으로 읽는다');
      if(edit==='price')h.price(8000);else h.qty(0);
      assert.equal(JSON.stringify([h.state,h.assetStore.doc]),before,'수량·평단을 입증할 수 없으면 양쪽 원본을 보존');
      assert.equal(h.writes.length,count);
    });
  }
});


test('분할매수 buy:a:end도 숫자 시각은 백업에서 그대로 읽고 현재 평단이 다르면 가격 정정과 취소를 차단한다',async t=>{
  for(const edit of ['price','cancel'])await t.test(edit,()=>{
    const h=fixture({initialRebuy:false}), buy='buy:a:end';
    h.item.id='a';
    const trade={sign:1,qty:2,price:9000,currency:'KRW',ticker};
    h.api.check({key:buy,ticker,trade,picks:[{id:'a',unit:'shares',n:2}],commit:()=>buy});
    assert.deepEqual([h.item.shares,h.item.averagePrice,h.allocation.trades[buy].items[0].avgFresh],[2,9000,true]);
    h.allocation.trades[buy].at=0;
    h.item.averagePrice=11000;
    const before=JSON.stringify(h.assetStore.doc),count=h.writes.length;
    assert.equal(h.validate(h.assetStore.doc),h.assetStore.doc);
    assert.equal(JSON.stringify(h.assetStore.doc),before);
    let commits=0;
    const commit=()=>{commits++;return buy;};
    if(edit==='price')h.api.reprice(buy,{...trade,price:8000},commit);
    else h.api.uncheck(buy,trade,true,commit);
    assert.equal(commits,0);
    assert.equal(JSON.stringify(h.assetStore.doc),before);
    assert.equal(h.writes.length,count);
  });
});
