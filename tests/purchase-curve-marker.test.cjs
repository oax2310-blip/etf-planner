const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const source=fs.readFileSync(path.join(__dirname,'../js/purchases.js'),'utf8');
const rowPt=v=>`${v}원`;
const render=vm.runInNewContext(source.slice(source.indexOf('function purchaseCurveAverageText('),
  source.indexOf('function purchaseRowsFor('))+'\npurchaseCurveCard',{priceText:rowPt,escA:String,movingLineText:String,bpShort:String});
const coords=s=>[...s.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(m=>m.slice(1).map(Number));
const curves=d=>[...d.matchAll(/([MC])([^MC]+)/g)].map(m=>coords(m[2]));
const stroke=(html,cls)=>html.match(new RegExp(`<path d="([^"]+)" class="${cls}"`))?.[1];
const marks=(html,cls)=>[...html.matchAll(new RegExp(`<circle cx="([\\d.]+)" cy="([\\d.]+)" [^>]*class="${cls}(?: [^"]+)?"`,'g'))].map(m=>m.slice(1).map(Number));
const knots=d=>curves(d).map(part=>part.at(-1));
const axis=(v,lo,hi)=>83-61*(v-lo)/(hi-lo);

function distance(d,[x,y]){
  let best=Infinity;
  const [start,...parts]=curves(d);
  let [p]=start;
  for(const [a,b,c] of parts){
    for(let i=0;i<=600;i++){
      const t=i/600,u=1-t,point=p.map((v,k)=>u**3*v+3*u*u*t*a[k]+3*u*t*t*b[k]+t**3*c[k]);
      best=Math.min(best,Math.hypot(point[0]-x,point[1]-y));
    }
    p=c;
  }
  return best;
}
function fixture({now=11500,complete=false,noAvg=false,missing=false}={}){
  const rows=[10000,16000,11000].map((price,i)=>({price,label:`${i+1}차`,done:complete||i===0}));
  return {id:'fixture',rows,lines:null,focus:complete?null:rows[1],complete,rowPt,cur:'KRW',now:missing?null:now,
    avg:noAvg?{at:[],end:null,now:null}:{at:complete?[null,null,null]:[null,14500,12500],end:complete?13000:12500,now:13000},
    past:complete?[{v:12000},{v:12800},{v:13000}]:[{v:12000}],pastAt:complete?[0,1,2]:[0],
    isWarn:()=>false,groupDone:list=>list.every(r=>r.done),plotW:325,fallback:''};
}
function assertMarker(html,price,lo,hi){
  const [point]=marks(html,'bp-core');
  assert.ok(distance(stroke(html,'bp-line'),point)<=1,'표식 중심은 실제 SVG 주 곡선 위');
  assert.ok(Math.abs(point[1]-axis(price,lo,hi))<=.1,'말풍선 가격과 표식의 세로 가격축 일치');
  assert.match(html,new RegExp(`<div class="bp-tip [^"]+"[^>]*><b>${rowPt(price)}</b>`));
  return point;
}

test('현재가 교차점에서 기존 기준가 곡선을 유지하고 현재 평단을 같은 x로 옮긴다',()=>{
  const html=render(fixture()),[x]=assertMarker(html,11500,10000,16000),avg=knots(stroke(html,'bp-avg'));
  assert.deepEqual(knots(stroke(html,'bp-line')).map(([u])=>u),[24,162.5,301]);
  assert.deepEqual(avg.map(([u])=>u),[24,x,162.5,301]);
  assert.equal(marks(html,'bp-avg-dot').at(-1)[0],x);
  assert.ok(Math.abs(x-(24+162.5)/2)>1,'교차점은 구간 한가운데가 아니다');
});
for(const now of [6000,20000])test(`기준가 밖(${now})에서는 현재가를 꺾은점으로 추가하되 x와 색 경계를 유지한다`,()=>{
  const html=render(fixture({now})),[x,y]=assertMarker(html,now,Math.min(10000,now),Math.max(16000,now));
  const d=stroke(html,'bp-line'),parts=curves(d),vertices=knots(d);
  assert.deepEqual(vertices.map(([u])=>u),[24,x,162.5,301]);
  assert.deepEqual(vertices[1],[x,y]);
  for(let i=1;i<=2;i++){
    const [a,b,c]=parts[i],p=vertices[i-1];
    assert.ok([a,b].every(([u,v])=>u>=p[0]&&u<=c[0]&&v>=Math.min(p[1],c[1])&&v<=Math.max(p[1],c[1])),'현재가 좌우 제어점은 해당 구간 안');
  }
  assert.equal(marks(html,'bp-avg-dot').at(-1)[0],x);
  assert.match(html,/<linearGradient id="bpStroke"[^>]*x1="24" x2="301"/);
  assert.ok(html.includes(`d="${d} L301.0`),'면 클립도 표시한 곡선을 사용');
});
test('전회차 완료 시 오른쪽 마지막 구간에 현재가와 현재 평단이 이어진다',()=>{
  const html=render(fixture({complete:true})),[x]=assertMarker(html,11500,10000,16000);
  assert.ok(x>301&&x<321);
  assert.deepEqual(knots(stroke(html,'bp-line')).map(([u])=>u),[24,162.5,301,x]);
  assert.equal(knots(stroke(html,'bp-avg')).at(-1)[0],x);
  assert.equal(marks(html,'bp-avg-dot')[0][0],x);
});
test('완료 묶음의 선·칩·말풍선은 같은 최신 완료 회차를 쓰고, 미완료 묶음은 예정 기준가를 유지한다',()=>{
  const lines=['25일선','25일선','80일선','80일선'],rows=[10000,12000,16000,15000].map((price,i)=>({price,done:i<3,
    line:{key:`${lines[i]}:${i}`,line:lines[i]},label:`${i+1}차`}));
  const options={...fixture({now:14500}),rows,lines:true,focus:rows[3],avg:{at:[null,null,null,14500],now:13000,end:14500},
    past:[{v:11000},{v:12500},{v:13000}],pastAt:[0,1,2]};
  const unpicked=render(options),first=render({...options,pick:0}),pending=render({...options,pick:1});
  assert.equal(stroke(first,'bp-line'),stroke(unpicked,'bp-line'),'칩을 선택해도 주 곡선 모양은 유지');
  assert.equal(stroke(pending,'bp-line'),stroke(unpicked,'bp-line'));
  assertMarker(first,12000,12000,15000);
  assert.match(first,/<b>12000원<\/b><span>12500원<\/span>/);
  assertMarker(pending,15000,12000,15000);
  assert.match(pending,/<b>15000원<\/b><span>14500원<\/span>/);
});
test('현재 평단 없음: 현재가 자체는 같은 축에 그리고 평단 점을 만들지 않는다',()=>{
  for(const now of [11500,6000]){
    const html=render(fixture({now,noAvg:true}));
    assertMarker(html,now,Math.min(10000,now),16000);
    assert.deepEqual(marks(html,'bp-avg-dot'),[]);
    if(now===6000)assert.ok(knots(stroke(html,'bp-line')).some(([x,y])=>x>24&&x<162.5&&y===83));
  }
});
test('시세가 없으면 기존 기준가 표식에 남고 가상 현재가를 그리지 않는다',()=>{
  const html=render(fixture({missing:true}));
  assertMarker(html,16000,10000,16000);
  assert.equal(knots(stroke(html,'bp-line')).length,3);
});

test('가운데 x가 다른 기준가 점과 같아도 현재가를 0폭 구간으로 잇지 않는다',()=>{
  const options=fixture({now:20000});
  options.avg.at[1]=null; // 첫 미완료 회차는 평단 전망이 없어 다음 위치가 오른쪽으로 밀린다.
  const html=render(options),[x]=assertMarker(html,20000,10000,20000),xs=knots(stroke(html,'bp-line')).map(([u])=>u);
  assert.deepEqual(xs,[24,162.5,x,301]);
  assert.ok(x>162.5&&x<301);
  assert.deepEqual(knots(stroke(html,'bp-avg')).map(([u])=>u),[24,x,301]);
});

test('같은 가격의 두 기준가 사이에서 위로 굽는 구간의 교차도 찾는다',()=>{
  const options=fixture({now:12100});
  options.rows=[10000,12000,12000,10000].map((price,i)=>({price,label:`${i+1}차`,done:i<2}));
  options.focus=options.rows[2];
  options.avg={at:[null,null,11500,11100],now:11000,end:11100};
  const html=render(options),[x]=assertMarker(html,12100,10000,12100);
  assert.deepEqual(knots(stroke(html,'bp-line')).map(([u])=>u),[24,116.3,208.7,301]);
  assert.ok(x>116.3&&x<208.7);
  assert.equal(marks(html,'bp-avg-dot').at(-1)[0],x);
});

test('예정·완료 점에 아주 가까운 교차도 새 절점 없이 평단의 순서를 유지한다',()=>{
  for(const now of [10001,15999,16000]){
    const options=fixture({now});
    options.rows[2].price=22000;
    const html=render(options),[x]=assertMarker(html,now,10000,22000);
    const main=knots(stroke(html,'bp-line')).map(([u])=>u),avg=knots(stroke(html,'bp-avg')).map(([u])=>u);
    assert.deepEqual(avg,[24,x,162.5,301]);
    if(now===16000)assert.deepEqual(main,[24,x,162.5,301],'예정 절점 자체는 열린 구간 밖이라 현재가를 따로 이음');
    else{
      assert.deepEqual(main,[24,162.5,301]);
      assert.ok(now===10001?x>24&&x<24.1:x<162.5&&x>162.4);
    }
  }
});

test('묶음 안에서 보간된 첫 예정 x 자체의 교차는 현재 지점으로 재사용하지 않는다',()=>{
  const options=fixture({now:13000});
  options.lines=true;
  options.rows=options.rows.map((row,i)=>({...row,price:[10000,14000,16000][i],
    line:{line:i===0?'25일선':'80일선',key:`line:${i}`}}));
  options.focus=options.rows[2];
  const html=render(options),[x]=assertMarker(html,13000,10000,16000);
  assert.deepEqual(knots(stroke(html,'bp-line')).map(([u])=>u),[24,x,301]);
  assert.deepEqual(knots(stroke(html,'bp-avg')).map(([u])=>u),[24,x,162.5,301]);
  assert.ok(x>24&&x<162.5);
});

test('극점이 첫 예정 보간 경계면 가짜 교차를 버리고, 바로 안쪽의 실제 교차는 유지한다',()=>{
  const rows=[10000,10800,10800,10800,10000].map((price,i)=>({price,done:i<2,label:`${i+1}차`,
    line:{line:['A','B','C','C','D'][i],key:`line:${i}`}}));
  const options={...fixture(),rows,lines:true,focus:rows[3],past:[{v:10000},{v:10800}],pastAt:[0,1]};
  const at=[null,null,15013,15012,15011];
  const markup=(now,forecast=at)=>render({...options,now,avg:{at:forecast,now:15010,end:15011}});
  const assertAverage=(html,x,future)=>{
    const xs=knots(stroke(html,'bp-avg')).map(([u])=>u);
    const expected=[24,24+277/3,x,...future];
    assert.equal(xs.length,expected.length);
    assert.ok(xs.every((u,i)=>Math.abs(u-expected[i])<=.051&&(!i||u>xs[i-1])),'지난·현재·예정 점이 순서대로 같은 위치에 있다');
    assert.equal(xs[2],x);
    assert.equal(marks(html,'bp-avg-dot').at(-1)[0],x);
  };

  const boundary=markup(10900),[x]=assertMarker(boundary,10900,10000,15013);
  assert.equal(x,139.4,'열린 구간의 끝에 닿을 뿐이면 가운데에 현재가 절점을 연결한다');
  assert.deepEqual(knots(stroke(boundary,'bp-line')).map(([u])=>u),[24,116.3,x,208.7,301]);
  assertAverage(boundary,x,[162.5,24+277*2/3,301]);

  for(const price of [10899.99,10900-1e-8]){
    const html=markup(price),[realX]=assertMarker(html,price,10000,15013);
    assert.ok(realX>161&&realX<162.5,'극점에 가까워도 안쪽의 실제 교차를 쓴다');
    assert.deepEqual(knots(stroke(html,'bp-line')).map(([u])=>u),[24,116.3,208.7,301]);
    assertAverage(html,realX,[162.5,24+277*2/3,301]);
  }

  const interior=markup(10900,[null,null,null,15012,15011]),[tangentX]=assertMarker(interior,10900,10000,15012);
  assert.equal(tangentX,162.5,'극점 자체가 열린 구간 안에 있으면 접점으로 사용한다');
  assert.deepEqual(knots(stroke(interior,'bp-line')).map(([u])=>u),[24,116.3,208.7,301]);
  assertAverage(interior,tangentX,[24+277*2/3,301]);
});

function lineGradient(html){
  const gradient=html.match(/<linearGradient id="bpStroke"[^>]*>(.*?)<\/linearGradient>/s)[1];
  return [...gradient.matchAll(/offset="([\d.]+)%" style="stop-color:var\(--bpc-(\w+)\)/g)].map(([,offset,color])=>[Number(offset),color]);
}
function firstPending({warn=false,partial=false}={}){
  const rows=[10000,9000,8000].map((price,i)=>({label:`${i+1}차`,price,done:false}));
  if(partial){
    rows.forEach((row,i)=>row.line={key:`L${i}:1`,line:`L${i}`});
    rows.unshift({label:'L0 첫 체결',price:10100,done:true,line:{key:'L0:0',line:'L0'}});
  }
  const focus=rows[partial?1:0],now=warn?9500:10500;
  return {...fixture(),rows,lines:partial,focus,now,avg:{at:[],end:null,now:null},past:[],pastAt:[],isWarn:row=>row===focus&&warn};
}
test('첫 묶음 대기: 왼쪽 현재가 선분부터 파랑이고 완료 면이 없다',()=>{
  for(const partial of [false,true]){
    const html=render(firstPending({partial}));
    assert.equal(knots(stroke(html,'bp-line'))[0][0],12,'첫 기준가 왼쪽에 현재가가 추가되는 입력');
    assert.deepEqual(lineGradient(html),[[0,'blue'],[100,'blue']]);
    assert.doesNotMatch(html,/class="bp-area-done"/);
    assert.match(html,/class="bp-area-next"/);
  }
});
test('첫 회차 도달: 왼쪽 현재가 선분부터 주황이고 이후 예정 파랑으로 이어진다',()=>{
  const html=render(firstPending({warn:true}));
  assert.equal(knots(stroke(html,'bp-line'))[0][0],12);
  assert.deepEqual(lineGradient(html),[[0,'orange'],[5,'orange'],[12,'blue'],[100,'blue']]);
  assert.doesNotMatch(html,/class="bp-area-done"/);
  assert.match(html,/class="bp-area-next"/);
});
test('첫 묶음을 완료하고 두 번째 회차 진행: 완료 민트와 예정 파랑 및 각 색의 면을 유지한다',()=>{
  const opt=firstPending();opt.rows[0].done=true;opt.focus=opt.rows[1];opt.now=9500;
  for(const warn of [false,true]){
    const html=render({...opt,isWarn:row=>warn&&row===opt.focus});
    const stops=lineGradient(html);
    assert.deepEqual(stops[0],[0,'mint']);
    assert.deepEqual(stops.at(-1),[100,'blue']);
    assert.equal(stops.some(([,c])=>c==='orange'),warn);
    assert.match(html,/class="bp-area-done"/);
    assert.match(html,/class="bp-area-next"/);
  }
});
test('비연속 완료는 강조 기준가가 없거나 첫 미체결이 도달해도 완료 묶음만 각각 칠한다',()=>{
  const rows=[10000,9000,8000,7000,6000].map((price,i)=>({label:`${i+1}차`,price,done:i===1||i===3}));
  const colorAt=(html,x)=>{
    const stops=lineGradient(html);
    return [stops.findLast(([o])=>o<=x)?.[1],stops.find(([o])=>o>=x)?.[1]];
  };
  const options={...fixture({now:10500,noAvg:true}),rows,past:[],pastAt:[]};
  for(const focus of [null,rows[0]]){
    const html=render({...options,focus,isWarn:r=>r===focus});
    for(const [i,color] of (focus?['orange','mint','blue','mint','blue']:['blue','mint','blue','mint','blue']).entries()){
      assert.deepEqual(colorAt(html,25*i),[color,color],`묶음 ${i+1}과 같은 x를 칠함`);
    }
    assert.match(html,/class="bp-area-done" style="--bp-area-mask:linear-gradient\(to right,transparent 0\.000%,[^"]+transparent 100\.000%\)/);
    assert.equal((html.match(/class="bp-x[^"]*\bdone\b/g)||[]).length,2);
  }
});
test('순차 완료 뒤 미체결을 건너뛰고 강조된 경우 중간 미체결을 완료 색으로 잇지 않는다',()=>{
  const rows=[10000,9000,8000,7000].map((price,i)=>({label:`${i+1}차`,price,done:i===0}));
  const html=render({...fixture({now:10500,noAvg:true}),rows,past:[],pastAt:[],focus:rows[2],isWarn:r=>r===rows[2]});
  const stops=lineGradient(html),colorAt=t=>stops.findLast(([o])=>o<=t)[1];
  assert.equal(colorAt(0),'mint');
  assert.equal(colorAt(100/3),'blue');
  assert.equal(colorAt(200/3),'orange');
  assert.match(html,/class="bp-area-done" style="--bp-area-mask:linear-gradient\(to right,#000 0\.000%,[^"]+transparent 100\.000%\)/);
});
