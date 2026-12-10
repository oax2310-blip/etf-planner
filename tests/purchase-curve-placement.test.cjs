const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const source=fs.readFileSync(path.join(__dirname,'../js/purchases.js'),'utf8');
const crop=source.slice(source.indexOf('function purchaseCurveAverageText('),source.indexOf('function purchaseRowsFor('));
const rowPt=v=>`₩${v}`;
const renderCard=vm.runInNewContext(crop+'\npurchaseCurveCard',{priceText:rowPt,escA:String,movingLineText:String});
function card({held,now,done=false,pick=null}){
  const rows=[{price:9000,label:'1차',done},{price:12000,label:'2차',done:false}];
  // 10주를 계획 전에 보유했고 미완료 회차마다 4주를 추가하는 예.
  let cost=held*10,shares=10;
  const at=rows.map(row=>{if(row.done)return null;cost+=row.price*4;shares+=4;return cost/shares;});
  return renderCard({id:'fixture',rows,lines:null,focus:rows[done?1:0],complete:false,rowPt,cur:'KRW',now,
    avg:{at,end:at.at(-1),now:held},past:[],isWarn:()=>false,groupDone:list=>list.every(r=>r.done),pick,plotW:325,fallback:''});
}
const position=html=>html.match(/<div class="bp-tip ([^"]+)"/)?.[1];
const labels=html=>[...html.matchAll(/<text [^>]*>([^<]+)<\/text>/g)].map(m=>m[1]);

test('현재가 말풍선은 평단 베지어 선을 피하고 시작·끝·최종 글자를 남긴다',()=>{
  const html=card({held:11000,now:10500,done:true});
  assert.equal(position(html),'sl'); // 오른쪽은 평단선이 지나가므로 반대쪽
  assert.deepEqual(labels(html),['₩9000','₩12000','최종 ₩11285']);
});

test('현재가 말풍선은 평단 점이 있는 위쪽 대신 옆으로 옮긴다',()=>{
  const html=card({held:11000,now:10000});
  assert.equal(position(html),'sr');
  assert.equal((html.match(/class="bp-avg-dot"/g)||[]).length,2);
  // 시작 글자의 기본 자리는 막혀 있고, 예전 대체 자리는 평단선 위다.
  assert.deepEqual(labels(html),['₩12000','최종 ₩10777']);
});

test('위 말풍선이 면이나 평단과 겹치고 다른 자리가 없으면 SVG 앞으로 올린다',()=>{
  assert.equal(position(card({held:5000,now:6000})),'l front');
  assert.equal(position(card({held:10000,now:9000})),'l front'); // 본체가 기준가 면 위에 있어도 위쪽의 평단과 충돌
  assert.equal(position(card({held:5000,now:8000})),'l');
  assert.equal(position(card({held:5000,now:6000,pick:0})),'sr');
  const css=fs.readFileSync(path.join(__dirname,'../css/purchases.css'),'utf8');
  assert.match(css,/\.bp-tip\.front\{z-index:3\}/);
  assert.match(css,/\.bp-tip\{position:absolute;z-index:1;/);
});
