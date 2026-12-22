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
    purchaseCharts:{[ticker]:{daily:csv(rows)},OTHER:{daily:csv(rows)},
      'BTC-USD':Object.fromEntries(['daily','weekly','monthly'].map(unit=>[unit,csv(makeBars(3))]))}};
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
    ['중복',[good[0],good[0]]],['역순',good.slice().reverse()],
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

const btc='BTC-USD';
const longWeeklyDoc=weekly=>({
  columns:['date','open','high','low','close','volume'],
  stocks:{[btc]:{daily:makeBars(200),weekly,monthly:makeBars(137,1,31)}},
  purchaseCharts:{[ticker]:{weekly:csv(weekly)}}
});

test('stocks와 purchaseCharts의 긴 주봉은 최신 500개만 저장하고 MA120을 계산한다',()=>{
  for(const count of [500,501,594,5000]){
    const rows=makeBars(count,1,7),first=rows.at(-500),last=rows.at(-1);
    const extracted=chart.extract(longWeeklyDoc(rows),repo,'tag',[btc,ticker]);
    for(const code of [btc,ticker]){
      const {weekly}=extracted.entries[code];
      assert.ok(Array.isArray(weekly),`${code} ${count}봉`);
      assert.equal(weekly.length,500);
      assert.equal(weekly[0][0],first[0],`${code} ${count}봉 시작일`);
      assert.equal(weekly.at(-1)[0],last[0],`${code} ${count}봉 마지막 날짜`);
      const ma120=chart.movingAverages(weekly)[2];
      assert.equal(ma120[118],null);
      assert.equal(ma120[119],first[4]+59.5);
      assert.equal(ma120.at(-1),last[4]-59.5);
    }
    assert.equal(extracted.entries[btc].daily.length,200);
    assert.equal(extracted.entries[btc].monthly.length,137);
    assert.deepEqual(chart.parse(JSON.stringify(extracted)),extracted);
  }
});

test('stocks와 purchaseCharts의 입력 상한을 초과한 주봉만 봉 없음으로 처리한다',()=>{
  const doc=longWeeklyDoc(makeBars(5001,1,7));
  const {entries}=chart.extract(doc,repo,'tag',[btc,ticker]);
  assert.equal(entries[btc].weekly,pending);
  assert.equal(entries[ticker].weekly,pending);
  assert.equal(entries[btc].daily.length,200);
  assert.equal(entries[btc].monthly.length,137);
});

test('저장 범위보다 앞선 봉의 날짜 순서와 OHLC도 검증한다',()=>{
  const outOfOrder=makeBars(594,1,7);
  [outOfOrder[0],outOfOrder[1]]=[outOfOrder[1],outOfOrder[0]];
  const invalidOhlc=makeBars(594,1,7);
  invalidOhlc[93][3]=invalidOhlc[93][2]+1;
  for(const rows of [outOfOrder,invalidOhlc]){
    const {entries}=chart.extract(longWeeklyDoc(rows),repo,'tag',[btc,ticker]);
    for(const code of [btc,ticker])assert.equal(entries[code].weekly,pending);
  }
});

test('기기 캐시 다시 읽기에서 훼손 단위만 버리고 다음 시세 확인의 ETag를 비운다',()=>{
  const rows=makeBars(2).map(row=>row.slice(0,5));
  const oversized=makeBars(501).map(row=>row.slice(0,5));
  const raw={repo,etag:'tag',entries:{[ticker]:{daily:rows,weekly:[rows[1],rows[0]],monthly:oversized}}};
  const cache=chart.parse(JSON.stringify(raw));
  assert.deepEqual(plain(cache.entries[ticker]),{daily:rows,weekly:pending,monthly:pending});
  assert.equal(chart.covers(cache,repo,'tag',[ticker]),false);
  assert.equal(chart.parse('{'),null);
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

test('차트를 끌다 다른 탭에서 떼어 떼는 신호가 오지 않아도 버튼 없이 움직이면 끌기를 끝낸다',()=>{
  const view=fs.readFileSync(path.join(__dirname,'../js/price-chart-view.js'),'utf8');
  const from=view.indexOf('  function bindPlot('),bind=view.slice(from,view.indexOf('\n  }\n',from)+5);
  const captured=new Set(),counts={start:0,finish:0};let range={start:215,count:85};
  const plot={addEventListener(){},getBoundingClientRect:()=>({left:0,width:300}),
    setPointerCapture:id=>captured.add(id),hasPointerCapture:id=>captured.has(id),releasePointerCapture:id=>captured.delete(id)};
  vm.runInNewContext(`(({fitRange,zoomRange})=>{${bind};return bindPlot;})`)(chart)(plot,()=>range,run=>{range=plain(run(300));},()=>{counts.start++;return()=>counts.finish++;});
  const at=(clientX,buttons)=>({pointerType:'mouse',pointerId:1,button:0,buttons,clientX,clientY:10,preventDefault(){}});
  plot.onpointerdown(at(100,1));plot.onpointermove(at(160,1));
  assert.deepEqual([range.start,counts],[198,{start:1,finish:0}],'누르고 있으면 끌린다');
  plot.onpointermove(at(120,0));
  assert.deepEqual([range.start,counts,captured.size],[198,{start:1,finish:1},0],'미룬 다시 그리기를 풀고 캡처도 놓는다');
  plot.onpointermove(at(20,0));plot.onpointermove(at(20,1));
  assert.deepEqual([range.start,counts.start],[198,1],'새로 누르기 전에는 따라 움직이지 않는다');
});
