const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const source=fs.readFileSync(path.join(__dirname,'../js/price-chart.js'),'utf8');
const chart=vm.runInNewContext(`${source}\n;purchaseChartData`);
const ticker='FAKE',repo='demo/quotes',plain=value=>JSON.parse(JSON.stringify(value));
const makeBars=(n,step=1,days=1)=>Array.from({length:n},(_,i)=>{
  const date=new Date(Date.UTC(2000,0,1+i*days)).toISOString().slice(0,10),close=100+step*i;
  return [date,close-2,close+4,close-3,close,''];
});
const csv=rows=>rows.map(row=>row.join(','));
const read=(doc,code=ticker)=>plain(chart.forTicker(chart.extract(doc,repo,'tag',[code]),repo,code));
const pending='아직 받지 않음';

test('일·주·월봉은 columns 순서로 읽고 purchaseCharts 주·월봉이 stocks보다 우선한다',()=>{
  const variant=(base)=>[['2026-01-02','',base+1,base+3,base,base+2],['2026-01-09',0,base+9,base+12,base+8,base+10]];
  const doc={columns:['date','volume','open','high','low','close'],
    stocks:{[ticker]:{daily:variant(50),weekly:variant(60),monthly:variant(70)}},
    purchaseCharts:{[ticker]:{daily:csv(variant(100)),weekly:csv(variant(200)),monthly:csv(variant(300))}}};
  const expected=n=>variant(n).map(([date,,open,high,low,close])=>[date,open,high,low,close]);
  assert.deepEqual(read(doc),{daily:expected(100),weekly:expected(200),monthly:expected(300)});
  delete doc.purchaseCharts[ticker].weekly;delete doc.purchaseCharts[ticker].monthly;
  assert.deepEqual(read(doc),{daily:expected(100),weekly:expected(60),monthly:expected(70)});
  delete doc.purchaseCharts[ticker].daily;
  assert.equal(read(doc).daily,pending,'국내·미국 일봉은 stocks로 바꾸지 않는다');
  doc.purchaseCharts[ticker].weekly=['잘못된 데이터'];
  assert.equal(read(doc).weekly,pending,'우선 출처에 잘못된 봉이 있으면 이 단위 전체를 비운다');
  assert.deepEqual(read(doc).monthly,expected(70));
});

test('BTC-USD은 stocks의 일·주·월봉 배열을 쓰고 다른 티커는 계획 대상만 보관한다',()=>{
  const rows=makeBars(2),expected=rows.map(b=>b.slice(0,5));
  const doc={stocks:{'BTC-USD':{daily:rows,weekly:rows,monthly:rows},OTHER:{daily:rows}},
    purchaseCharts:{[ticker]:{daily:csv(rows)},OTHER:{daily:csv(rows)}}};
  const allocation={groups:[{items:[{ticker:' fake ',tradeTicker:'OTHER',buyPlan:{}},{ticker:'비트코인',buyPlan:{}},
    {ticker:'FAKE',buyPlan:{}},{ticker:'OTHER'},{ticker:'BAD',buyPlan:[]},{ticker:'</tag>',buyPlan:{}}]}]};
  const cache=plain(chart.extract(doc,repo,'tag',chart.plannedTickers(allocation)));
  assert.deepEqual(Object.keys(cache.entries),['BTC-USD',ticker]);
  assert.deepEqual(cache.entries['BTC-USD'],{daily:expected,weekly:expected,monthly:expected});
  assert.equal(chart.forTicker(cache,repo,'비트코인').daily.length,2);
  assert.equal(chart.forTicker(cache,'other/quotes',ticker),null);
});

test('봉 검증은 한 행이라도 틀리면 그 단위만 봉 없음으로 처리한다',()=>{
  const good=makeBars(2), modify=change=>[good[0],[...good[1].slice(0,1),...change]];
  const cases=[
    ['칸 부족',[good[0],good[1].slice(0,5)]],['칸 초과',[good[0],[...good[1],0]]],
    ['날짜 형식',[good[0],['2000-01-2',...good[1].slice(1)]]],['잘못된 날짜',[good[0],['2000-02-30',...good[1].slice(1)]]],
    ['음수',modify([-1,105,97,101,0])],['0',modify([99,105,0,101,0])],['NaN',modify([99,105,97,NaN,0])],
    ['유한 범위',modify([99,Infinity,97,101,0])],['잘못된 종가',modify([99,105,97,'1e999',0])],
    ['high<low',modify([98,100,104,101,0])],['high<open',modify([106,105,97,101,0])],['low>close',modify([104,105,102,101,0])],
    ['OHLC 빈 칸',modify(['',105,97,101,0])],['실행 문자열',modify(['globalThis.chartValue=1',105,97,101,0])],
    ['중복',[good[0],good[0]]],['역순',good.slice().reverse()],['개수 초과',makeBars(501)],
  ];
  for(const [name,rows] of cases){
    const textRows=rows.map(row=>row.map(value=>Number.isNaN(value)?'NaN':value).join(','));
    const history=read({stocks:{[ticker]:{weekly:good,monthly:rows}},purchaseCharts:{[ticker]:{daily:textRows}}});
    assert.equal(history.daily,pending,`${name} → 일봉 없음`);
    assert.equal(history.monthly,pending,`${name} → 월봉 없음`);
    assert.equal(history.weekly.length,2,`${name} → 정상 주봉 유지`);
  }
  const leap=[['2000-02-28',100,104,97,102,null],['2000-02-29',102,105,100,103,'']];
  assert.equal(read({stocks:{[ticker]:{weekly:leap}},purchaseCharts:{[ticker]:{daily:csv(leap)}}}).daily.length,2);
  assert.equal(read({stocks:{[ticker]:{}},purchaseCharts:{[ticker]:{daily:csv(makeBars(500))}}}).daily.length,500);
});

test('기기 캐시 다시 읽기에서 훼손 단위만 버리고 다음 시세 확인의 ETag를 비운다',()=>{
  const rows=makeBars(2).map(row=>row.slice(0,5));
  const raw={repo,etag:'tag',entries:{[ticker]:{daily:rows,weekly:[rows[1],rows[0]],monthly:pending}}};
  const cache=chart.load({getItem:()=>JSON.stringify(raw)});
  assert.deepEqual(plain(cache.entries[ticker]),{daily:rows,weekly:pending,monthly:pending});
  assert.equal(chart.covers(cache,repo,'tag',[ticker]),false);
  assert.equal(chart.load({getItem:()=>'{'}),null);
});

test('일·주·월 MA25·60·120은 각 단위 종가를 평균하고 기간이 모자란 앞부분을 비운다',()=>{
  const day=makeBars(126),week=makeBars(126,2,7),month=makeBars(126,4,31);
  const history=read({purchaseCharts:{[ticker]:{daily:csv(day),weekly:csv(week),monthly:csv(month)}}});
  for(const [unit,step] of [['daily',1],['weekly',2],['monthly',4]]){
    const series=chart.movingAverages(history[unit]);
    [25,60,120].forEach((period,i)=>{
      assert.ok(series[i].slice(0,period-1).every(v=>v===null),`${unit} MA${period} 앞부분 공백`);
      assert.equal(series[i][period-1],100+step*(period-1)/2);
      assert.equal(series[i][125],100+step*(125-(period-1)/2));
    });
  }
});

test('확대·축소·끌기는 받은 봉 경계와 최소·최대 봉 수에서 멈춘다',()=>{
  const range=chart.fitRange(300,300-85,85);
  assert.deepEqual(plain(range),{start:215,count:85});
  assert.deepEqual(plain(chart.fitRange(300,-500,85)),{start:0,count:85});
  assert.deepEqual(plain(chart.fitRange(300,1000,85)),{start:215,count:85});
  assert.deepEqual(plain(chart.zoomRange(300,range,100,.5,.5)),{start:252,count:12});
  assert.deepEqual(plain(chart.zoomRange(300,range,.01,.5,.5)),{start:0,count:300});
  assert.deepEqual(plain(chart.zoomRange(2,{start:0,count:2},10,.5,.5)),{start:0,count:2});
  assert.deepEqual(plain(chart.zoomRange(300,{start:40,count:80},2,.25,.75)),{start:30,count:40},'두 손가락 중심의 봉을 유지한다');
});
