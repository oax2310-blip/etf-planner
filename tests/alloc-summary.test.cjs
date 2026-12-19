const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 투자구성·자산 배분 맨 위 요약(기준 총자산 · 지역 구성 막대 · 합계·시세·환율 안내). assets.js를 가상 DOM으로 불러 그리며 종목·금액·시세는 모두 테스트용 가짜 값이다.
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
function page(data, prices, hash = '#strategy', fixture = {}) {
  const nodes = new Map(), storage = new Map(), interval=[], listeners={}, timers=[];
  const beforeDoc=JSON.stringify(data);
  if(fixture.futures)storage.set('etf-exit-planner-standalone-v1',JSON.stringify({plans:[],futures:fixture.futures}));
  if(fixture.prices)storage.set('etf-planner-prices',JSON.stringify(fixture.prices));
  const before=[...storage];
  const node = id => {
    if(!nodes.has(id)){
      const classes=new Set(),attrs=new Map();
      nodes.set(id,{dataset:{},hidden:false,value:'',innerHTML:'',textContent:'',style:{},
        classList:{add:name=>classes.add(name),remove:name=>classes.delete(name),toggle(name,on){if(on)classes.add(name);else classes.delete(name);},contains(name){return classes.has(name);}},
        querySelector:sel=>node(`${id}:${sel}`),querySelectorAll:()=>[],setAttribute:(name,value)=>attrs.set(name,String(value)),getAttribute:name=>attrs.get(name)??null,showModal(){},close(){}});
    }
    return nodes.get(id);
  };
  const hasFutureCard=()=>node('allocView').innerHTML.includes('class="card group-card alloc-futures-card"');
  const hasFutureBlock=()=>node('allocView').innerHTML.includes('class="alloc-class alloc-futures-block"');
  node('allocItems').querySelector=sel=>sel==='.alloc-futures-block'&&hasFutureBlock()?node('futureBlock'):
    sel==='.alloc-futures-card'&&hasFutureCard()?node('futureCard'):null;
  // 라벨과 카드는 자산 종목 행을 포함하지 않으므로 일반 분류 필터가 적용되면 잘못 숨겨진다.
  for(const id of ['futureCard','futureBlock'])node(id).querySelector=()=>null;
  node('allocItems').querySelectorAll=sel=>{
    const selectors=sel.split(',').map(part=>part.trim());
    return [...(hasFutureCard()&&selectors.includes('.group-card')?[node('futureCard')]:[]),
      ...(hasFutureBlock()&&selectors.includes('.alloc-class')?[node('futureBlock')]:[])];
  };
  if(fixture.folds){
    node('allocView').querySelectorAll=sel=>sel==='[data-alloc-fold]'?
      [...fixture.folds.map((open,i)=>node(`fold-${i}`)),...(futuresCard(node('allocView').innerHTML)?.includes('data-alloc-fold')?[node('futureFold')]:[])]:[];
    fixture.folds.forEach((open,i)=>node(`fold-${i}`).setAttribute('aria-expanded',open));
  }
  const beforePlanner=storage.get('etf-exit-planner-standalone-v1');
  const documentListeners={}, document = {hidden: false, activeElement: null, getElementById: id => id==='allocGroupsEmpty'&&!node('allocView').innerHTML.includes('id="allocGroupsEmpty"')?null:node(id), querySelector: node, querySelectorAll: sel => fixture.folds&&sel==='[data-alloc-fold-all]'?[node('foldAll')]:[], addEventListener(event,fn) {(documentListeners[event]??=[]).push(fn);}};
  const store = {trackInputDraft:fixture.trackInputDraft,doc: data, prices, status: {state: 'off'}, config: () => null, recovery: () => [], subscribe() {}, start() {}, saveSection() { throw Error('조회만으로 저장하면 안 된다'); }};
  const DateForTest=(fixture.futures||fixture.now)?class extends Date {
    static now(){return Date.parse(fixture.now||'2026-12-11T10:00:00Z');}
    constructor(...args){super(...(args.length?args:[DateForTest.now()]));}
  }:Date;
  const ctx = vm.createContext({Date:DateForTest, document, assetStore: store, splitNotices: {initialize() {}}, URLSearchParams, crypto: require('node:crypto').webcrypto,
    localStorage: {getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v))}, addEventListener:(event,fn)=>(listeners[event]??=[]).push(fn),
    setInterval:fn=>interval.push(fn), setTimeout: fn => { if(fixture.queuedTimers)timers.push(fn);else fn(); return 1; },
    location: {hash}, history: {replaceState() {}}, scrollTo() {}});
  const files=['js/ma-ladder.js','js/prices.js','js/futures-holdings.js','js/data-validation.js','js/assets-calc.js','js/member-link.js','js/ledger-benchmark.js','js/money-input.js','js/ui-folds.js','js/assets.js','js/assets-ledger.js','js/assets-savings.js','js/assets-installments.js'];
  vm.runInContext(files.map(read).join('\n;\n'),ctx);
  let calculations=0;
  const contribution=ctx.futuresMarginContribution;
  ctx.futuresMarginContribution=(...args)=>{calculations++;return contribution(...args);};
  vm.runInContext(read('js/assets-start.js'),ctx);
  for(const [key,value] of before)assert.equal(storage.get(key),value,'자산 조회는 플래너·시세 원본을 변경하지 않음');
  assert.equal(JSON.stringify(data),beforeDoc,'조회가 자산 문서를 수정하지 않음');
  assert.equal(storage.get('etf-exit-planner-standalone-v1'),beforePlanner);
  if(fixture.capture)fixture.capture({node,ctx,store,storage,interval,listeners,documentListeners,drain:()=>{for(const fn of timers.splice(0))fn();},calculations:()=>calculations});
  return node(hash.slice(1) + 'View').innerHTML;
}
// 요약 카드만: <section class="card alloc-summary"> … </section>
const summary = html => { const start = html.indexOf('<section class="card alloc-summary"'); assert.ok(start >= 0, '요약 카드'); return html.slice(start, html.indexOf('</section>', start)); };
const day = ago => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const md = iso => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8))}`;
const quotes = fx => ({updatedAt: '2026-01-02T06:40:00.000Z', stocks: {}, fx});
const classes = [{id: 'us', region: '미국', name: '주식'}, {id: 'kr', region: '국내', name: '주식'}, {id: 'cash', region: '현금', name: '현금', cash: true}];
const group = (id, classId, amount) => ({id, name: `그룹 ${id}`, classId, items: [{id: `i-${id}`, name: `종목 ${id}`, ticker: id.toUpperCase(), amount}]});
// 기준 총자산 1,000만원: 미국 400 · 국내 200 · 현금 100(원화) → 합계 700, 기준까지 300.
const alloc = (extra = {}) => ({version: 1, allocation: {savedAt: '', total: 1000, cashFx: null, memo: '', classes, groups: [group('a', 'us', 400), group('b', 'kr', 200)], cash: [{id: 'k', name: '예수금', amount: 1000000, currency: 'KRW'}], ...extra}});

test('요약 카드는 두 탭에 같은 모양으로 그리고 옛 세 칸 지표 카드·중복 시각·입력 칸 없는 label을 쓰지 않는다', () => {
  const strategy = page(alloc(), null), list = page(alloc(), null, '#alloc');
  assert.equal(summary(strategy), summary(list), '투자구성·자산 배분 공통');
  assert.match(strategy, /^<div class="heading alloc-heading"><h1>투자구성<\/h1><\/div>/);
  assert.match(list, /^<div class="heading alloc-heading"><h1>자산 배분<\/h1><\/div>/);
  for (const html of [strategy, list]) {
    assert.doesNotMatch(html, /class="card metrics"|class="metric"|class="eyebrow"|시세 파일/, '옛 카드·머리말·중복 시각 없음');
    assert.equal((html.match(/id="allocTotal"/g) || []).length, 1);
    assert.deepEqual(html.match(/<label(?: [^>]*)?>/g).filter(tag => !/for="|class="(?:metric-edit|field|check)/.test(tag)), [], '입력 칸에 연결되지 않은 label 없음');
  }
  const card = summary(strategy);
  assert.match(card, /<label for="allocTotal">기준 총자산<\/label><span>투자 600만원 · 현금 100만원<\/span>/);
  assert.match(card, /<span class="alloc-total-size" data-value="1,000만원"><input id="allocTotal"[^>]*value="1,000만원"[^>]*aria-describedby="allocTotalHint"><\/span>/);
  assert.doesNotMatch(card, /<input[^>]*style=/, '입력 칸 너비를 글자 수로 어림하지 않는다');
  assert.match(card, /<small class="alloc-total-hint" id="allocTotalHint">억·만원으로 입력 · 숫자만 넣으면 만원 · 비우면 종목 \+ 현금 합계 기준<\/small>/);
  assert.match(card, /<span>종목 \+ 현금 합계 700만원 · 기준보다 300만원 적음<\/span><span>시세 반영 0 \/ 2개 · 달러 환율 없음<\/span>/);
  assert.match(strategy, /<p class="footnote">목표 비중은 자산 배분의 종목에서 수정하면 소분류·그룹·분류에 자동 합산됩니다\. 모든 목표 비중은 기준 총자산 대비입니다\./, '제목 아래 설명은 맨 아래 안내로');
  assert.match(list, /<p class="footnote">금액은 만원 단위, 비중은 기준 총자산 대비입니다\. 종목 이름을 눌러 목표를 수정하세요\./);
});

test('지역 구성 막대는 금액 비례 칸·기준 대비 %·남은 기준 칸을 그리고 범례는 칸 순서대로 같은 색 꼬리표에 이름과 비중을 둔다', () => {
  const card = summary(page(alloc(), null));
  assert.match(card, /<div class="region-bar" role="img" aria-label="지역 구성: 미국 40%, 국내 20%, 현금 10%, 기준까지 30%">/);
  assert.deepEqual([...card.matchAll(/<i class="([^"]+)" style="flex:([\d.]+)" title="([^"]+)">(?:<span[^>]*>([^<]+)<\/span>)?<\/i>/g)].map(m => m.slice(1)),
    [['region-1', '400', '미국 400만원 · 40%', '40%'], ['region-2', '200', '국내 200만원 · 20%', '20%'], ['region-4', '100', '현금 100만원 · 10%', '10%'], ['rest', '300', '기준까지 300만원 · 30%', '30%']]);
  // 범례는 작은 색 점이 아니라 막대 칸과 같은 색 바탕의 꼬리표(이름 + 비중)다: 브라우저의 강제 다크 색 변환이 큰 바탕과 작은 점을 다르게 바꿔도 막대와 색이 어긋나지 않게.
  assert.match(card, /<ul class="region-legend" aria-hidden="true"><li class="region-1">미국<b>40%<\/b><\/li><li class="region-2">국내<b>20%<\/b><\/li><li class="region-4">현금<b>10%<\/b><\/li><li class="rest">기준까지<b>30%<\/b><\/li><\/ul>/);
  // 막대에 숫자를 넣지 못한 좁은 칸(5% 미만)도 범례에서 이름과 비중을 읽는다.
  const thin = summary(page(alloc({groups: [group('a', 'us', 400), group('b', 'kr', 29)]}), null));
  assert.match(thin, /<i class="region-2" style="flex:29" title="국내 29만원 · 2\.9%"><\/i>/);
  assert.match(thin, /<li class="region-2">국내<b>2\.9%<\/b><\/li>/);
  const css = read('css/assets.css');
  assert.match(css, /\.region-legend li\{[^}]*min-width:42px;min-height:20px/, '꼬리표는 좁은 막대 칸보다 작지 않게');
  assert.doesNotMatch(css, /\.region-legend i\{/, '범례에 작은 색 점을 두지 않는다');
});

test('기준을 비우거나 합계가 기준을 넘으면 남은 기준 칸이 없고 안내 문구가 바뀐다', () => {
  const unset = summary(page(alloc({total: null}), null));
  assert.doesNotMatch(unset, /class="rest"|기준까지/);
  assert.match(unset, /data-value="700만원"><input id="allocTotal"[^>]*value=""[^>]*placeholder="700만원"/);
  assert.match(unset, /종목 \+ 현금 합계 700만원 · 기준 미입력 · 합계 기준/);
  assert.match(unset, /aria-label="지역 구성: 미국 57\.1%, 국내 28\.6%, 현금 14\.3%"/);
  const over = summary(page(alloc({total: 500}), null));
  assert.doesNotMatch(over, /class="rest"|기준까지/);
  assert.match(over, /종목 \+ 현금 합계 700만원 · 기준보다 200만원 많음/);
  assert.match(over, /<i class="region-1" style="flex:400" title="미국 400만원 · 80%"><span>80%<\/span><\/i>/, '칸 안 숫자는 기준 총자산 대비');
  assert.match(summary(page(alloc({total: 700}), null)), /종목 \+ 현금 합계 700만원 · 기준과 같음/);
  // 합계의 긴 소수는 placeholder에 그대로 보이지 않는다.
  const odd = summary(page(alloc({total: null, groups: [group('a', 'us', 123.456789)], cash: []}), null));
  assert.match(odd, /placeholder="123\.5만원"/);assert.match(odd, /data-value="123\.5만원"/);
});

test('지역 색은 지역에 고정하고 0 이하인 지역·좁은 칸 숫자·위험한 이름을 안전하게 처리한다', () => {
  const custom = n => ({id: `x${n}`, region: `지역${n}`, name: '분류'});
  const data = alloc({total: null, classes: [...classes, {id: 'etc', region: '기타', name: '기타'}, custom(1), custom(2), custom(3), {id: 'bad', region: '<b>"x"</b>', name: '분류'}],
    groups: [group('b', 'kr', 200), group('e', 'etc', 0), group('c1', 'x1', 100), group('c2', 'x2', 100), group('c3', 'x3', 8), group('z', 'bad', 100)],
    cash: [{id: 'k', name: '증거금', amount: 500000, currency: 'KRW', minus: true}]});
  const card = summary(page(data, null));
  const cells = [...card.matchAll(/<i class="([^"]+)" style="flex:([\d.]+)"/g)].map(m => `${m[1]}:${m[2]}`);
  assert.deepEqual(cells, ['region-2:200', 'region-7:100', 'region-8:100', 'region-x:8', 'region-x:100'], '미국(없음)·현금(음수)·기타(0)는 그리지 않고 나머지 색은 그대로');
  assert.match(card, /<i class="region-x" style="flex:8" title="지역3 8만원 · 1\.7%"><\/i>/, '막대의 5% 미만 칸에는 숫자를 넣지 않는다');
  assert.doesNotMatch(card, /<b>"x"<\/b>/);assert.match(card, /&lt;b&gt;&quot;x&quot;&lt;\/b&gt;/);
  assert.doesNotMatch(card, /음수|NaN|undefined/);
  const empty = summary(page(alloc({total: null, groups: [], cash: []}), null));
  assert.doesNotMatch(empty, /region-bar|region-legend/, '자산이 없으면 막대를 그리지 않는다');
  assert.match(empty, /종목 \+ 현금 합계 0만원 · 기준 미입력 · 합계 기준/);
  assert.match(summary(page(alloc({groups: [group('a', 'us', 95)], cash: []}), null)), /<span class="s">10%<\/span>|<span>10%<\/span>/);
  assert.match(summary(page(alloc({groups: [group('a', 'us', 90)], cash: []}), null)), /<i class="region-1"[^>]*><span class="s">9%<\/span><\/i>/, '두 글자 숫자는 더 좁은 칸까지 보인다');
});

test('달러 환율 안내: 현물 기준일을 월/일로 붙이고 기준일이 없거나 오래되면 경고 꼬리표를 붙인다', () => {
  const usd = {cash: [{id: 'k', name: '달러', amount: 100, currency: 'USD'}]}, fresh = day(1), old = day(9);
  for (const hash of ['#strategy', '#alloc']) {
    const ok = page(alloc(usd), quotes({close: 1400, asOf: fresh}), hash);
    assert.ok(ok.includes(`<span class="nowrap">환율 1,400원 (현물 ${md(fresh)})</span>`), `${hash} 기준일 표시, 경고 없음`);
    assert.doesNotMatch(ok, /quote-status/);
    const stale = page(alloc(usd), quotes({close: 1400, asOf: old}), hash);
    assert.ok(stale.includes(`환율 1,400원 (현물 ${md(old)})<span class="quote-status" title="현물 환율이 3일 넘게 갱신되지 않았습니다. 마지막 기준일: ${old}"><span aria-hidden="true">!</span> 갱신 필요</span></span>`), `${hash} 오래된 환율 경고`);
    for (const asOf of [undefined, null, '', '2026-01', 20260102, 'x', '<b>']) {
      const html = page(alloc(usd), quotes({close: 1400, asOf}), hash);
      assert.ok(html.includes('환율 1,400원 (현물)<span class="quote-status" title="현물 환율 기준일을 확인할 수 없습니다. 오래된 환율일 수 있습니다."><span aria-hidden="true">!</span> 기준일 없음</span></span>'), `${hash} 기준일 ${asOf}`);
      assert.doesNotMatch(html, /NaN/, `${hash} 기준일 ${asOf}: NaN을 보이지 않는다`);
      assert.doesNotMatch(summary(html), /현물[^)]*<b>|title="[^"]*<b>/, `${hash} 기준일 ${asOf}: 깨진 기준일 원문을 넣지 않는다`);
    }
  }
  const card = summary(page(alloc(usd), quotes({close: 1400, asOf: fresh})));
  assert.ok(card.includes(`<span>시세 반영 0 / 2개 · 달러 $100 · <span class="nowrap">환율 1,400원 (현물 ${md(fresh)})</span></span>`), '달러 현금이 있으면 금액 뒤에 환율');
  assert.match(page(alloc(usd), quotes({close: 1400, asOf: fresh}), '#alloc'), /<h2>현금<\/h2><span>달러 <span class="nowrap">환율 1,400원/, '현금 구역 제목 옆에도 같은 안내');
  const manual = page(alloc({...usd, cashFx: 1300}), null);
  assert.match(manual, /달러 \$100 · <span class="nowrap">환율 1,300원 \(직접 넣은 값\)<\/span>/, '직접 넣은 환율');
  assert.doesNotMatch(manual, /quote-status/, '직접 넣은 환율은 경고 대상이 아니다');
  assert.match(page(alloc(usd), null), /달러 \$100 · 환율 없음/, '환율이 전혀 없을 때');
});

// 삼성 인터넷의 웹페이지 다크 색 변환(밝은 화면을 브라우저가 어둡게 바꿈)을 실제 기기 캡처에 맞춰 어림한 식:
// 큰 바탕은 색차를 유지한 채 밝기 Y만 31·(Y/255)²로 낮추고 범위를 자른다. 노랑·분홍처럼 밝기에 가까운 채널만 있는 색은 주황과 같은 검붉은색이 된다.
// 자주 쓰는 앞 5개 지역 색(밝은 화면 값)은 이 변환 뒤에도 서로 구분돼야 한다. 식은 어림이므로 색을 바꾸면 실제 기기에서도 확인한다.
test('밝은 화면의 앞 5개 지역 색은 삼성 다크 색 변환 뒤에도 서로 구분된다', () => {
  const root = read('css/assets.css').match(/:root\{(--region-1:[^}]*)\}/)[1];
  const light = [1, 2, 3, 4, 5].map(n => root.match(new RegExp(`--region-${n}:#([0-9a-f]{6})`))[1]).map(h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)));
  const converted = c => { const y = .299 * c[0] + .587 * c[1] + .114 * c[2], dark = 31 * (y / 255) ** 2; return c.map(v => Math.max(0, Math.min(255, v - y + dark))); };
  const lin = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  const oklab = c => { const [r, g, b] = c.map(lin), [l, m, s] = [.4122214708 * r + .5363325363 * g + .0514459929 * b, .2119034982 * r + .6806995451 * g + .1073969566 * b, .0883024619 * r + .2817188376 * g + .6299787005 * b].map(Math.cbrt);
    return [.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .808675766 * s]; };
  const distance = (a, b) => 100 * Math.hypot(...oklab(a).map((v, i) => v - oklab(b)[i]));
  // 식 확인: 캡처에서 잰 값(주황 → 검붉은색, 옛 노랑·분홍도 같은 검붉은색)
  assert.deepEqual(converted([235, 104, 52]).map(Math.round), [107, 0, 0]);
  assert.ok(distance(converted([237, 161, 0]), converted([235, 104, 52])) < 6 && distance(converted([232, 123, 164]), converted([235, 104, 52])) < 6, '옛 노랑·분홍은 변환 뒤 주황과 구분되지 않았다');
  const dark = light.map(converted);
  for (let i = 0; i < dark.length; i++) for (let j = i + 1; j < dark.length; j++)
    assert.ok(distance(dark[i], dark[j]) >= 10, `지역 색 ${i + 1}·${j + 1}번이 변환 뒤 너무 가깝다(${distance(dark[i], dark[j]).toFixed(1)})`);
  for (let i = 0; i < light.length; i++) for (let j = i + 1; j < light.length; j++)
    assert.ok(distance(light[i], light[j]) >= 15, `지역 색 ${i + 1}·${j + 1}번이 밝은 화면에서 너무 가깝다`);
});

const profitCard = html => html.match(/<section class="card alloc-profit"[\s\S]*?<\/section>/)?.[0];
const futuresCard = html => html.match(/<section class="card group-card alloc-futures-card"[\s\S]*?<\/section>/)?.[0];
const excludedNote=/달러선물은 손익 계산 전이라 이번 합계에서 빠짐/;
const retiredCopy=/총자산 미포함|합계 제외|수수료 미반영|1일부터|위탁증거금 기준/;
const futureHoldings = {
  baselinePnl:777000,marginRateRecord:[5,'2026-12-01T00:00:00.000Z'],
  positions:[{month:'202701',contracts:1,settlementPrice:1400},{month:'202612',contracts:2,settlementPrice:1380}],
  levels:[{label:'직접 입력',tranches:[{completed:true,price:1360,executionPrice:1370,month:'202612'},{completed:true,price:1370,mergedMonth:'202612'},{completed:false,price:1390}]}],
};
const monthlyFixture=f=>{
  const baselinePnl=f.baselinePnl;
  const lots=[...f.positions.filter(p=>p.contracts).map(p=>({month:p.month,contracts:p.contracts,price:p.settlementPrice})),
    ...f.levels.flatMap(l=>l.tranches.filter(t=>t.completed&&!t.mergedMonth).map(t=>({month:t.month,contracts:1,price:t.executionPrice})))];
  // 월초 매수 원가와 같은 평가를 만들어 기존 분모·손익 서식을 독립적으로 비교한다.
  const raw={baselinePnl,lots:[]};
  return {...f,monthPnlCheck:{month:'2026-12',raw:{baselinePnl,lots}},
    monthPnlStarts:{'2026-12':{at:'2026-12-01T00:00:00.000Z',raw,confirmed:true}}};
};
const foreignPrices = (close=1410) => ({updatedAt:'2026-12-04T06:45:00Z',futures:{
  '202612':{kind:'달러선물',asOf:'2026-12-04',ma:{},close},
  '202701':{kind:'달러선물',asOf:'2026-12-04',ma:{},close:1700},
}});
const stockAsset = extra => alloc({groups:[{id:'g',classId:'kr',items:[{id:'stock',name:'가상 종목',ticker:'111111',shares:10,averagePrice:10000,target:20}]}],
  cash:[{id:'cash',amount:2500000,currency:'KRW',name:'일반 현금'},{id:'fdeposit',amount:500000,currency:'KRW',name:'가상 예수금',minus:true}],...extra});
const stockQuotes = {stocks:{'111111':{kind:'국내',asOf:'2026-12-04',close:11000}}};


const displayedRate = card => card.match(/<span class="sr-only">총자산 대비<\/span><b class="[^"]*">([^<]+)<\/b>/)?.[1];

test('달러선물 노출·증거금 비중은 월물 밖 계약과 기준 총자산을 사용한다',()=>{
  const fixture={futures:monthlyFixture(futureHoldings),prices:foreignPrices()};
  const card=total=>futuresCard(page(stockAsset({total}),stockQuotes,'#alloc',fixture));
  // 4계약 × 10,000달러 × 1,410원 = 5,640만원, 위탁증거금 = 276.5만원.
  assert.match(card(1000),/달러 노출 564% · 증거금 27\.7%/);
  assert.match(card(null),/달러 노출 2,673% · 증거금 131%/,'미입력 시 평가액과 현금 합계 211만원');
  const zero=futuresCard(page(stockAsset({total:null,groups:[],cash:[]}),stockQuotes,'#alloc',fixture));
  assert.match(zero,/달러 노출 0% · 증거금 0%/,'0 기준은 일반 종목과 동일하게 처리');
  const positionsOnly={...futureHoldings,levels:[]};
  assert.match(futuresCard(page(stockAsset({total:1000}),stockQuotes,'#alloc',{...fixture,futures:positionsOnly})),
    /달러 노출 423% · 증거금 20\.8%/,'월물 밖 1계약만 차감');
});

test('달러선물 비중은 시세·증거금·월손익의 준비 상태를 각각 따른다',()=>{
  const data=stockAsset({total:1000});
  const show=(futures,prices)=>futuresCard(page(data,stockQuotes,'#alloc',{futures,prices}));
  const noQuote=show(futureHoldings,null);
  assert.match(noQuote,/시세 대기 · 증거금 27\.7%/);
  assert.doesNotMatch(noQuote,/달러 노출 [0-9]/);
  const noMargin=show({...futureHoldings,marginRateRecord:undefined},foreignPrices());
  assert.match(noMargin,/달러 노출 564%/);
  assert.doesNotMatch(noMargin,/증거금 [0-9]/);
  assert.match(noMargin,/증거금률 입력 필요/);
  const noAverage=show({...futureHoldings,positions:[{month:'202612',contracts:2,settlementPrice:0}],levels:[]},foreignPrices());
  assert.match(noAverage,/달러 노출 282%/);
  assert.doesNotMatch(noAverage,/증거금 [0-9]/);
  assert.match(noAverage,/단순평균가 확인 필요/);
  const stale=show(futureHoldings,foreignPrices());
  assert.match(stale,/달러 노출 564% · 증거금 27\.7%/);
  assert.match(stale,/지난 시세 12\/4/);
  assert.match(stale,/이번 달 손익 계산 불가/);
});

test('노출 표시가 크게 달라져도 보유 평가손익 합계·지역 막대는 바뀌지 않는다',()=>{
  const data=stockAsset(), futures={...futureHoldings,marginRateRecord:undefined};
  const small=page(data,stockQuotes,'#alloc',{futures,prices:foreignPrices(1150)});
  const large=page(data,stockQuotes,'#alloc',{futures,prices:foreignPrices(1950)});
  const before=page(data,stockQuotes,'#alloc');
  assert.notEqual(futuresCard(small),futuresCard(large));
  assert.match(futuresCard(large),/달러 노출 780%/);
  for(const html of [small,large]){
    assert.equal(summary(html),summary(before));
    assert.match(profitCard(html),excludedNote);
    assert.match(profitCard(html),/\+10,000원/);
    assert.equal(displayedRate(profitCard(html)),displayedRate(profitCard(before)));
  }
});

test('보유 손익률의 기준 총자산은 직접 입력 우선, 없으면 시가 기준 투자와 현금의 합',()=>{
  for(const [total,rate] of [[1000,'+0.1%'],[null,'+0.47%']]){
    const html=page(stockAsset({total}),stockQuotes,'#alloc'),card=profitCard(html);
    assert.equal(displayedRate(card),rate);
    // 계산 기준 설명 문구는 카드와 하단 안내 어디에도 표시하지 않는다(사용자 결정).
    const basis='손익률은 기준 총자산 대비입니다.';
    assert.ok(!card.includes(basis));
    assert.doesNotMatch(card,/투자 대비|매입금액 기준|<b[^>]*>\+10%/);
    assert.ok(!html.includes(basis));
    assert.doesNotMatch(html.replace(card,''),/총자산 대비<\/span><b/,'그룹·분류·종목에는 추가하지 않음');
  }
});

test('보유 손익률에 달러 원화 환산을 적용하고 환율이 없으면 대기',()=>{
  const data=alloc({groups:[{id:'u',classId:'us',items:[{id:'foreign',name:'합성 달러',ticker:'FAKEA',shares:2,averagePrice:100}]}]});
  const q={stocks:{FAKEA:{kind:'해외',asOf:'2026-12-04',close:120}}};
  const card=profitCard(page(data,{...q,fx:{close:1250}},'#alloc'));
  assert.match(card,/\+50,000원/);
  assert.doesNotMatch(card,/현재 환율|환차손익 제외<\/p>|계산 가능/,'설명 문구 없음');
  assert.doesNotMatch(card,/달러 손익·매입금액/);
  assert.equal(displayedRate(card),'+0.5%');
  const pending=profitCard(page(data,q,'#alloc'));
  assert.match(pending,/환율 대기/);
  assert.equal(displayedRate(pending),'—');
});

test('보유 손익률의 0 이하·없는 기준과 계산 가능 종목 없음은 수익률을 추측하지 않는다',()=>{
  let ctx;
  for(const amount of [110000,120000]){
    const card=profitCard(page(stockAsset({total:null,cash:[{amount,currency:'KRW',minus:true}]}),stockQuotes,'#alloc',{capture:h=>{ctx=h.ctx;}}));
    assert.equal(displayedRate(card),'—');
  }
  const profit={eligible:1,count:1,currencies:new Map([['KRW',{currency:'KRW',profit:10000,cost:100000}]]),items:new Map()};
  assert.equal(ctx.profitTotalA(profit,null,null,undefined).assetRate,null);
  const empty=profitCard(page(stockAsset({groups:[]}),null,'#alloc'));
  assert.match(empty,/평균매수가와 보유 수량을 입력/);
  assert.equal(displayedRate(empty),undefined);
  const flat=profitCard(page(stockAsset(),{stocks:{'111111':{kind:'국내',asOf:'2026-12-04',close:10000}}},'#alloc'));
  assert.equal(displayedRate(flat),'0%','실제 손익이 0이면 0%');
});

test('합계 카드의 긴 수익률만 축약하고 원래 숫자와 부호를 보존한다',()=>{
  const prices={stocks:{'111111':{kind:'국내',asOf:'2026-12-04',close:1}}};
  const data=stockAsset({total:0.0001,groups:[{id:'g',classId:'kr',items:[{id:'i',name:'합성',ticker:'111111',shares:1,averagePrice:99999990001}]}]});
  const card=profitCard(page(data,prices,'#alloc'));
  assert.match(card,/−99,999,990,000원/);
  assert.match(card,/title="−9,999,999,000,000%"><span class="sr-only">−9,999,999,000,000%<\/span><span aria-hidden="true">−9\.999999조%<\/span>/);
  let ctx;
  page(data,prices,'#alloc',{capture:h=>{ctx=h.ctx;}});
  assert.match(ctx.profitTotalRateA(9.999999e120),/aria-hidden="true">≈\+1\.000e\+121%/);
  assert.equal(ctx.profitTotalRateA(0),'<b class="">0%</b>');
  assert.equal(ctx.profitTotalRateA(null),'<b class="">—</b>');
});

test('자산 손익은 여러 월물·옛 매수 보유분을 합산하되 위탁증거금은 총자산 분모에서 제외',()=>{
  const data=stockAsset(),before=page(data,stockQuotes,'#alloc');
  const withFutures=fixture=>page(data,stockQuotes,'#alloc',{futures:monthlyFixture(fixture),prices:foreignPrices()});
  const html=withFutures(futureHoldings),card=profitCard(html);
  assert.equal(summary(html),summary(before),'총자산·배분 막대·현금 합계 그대로');
  assert.match(card,/달러선물 포함/);
  assert.equal((card.match(/원화 합계/g)||[]).length,1);
  assert.match(card,/\+1,110,000원/,'근월물 동일 시세로 보유 3계약 + 옛 매수 1계약, 정산·편입·미체결분 제외');
  assert.equal(displayedRate(card),'+11.1%','손익은 동일, 총자산 분모에서 증거금 제외');
  const automatic=profitCard(page(stockAsset({total:null}),stockQuotes,'#alloc',{futures:monthlyFixture(futureHoldings),prices:foreignPrices()}));
  assert.equal(displayedRate(automatic),'+52.61%','미입력 기준은 211만원, 증거금 미포함');
  assert.doesNotMatch(card,/계산 가능/);
  assert.equal((card.match(/달러선물 포함/g)||[]).length,1,'정상이면 카드 머리에서만 달러선물 포함 표시');
  assert.doesNotMatch(html,retiredCopy);
  assert.match(html,/달러선물 카드의 비중은 참고용이며 자산 합계에 넣지 않습니다\. 이번 달 손익만 보유 평가손익 합계에 더합니다\./);
  const row=futuresCard(html);
  assert.match(row,/<div class="title-row"><h3>달러선물<\/h3><a class="btn icon-btn" href="index\.html#futures" aria-label="달러선물 수정"/);
  assert.match(row,/12월물 2 · 1월물 1 · 월물 밖 1계약 · 1,410원/);
  assert.match(row,/<b>276\.5만원<\/b> · 위탁증거금/);
  assert.match(row,/이번 달 <b class="profit-gain">\+110만원<\/b><b class="profit-gain">\+39\.78%/);
  assert.doesNotMatch(row,/<input|asset-row|asset-pct|목표|점검|data-alloc-fold/);
  assert.ok(html.indexOf('<div id="allocItems">')<html.indexOf('class="card group-card alloc-futures-card"'));
  assert.ok(html.lastIndexOf('class="card group-card"')<html.indexOf('class="card group-card alloc-futures-card"'));
  assert.ok(html.indexOf('class="card group-card alloc-futures-card"')<html.indexOf('<h2>현금</h2>'));
  const groupCard=x=>x.match(/<section class="card group-card"[\s\S]*?<\/section>/)?.[0];
  assert.equal(groupCard(html),groupCard(before),'그룹 표시·계산은 달러선물과 관계없음');
  const placeholder={month:'202702',contracts:0};
  assert.equal(profitCard(withFutures({...futureHoldings,positions:[...futureHoldings.positions,placeholder]})),card);
  const missingCost=profitCard(withFutures({...futureHoldings,positions:[...futureHoldings.positions,{...placeholder,contracts:1}]}));
  assert.match(missingCost,excludedNote);
  assert.equal(displayedRate(missingCost),'+0.1%');
  const cashEdit=stockAsset({cash:[{id:'fdeposit',amount:500000,currency:'KRW',name:'다른 이름',minus:false}]});
  assert.equal(profitCard(page(cashEdit,stockQuotes,'#alloc',{futures:monthlyFixture(futureHoldings),prices:foreignPrices()})),card);
  const strategy=page(data,stockQuotes,'#strategy',{futures:monthlyFixture(futureHoldings),prices:foreignPrices()});
  assert.equal(profitCard(strategy),undefined);assert.equal(futuresCard(strategy),undefined);
  const rollover={...futureHoldings,positions:[{month:'202701',contracts:4,settlementPrice:1680}],levels:[]};
  assert.match(profitCard(withFutures(rollover)),/\+810,000원/,'롤오버 뒤 근월물 선택과 매입금액 자동 반영');
});

test('증거금률 없음·형식 오류와 근월물 시세 누락은 선물 손익과 분모를 함께 제외',()=>{
  for(const record of [undefined,[0,futureHoldings.marginRateRecord[1]],[-1,futureHoldings.marginRateRecord[1]],
    [100.01,futureHoldings.marginRateRecord[1]],['5',futureHoldings.marginRateRecord[1]],[5,'잘못된 날짜']]){
    const futures={...futureHoldings,marginRateRecord:record};
    const card=profitCard(page(stockAsset(),stockQuotes,'#alloc',{futures,prices:foreignPrices()}));
    assert.match(card,excludedNote);
    assert.match(card,/\+10,000원/);assert.equal(displayedRate(card),'+0.1%');
    assert.doesNotMatch(card,/계산 가능/);
  }
  for(const prices of [null,{futures:{'202701':foreignPrices().futures['202701']}},foreignPrices(0)]){
    const card=profitCard(page(stockAsset(),stockQuotes,'#alloc',{futures:futureHoldings,prices}));
    assert.match(card,excludedNote);
    assert.match(card,/\+10,000원/);assert.equal(displayedRate(card),'+0.1%');
  }
  const zeroHtml=page(stockAsset(),stockQuotes,'#alloc',{futures:{...futureHoldings,positions:[{month:'202612',contracts:0}],levels:[]},prices:foreignPrices()}),zero=profitCard(zeroHtml);
  assert.doesNotMatch(zero,/계산 가능/);assert.doesNotMatch(zero,/달러선물 포함|달러선물은 손익 계산 전/);assert.equal(futuresCard(zeroHtml),undefined);
});

test('선물만 보유하면 원화 합계와 선물 카드의 기존 손실률은 유지',()=>{
  const html=page(stockAsset({groups:[]}),null,'#alloc',{futures:monthlyFixture(futureHoldings),prices:foreignPrices(1200)}),card=profitCard(html);
  assert.match(futuresCard(html),/이번 달 <b class="profit-loss">−730만원<\/b><b class="profit-loss">−264\.01%/);
  assert.match(card,/−7,300,000원/);
  assert.equal(displayedRate(card),'—','계산 가능한 종목은 없으므로 기존 선물 합계만 유지');
  assert.doesNotMatch(card,/계산 가능/);
});

test('자산만 새로 받은 시세도 같은 근월물 규칙으로 사용하고, 없는 근월물을 옛 시세로 채우지 않는다',()=>{
  const fresh={...stockQuotes,...foreignPrices(1430),stocks:stockQuotes.stocks,updatedAt:'2026-12-05T06:45:00Z'};
  const fixture={futures:monthlyFixture(futureHoldings),prices:foreignPrices()};
  for(const source of [fixture,{futures:monthlyFixture(futureHoldings)}]){
    const card=profitCard(page(stockAsset(),fresh,'#alloc',source));
    assert.match(card,/\+1,910,000원/);
  }
  const omitted=structuredClone(fresh);delete omitted.futures['202612'];
  assert.match(futuresCard(page(stockAsset(),omitted,'#alloc',fixture)),/손익 계산 대기/);
  fresh.futures['202612'].stale=true;
  const html=page(stockAsset(),fresh,'#alloc',fixture);
  assert.match(futuresCard(html),/지난 시세 12\/4/);assert.doesNotMatch(profitCard(html),/지난 시세/);
});

test('갱신 실패 표식이 없어도 오래된 달러선물 시세는 기준일을 표시하고 합계는 유지한다',()=>{
  for(const ago of [0,3,4,11]){
    const prices=foreignPrices(),quote=prices.futures['202612'];
    quote.asOf=new Date(Date.parse('2026-12-11T10:00:00Z')-ago*864e5).toISOString().slice(0,10);
    const html=page(stockAsset(),stockQuotes,'#alloc',{futures:monthlyFixture(futureHoldings),prices}),card=profitCard(html),row=futuresCard(html);
    assert.match(card,/\+1,110,000원/);assert.equal(displayedRate(card),'+11.1%');
    if(ago>3)assert.ok(row.includes(`지난 시세 ${md(quote.asOf)}`),`${ago}일 지난 기준일 안내`);
    else assert.doesNotMatch(row,/지난 시세/);
    assert.doesNotMatch(card,/지난 시세/);
  }
});

test('12월 이관값 없이 보유 선물만 월 합계에서 빼고 다른 자산 요약을 보존',()=>{
  const data=stockAsset(), before=page(data,stockQuotes,'#alloc');
  const after=page(data,stockQuotes,'#alloc',{futures:futureHoldings,prices:foreignPrices()});
  assert.equal(summary(before),summary(after));
  assert.match(profitCard(after),excludedNote);
});


test('다섯 가지 제외 이유는 종목 줄과 카드가 함께 보이며 손익·비율을 합하지 않는다',()=>{
  const incomplete={...futureHoldings,positions:[{month:'202612',contracts:1,settlementPrice:0}]};
  const waiting=monthlyFixture(futureHoldings);
  waiting.monthPnlStarts['2026-12'].raw=waiting.monthPnlCheck.raw;
  for(const [futures,prices,label,cost] of [
    [futureHoldings,foreignPrices(),'이번 달 손익 계산 불가','276.5만원'],
    [waiting,foreignPrices(),'손익 계산 대기','276.5만원'],
    [{...futureHoldings,marginRateRecord:undefined},foreignPrices(),'증거금률 입력 필요','—'],
    [futureHoldings,null,'손익 계산 대기','276.5만원'],[incomplete,foreignPrices(),'단순평균가 확인 필요','—']
  ]){
    const html=page(stockAsset(),stockQuotes,'#alloc',{futures,prices}), card=profitCard(html), row=futuresCard(html);
    assert.match(card,excludedNote);
    assert.doesNotMatch(html,retiredCopy);
    assert.doesNotMatch(card,/계산 가능/);assert.match(card,/\+10,000원/);assert.equal(displayedRate(card),'+0.1%');
    assert.ok(row.includes(`<span class="group-profit">${label}</span>`),label);
    assert.doesNotMatch(row,/이번 달 <b/);
    assert.ok(row.includes(`<b>${cost}</b> · 위탁증거금`),label);
  }
});

test('접힌 그룹과 같은 달러선물 카드를 별도로 검색하되 손익은 한 번만 계산한다',()=>{
  let h;
  page(stockAsset({groups:[]}),stockQuotes,'#alloc',{futures:monthlyFixture(futureHoldings),prices:foreignPrices(),capture:value=>h=value});
  assert.equal(h.calculations(),1);
  assert.equal(h.node('allocSearchStatus').textContent,'전체 1개 종목');
  for(const [q,found] of [['달러',true],['선물',true],['달러선물',true],['달러 선물',true],['외국',false],['달러 외국',false],['',true]]){
    h.node('allocSearch').value=q;h.node('allocSearch').oninput();
    assert.equal(h.node('futureBlock').classList.contains('hidden'),!found,q);
    assert.equal(h.node('futureCard').classList.contains('hidden'),false,'그룹 검색은 선물 카드를 따로 숨기지 않는다');
    assert.equal(h.node('allocSearchEmpty').classList.contains('hidden'),found,q);
    if(q)assert.equal(h.node('allocSearchStatus').textContent,`검색 결과 ${found?1:0} / 1개 종목`);
  }
  assert.equal(h.calculations(),1,'검색으로 손익을 다시 계산하지 않는다');
});

test('그룹과 선물이 없으면 빈 상태 안내는 검색과 초기화에서 한 장만 보인다',()=>{
  let h;
  const html=page(stockAsset({groups:[]}),stockQuotes,'#alloc',{capture:value=>h=value});
  assert.match(html,/id="allocGroupsEmpty">그룹이 없습니다/);
  assert.equal(h.node('allocGroupsEmpty').classList.contains('hidden'),false);
  assert.equal(h.node('allocSearchEmpty').classList.contains('hidden'),true);
  for(const [q,searching] of [['선물',true],['  ',false],['다른 종목',true],['',false]]){
    h.node('allocSearch').value=q;h.node('allocSearch').oninput();
    assert.equal(h.node('allocGroupsEmpty').classList.contains('hidden'),searching,q);
    assert.equal(h.node('allocSearchEmpty').classList.contains('hidden'),!searching,q);
  }
});

test('선물 라벨은 보유가 있을 때만 카드 바로 위에 붙고 일반 분류나 그룹을 추가하지 않는다',()=>{
  const fixture={futures:monthlyFixture(futureHoldings),prices:foreignPrices()};
  for(const data of [stockAsset(),stockAsset({groups:[]})]){
    const html=page(data,stockQuotes,'#alloc',fixture), card=futuresCard(html);
    const label='<div class="alloc-class alloc-futures-block"><div class="class-label">선물</div>';
    assert.ok(card&&html.includes(label+card+'</div>'),'라벨과 카드가 같은 검색 블록에 있다');
    assert.ok(html.indexOf(label)<html.indexOf('<h2>현금</h2>'));
    assert.equal(html.includes('그룹이 없습니다'),false,'선물만 있으면 빈 그룹 안내를 그리지 않는다');
    assert.match(html,new RegExp(`그룹 ${data.allocation.groups.length}개`));
    assert.doesNotMatch(page(data,stockQuotes,'#alloc'),/alloc-futures-block|class-label">선물</);
    assert.doesNotMatch(page(data,stockQuotes,'#strategy',fixture),/alloc-futures-block|class-label">선물</);
  }
});

test('정기조정 안내를 시각에 맞춰 갱신하고 플래너 기록·월이 바뀌면 카드와 줄을 함께 갱신',()=>{
  let h;
  const f=monthlyFixture(futureHoldings),fixture={futures:f,prices:foreignPrices(),now:'2026-12-04T06:44:00Z',capture:value=>h=value};
  const first=page(stockAsset(),stockQuotes,'#alloc',fixture);
  assert.match(profitCard(first),/id="allocFuturesMarginCheck" hidden/);
  const refresh=h.interval.at(-1),hint=h.node('allocFuturesMarginCheck');hint.hidden=true;
  fixture.now='2026-12-04T06:45:00Z';refresh();
  assert.equal(hint.hidden,false);
  assert.equal(hint.querySelector('span').textContent,'증거금률 확인 필요(12월 정기조정)');
  const key='etf-exit-planner-standalone-v1',f2=monthlyFixture({...f,positions:[{month:'202612',contracts:1,settlementPrice:1380}],levels:[]});
  h.storage.set(key,JSON.stringify({plans:[],futures:f2}));h.listeners.storage.forEach(fn=>fn({key}));
  const getHtml=()=>h.node('allocView').innerHTML;
  assert.match(profitCard(getHtml()),/달러선물 포함/);assert.match(futuresCard(getHtml()),/12월물 1계약/);
  fixture.now='2026-12-31T15:00:00Z';refresh();
  assert.match(profitCard(getHtml()),excludedNote);
  assert.match(futuresCard(getHtml()),/손익 계산 대기/);
});


test('확인되는 월물은 옛 매수 기록이 깨져도 남기되 손익과 증거금은 추측하지 않는다',()=>{
  const broken={levels:[{tranches:[null]}]}, scoped={...futureHoldings,...broken,buyPlan:{endLine:"25일선"}};
  // 자동 회차에서는 현재 보유 계산, 직접 회차에서는 월초 원본 비교에서 같은 깨진 회차가 검출된다.
  for(const futures of [scoped,{...monthlyFixture(futureHoldings),...broken}]){
    const html=page(stockAsset(),stockQuotes,'#alloc',{futures,prices:foreignPrices()}),row=futuresCard(html),card=profitCard(html);
    assert.match(row,/12월물 2 · 1월물 1계약 · 1,410원/);
    assert.match(row,/단순평균가 확인 필요/);
    assert.match(row,/<b>—<\/b> · 위탁증거금/);
    assert.doesNotMatch(row,/월물 밖|위탁증거금 [0-9]|이번 달 <b/);
    assert.match(card,excludedNote);
    assert.match(card,/\+10,000원/);assert.equal(displayedRate(card),'+0.1%');
    assert.match(card,/id="allocFuturesMarginCheck"[^>]*><span>증거금률 확인 필요/);
  }
  assert.equal(futuresCard(page(stockAsset(),stockQuotes,'#alloc',{futures:{...scoped,positions:[{month:'202612',contracts:0}]},prices:foreignPrices()})),undefined);
});

test('펼칠 내용이 없는 달러선물 카드는 전체 접기·펼치기 상태를 바꾸지 않는다',()=>{
  for(const open of [false,true]){
    for(const futures of [null,monthlyFixture(futureHoldings)]){
      let h;
      page(stockAsset(),stockQuotes,'#alloc',{futures,prices:foreignPrices(),folds:[open,open,open],capture:value=>h=value});
      assert.equal(h.node('foldAll').textContent,open?'전체 접기':'전체 펼치기');
      assert.equal(h.node('foldAll').getAttribute('aria-expanded'),String(open));
    }
  }
});

test('표에 없는 손익 사유는 원문을 안전하게 표시한다',()=>{
  let h;
  page(stockAsset(),stockQuotes,'#alloc',{capture:value=>h=value});
  const html=h.ctx.allocFuturesCard({byMonth:new Map([['202612',1]]),price:null,reason:'<새 사유>'});
  assert.match(html,/<span class="group-profit">&lt;새 사유&gt;<\/span>/);
  assert.doesNotMatch(html,/<새 사유>/);
});

test('같은 월 번호의 다른 연도만 월물에 연도를 붙인다',()=>{
  const positions=[
    {month:'202612',contracts:2,settlementPrice:1380},
    {month:'202701',contracts:1,settlementPrice:1400},
    {month:'202712',contracts:3,settlementPrice:1410},
    {month:'202803',contracts:1,settlementPrice:1420}
  ];
  const fixture={futures:monthlyFixture({...futureHoldings,positions}),prices:foreignPrices(),now:'2026-12-04T07:00:00Z'};
  const html=page(stockAsset(),stockQuotes,'#alloc',fixture), card=futuresCard(html);
  assert.match(card,/<small class="group-target">2026년 12월물 2 · 1월물 1 · 2027년 12월물 3 · 3월물 1 · 월물 밖 1계약 · 1,410원<\/small>/);
  assert.match(card,/이번 달 <b/,'정상 손익과 함께 실제 카드에 표시');
});

test('달러선물 제목 높이·가운데 맞춤과 월물 단어 단위 줄바꿈은 해당 카드에만 적용한다',()=>{
  const css=read('css/assets.css').replace(/\/\*[\s\S]*?\*\//g,'');
  const rules=selector=>{
    const blocks=[...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([,selectors])=>selectors.split(',').some(value=>value.trim()===selector))
      .map(([, ,declarations])=>declarations);
    assert.ok(blocks.length,`${selector} 규칙`);
    return blocks.join(';');
  };
  const title=rules('.alloc-futures-card .title-row h3');
  assert.match(title,/(?:^|;)\s*display\s*:\s*flex\s*(?:;|$)/);
  assert.match(title,/(?:^|;)\s*align-items\s*:\s*center\s*(?:;|$)/);
  assert.match(title,/(?:^|;)\s*min-height\s*:\s*44px\s*(?:;|$)/);
  const holdings=rules('.alloc-futures-card .group-target');
  assert.match(holdings,/(?:^|;)\s*word-break\s*:\s*keep-all\s*(?:;|$)/);
  assert.doesNotMatch(holdings,/(?:^|;)\s*overflow-wrap\s*:\s*anywhere\b/);
  const groupTitle=rules('.group-head h3');
  assert.match(groupTitle,/(?:^|;)\s*overflow-wrap\s*:\s*anywhere\s*(?:;|$)/,'일반 그룹 제목은 기존 긴 이름 줄바꿈을 유지한다');
  assert.doesNotMatch(groupTitle,/(?:^|;)\s*(?:display|align-items|min-height)\s*:/,'일반 그룹 제목은 접기 버튼의 배치를 유지한다');
});

test('달러선물 카드는 달러 노출·증거금을 위탁증거금 줄 끝에 붙여 두 줄로 보인다',()=>{
  const data=stockAsset({total:1000}),show=(futures,prices)=>futuresCard(page(data,stockQuotes,'#alloc',{futures,prices}));
  const weights=/<small class="group-target alloc-futures-weights">([^<]*)<\/small>/;
  // 제목 줄 다음은 위탁증거금 줄(p)과 월물·손익 줄(group-sub) 두 개뿐이다.
  const lines=card=>card.split('</a></div>')[1].replace(/<p>[\s\S]*?<\/p>/,'P').replace(/<div class="group-sub">[\s\S]*?<\/span><\/div>/,'SUB').replace(/<\/div><\/section>$/,'').trim().split(/\s+/);
  for(const [name,card,text] of [
    ['시세·증거금 모두 있음',show(futureHoldings,foreignPrices()),'· 달러 노출 564% · 증거금 27.7%'],
    ['시세 대기',show(futureHoldings,null),'· 시세 대기 · 증거금 27.7%'],
    ['증거금률 없음',show({...futureHoldings,marginRateRecord:undefined},foreignPrices()),'· 달러 노출 564%'],
  ]){
    assert.match(card,/<p><b>[^<]*<\/b> · 위탁증거금 <small class="group-target alloc-futures-weights">[^<]*<\/small><\/p>\s*<div class="group-sub"><small class="group-target">/,`${name}: 비율 묶음은 위탁증거금 줄 안, 다음은 바로 월물 줄`);
    assert.equal(card.match(weights)[1],text,name);
    assert.deepEqual(lines(card),['P','SUB'],`${name}: 제목 아래 두 줄`);
  }
  const css=read('css/assets.css').replace(/\/\*[\s\S]*?\*\//g,'');
  const block=[...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([,sel])=>sel.split(',').some(v=>v.trim()==='.alloc-futures-card .alloc-futures-weights'));
  assert.equal(block.length,1,'비율 묶음 규칙');
  const rule=block[0][2];
  assert.match(rule,/(?:^|;)\s*display\s*:\s*inline-block\s*(?:;|$)/,'모자라면 묶음째 다음 줄로');
  assert.match(rule,/(?:^|;)\s*max-width\s*:\s*100%\s*(?:;|$)/,'카드보다 길면 묶음 안에서 줄바꿈');
  assert.match(rule,/(?:^|;)\s*margin-top\s*:\s*0\s*(?:;|$)/,'group-target의 블록 여백을 지운다');
  assert.doesNotMatch(rule,/white-space\s*:\s*nowrap/,'카드 밖으로 넘치지 않게');
  assert.doesNotMatch(css.match(/@media\(max-width:700px\)\{[\s\S]*$/)[0],/alloc-futures-weights/,'폰도 같은 규칙');
});

test('자산 화면에서 1% 미만 증거금률은 합산을 유지하며 같은 경로로 스프레드 경고를 갱신한다',()=>{
  const spread=/스프레드 증거금률일 수 있습니다\. KRX 위탁증거금률을 확인하세요/;
  for(const [rate,shown] of [[0.3,true],[0.99,true],[1,false],[4.89,false]]){
    let h;
    const entered='2026-12-11T08:00:00.000Z';
    const futures=monthlyFixture({...futureHoldings,marginRateRecord:[rate,entered]});
    const html=page(stockAsset(),stockQuotes,'#alloc',{futures,prices:foreignPrices(),capture:v=>h=v});
    const card=profitCard(html), hint=card.match(/<span id="allocFuturesMarginCheck"[^>]*><span>[^<]*/)[0];
    assert.equal(spread.test(hint),shown,rate);
    assert.equal(hint.includes(' hidden'),!shown,rate);
    assert.match(card,/달러선물 포함/);
    assert.match(card,/\+1,110,000원/);
    const refresh=h.interval.at(-1), active=h.node('allocFuturesMarginCheck');
    refresh();
    assert.equal(active.hidden,!shown,rate);
    assert.equal(spread.test(active.querySelector('span').textContent),shown,rate);
  }
});

test('분류 라벨은 앞에 보이는 분류가 있을 때만 18px 간격을 적용한다',()=>{
  const css=read('css/assets.css').replace(/\/\*[\s\S]*?\*\//g,'');
  const normalize=selector=>selector.trim().replace(/\s*([>~+])\s*/g,'$1');
  const gaps=[...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([,selectors,declarations])=>selectors.includes('.alloc-class')
      && selectors.includes('.class-label') && /(?:^|;)\s*margin-top\s*:\s*18px\s*(?:;|$)/.test(declarations))
    .flatMap(([,selectors])=>selectors.split(',').map(normalize));
  assert.deepEqual(gaps,['#allocItems>.alloc-class:not(.hidden)~.alloc-class:not(.hidden)>.class-label']);
  assert.match(css,/\.class-label:first-of-type\s*\{\s*margin-top\s*:\s*0\s*;?\s*\}/);
});

test('실제 자산 배분 렌더의 지수 칸은 자료 도착 후 나타나고 차이 토글은 로컬 UI만 저장한다',()=>{
  const asset=alloc({groups:[{id:'g',classId:'kr',name:'가상 그룹',items:[{id:'it',name:'가상 종목',ticker:'111111',shares:100,averagePrice:15000}]}]});
  const price={stocks:{'111111':{kind:'국내',asOf:'2026-12-11',close:17800}}};
  let h;const initial=page(asset,price,'#alloc',{now:'2026-12-14T00:00:00Z',capture:x=>{h=x;}});
  assert.match(profitCard(initial),/지수 자료 반영 전/);assert.doesNotMatch(profitCard(initial),/alloc-index-pill/);
  const view=h.node('allocView'),button=h.node('test:benchmark'),value=h.node('test:benchmark:value');
  view.querySelector=selector=>selector==='button.alloc-index-pill'&&view.innerHTML.includes('<button class="alloc-index-pill"')?button:null;
  button.querySelector=()=>value;
  vm.runInContext(`sp500Data=cleanSp500Data({symbol:"^SP500TR",currency:"USD",schemaVersion:1,latest:{date:"2026-12-11",close:105},
    yearEnd:[{year:2025,date:"2025-12-31",close:90}],monthEnd:[{ym:"2026-11",date:"2026-11-30",close:100}]});
    ledgerSp500Request.status="success";ledgerGoldRequest.status="failed";ledgerGoldRequest.failed=true;ledgerNasdaqRequest.failed=true;ledgerUsdKrwRequest.status="success";usdKrwData={days:[["2025-12-31",1200],["2026-11-30",1200],["2026-12-11",1200]]};renderAlloc("alloc");`,h.ctx);
  const card=()=>profitCard(view.innerHTML);
  assert.match(card(),/aria-pressed="false" aria-label="S&amp;P 500 수익률 비교" aria-describedby="allocIndexValue"/);
  assert.match(card(),/id="allocIndexValue"[^>]+>S&amp;P 500 이번 달 수익률 \+5.00%/);
  assert.doesNotMatch(card(),/종가|지수 칸을 누르면|<p class="hint/,'지수 설명 문구 없음');
  assert.doesNotMatch(card(),/올해 누적이 더 높은/);
  button.setAttribute("aria-label","S&P 500 수익률 비교");
  assert.match(card(),/class="alloc-index-piece behind"/);
  assert.match(card(),/alloc-index-reserve[^>]*>\+5\.00%</);
  button.onclick();
  assert.equal(h.node('allocIndexValue').textContent,'내 수익률과 S&P 500 차이 −2.20%p, 누르면 지수 수익률 표시');
  assert.equal(button.getAttribute('aria-label'),'S&P 500 수익률 비교');
  assert.equal(value.textContent,'−2.20%p');assert.match(value.className,/profit-loss/);assert.equal(button.getAttribute('aria-pressed'),'true');
  assert.equal(JSON.parse(h.storage.get('etf-planner-assets-ui')).allocIndexGap,true);
  vm.runInContext('renderAlloc("alloc")',h.ctx);
  assert.match(card(),/aria-pressed="true" aria-label="S&amp;P 500 수익률 비교"/);
  assert.match(card(),/id="allocIndexValue"[^>]+>내 수익률과 S&amp;P 500 차이 −2\.20%p/);
  button.onclick();assert.equal(value.textContent,'+5.00%');assert.equal(button.getAttribute('aria-pressed'),'false');
  assert.equal(JSON.parse(h.storage.get('etf-planner-assets-ui')).allocIndexGap,false);
  vm.runInContext('renderAlloc("strategy")',h.ctx);
  assert.doesNotMatch(h.node('strategyView').innerHTML,/alloc-index-pill/);
  asset.allocation.groups[0].items[0].shares=0;
  vm.runInContext('renderAlloc("alloc")',h.ctx);
  assert.doesNotMatch(card(),/alloc-index-pill/);
});

test('자산 배분 지수 칸은 이번 달 누적이 더 높은 지수가 아니라 월별 손익의 대표지수를 쓰고, 대표의 이번 달 값이 없으면 반영 전으로 둔다',()=>{
  const ledger={savedAt:'',years:[{year:2025,accounts:[{name:'가상 계좌'}],months:Array.from({length:12},(_,i)=>({m:i+1,pnl:10000,balances:[1000000]}))}]};
  const asset={...alloc({groups:[{id:'g',classId:'kr',name:'가상 그룹',items:[{id:'it',name:'가상 종목',ticker:'111111',shares:100,averagePrice:15000}]}]}),ledger};
  const before=JSON.stringify(ledger),price={stocks:{'111111':{kind:'국내',asOf:'2026-12-11',close:17800}}};
  let h;page(asset,price,'#alloc',{now:'2026-12-14T00:00:00Z',capture:x=>{h=x;}});
  const load=goldMonth=>vm.runInContext(`sp500Data=cleanSp500Data({symbol:"^SP500TR",currency:"USD",schemaVersion:1,latest:{date:"2026-12-11",close:105},
    yearEnd:[{year:2025,date:"2025-12-31",close:90}],monthEnd:[{ym:"2026-11",date:"2026-11-30",close:100}]});
    goldData=cleanGoldData({symbol:"GLDM",currency:"USD",schemaVersion:1,latest:{date:"2026-12-11",close:101},
    yearEnd:[{year:2025,date:"2025-12-31",close:100}],monthEnd:${goldMonth?'[{ym:"2026-11",date:"2026-11-30",close:100}]':'[]'}});
    ledgerSp500Request.status="success";ledgerGoldRequest.status="success";ledgerNasdaqRequest.failed=true;ledgerUsdKrwRequest.status="success";
    usdKrwData={days:Array.from({length:760},(_,i)=>[new Date(Date.UTC(2024,11,1+i)).toISOString().slice(0,10),1200])};renderAlloc("alloc");`,h.ctx);
  load(true);
  assert.equal(vm.runInContext('ledgerRepresentativeId(new Date(2026,11,14))',h.ctx),'gold','2025년 원화 수익률은 금이 가장 높다');
  const card=()=>profitCard(h.node('allocView').innerHTML);
  assert.match(card(),/aria-label="금 수익률 비교"/,'올해 누적은 S&P 500이 높아도 대표지수 금');
  assert.match(card(),/id="allocIndexValue"[^>]+>금 이번 달 수익률 \+1\.00%/);assert.doesNotMatch(card(),/S&amp;P 500/);
  load(false);
  assert.doesNotMatch(card(),/alloc-index-pill/,'금 11월 말 값이 없으면 S&P 500으로 바꾸지 않는다');assert.match(card(),/지수 자료 반영 전/);
  assert.equal(JSON.stringify(ledger),before,'조회만으로 기록을 바꾸지 않는다');
});

test('환율 대기이면 실제 카드에서 지수 이름·값·트랙만 그리고 클릭을 제공하지 않는다',()=>{
  const asset=alloc({groups:[{id:'g',classId:'us',name:'가상 그룹',items:[{id:'it',name:'가상 달러 종목',ticker:'FAKEA',shares:10,averagePrice:10}]}]});
  const price={stocks:{FAKEA:{kind:'해외',asOf:'2026-12-11',close:13}}};
  let h;page(asset,price,'#alloc',{now:'2026-12-14T00:00:00Z',capture:x=>{h=x;}});
  vm.runInContext(`sp500Data={latest:{date:"2026-12-11",close:105},yearEnd:{},monthEnd:{"2026-11":{date:"2026-11-30",close:100}}};
    ledgerSp500Request.status="success";ledgerGoldRequest.failed=true;ledgerNasdaqRequest.failed=true;ledgerUsdKrwRequest.status="success";usdKrwData={days:[["2025-12-31",1200],["2026-11-30",1200],["2026-12-11",1200]]};renderAlloc("alloc");`,h.ctx);
  const card=profitCard(h.node('allocView').innerHTML);
  assert.match(card,/환율 대기/);
  assert.match(card,/<div class="alloc-index-pill"[^>]*>[\s\S]*?\+5\.00%/);
  assert.doesNotMatch(card,/aria-pressed|alloc-index-piece|alloc-index-zero|지수 칸을 누르면/);
});

test('자산 배분 복귀에서 성공한 옛 지수 자료도 갱신하고, 월별 손익 복귀는 기존 성공 캐시를 재사용한다',async()=>{
  let h;page(alloc(),null,'#alloc',{now:'2026-12-14T00:00:00Z',capture:x=>{h=x;}});
  const {ctx,documentListeners}=h;
  let date,requests=[];
  ctx.fetch=async url=>{
    if(url==="data/nasdaq100-tr.json"||url==="data/usdkrw.json")return {ok:false};
    requests.push(url);
    const format={schemaVersion:1,currency:'USD',symbol:url.includes('gold')?'GLDM':'^SP500TR'};
    return {ok:true,json:async()=>({...format,latest:date&&{date,close:100}})};
  };
  const depart=()=>{for(const handler of documentListeners.visibilitychange)handler();};
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  await vm.runInContext('Promise.all([loadSp500(),loadGold()])',ctx);
  assert.equal(vm.runInContext('sp500Data.latest',ctx),null);
  assert.equal(requests.length,2);
  date='2026-12-11';depart();await settle();
  assert.equal(vm.runInContext('sp500Data.latest.date',ctx),date);
  assert.equal(requests.length,4);
  date='2026-12-14';depart();await settle();
  assert.equal(vm.runInContext('goldData.latest.date',ctx),date);
  assert.equal(requests.length,6);
  vm.runInContext('ui.tab="ledger"',ctx);
  depart();await settle();
  assert.equal(requests.length,6,'월별 손익에서 성공한 자료를 다시 요청하지 않음');
});

test('지수 숫자의 표시와 폭을 미리 잡는 텍스트는 같은 칸과 글자 굵기를 쓴다',()=>{
  const css=read('css/assets.css');
  assert.match(css,/\.alloc-index-numbers\s*\{[^}]*font-weight:700/);
  assert.match(css,/\.alloc-index-numbers>\*\s*\{[^}]*grid-area:1\/1;\s*font-weight:inherit/);
});

test('자산 배분 탭 복귀 요청은 60초를 기다리지 않고 반복 렌더 요청만 제한한다',async()=>{
  let h;page(alloc(),null,'#alloc',{now:'2026-12-14T00:00:00Z',capture:x=>{h=x;}});
  const {ctx}=h;
  let date=null;
  const requests=[];
  ctx.fetch=async url=>{
    if(url==="data/nasdaq100-tr.json"||url==="data/usdkrw.json")return {ok:false};
    requests.push(url);
    return {ok:true,json:async()=>({schemaVersion:1,currency:'USD',symbol:url.includes('gold')?'GLDM':'^SP500TR',latest:date&&{date,close:100}})};
  };
  const code=s=>vm.runInContext(s,ctx), settle=()=>new Promise(resolve=>setImmediate(resolve));
  await code('Promise.all([loadSp500(),loadGold()])');
  assert.equal(requests.length,2);
  assert.equal(code('sp500Data.latest'),null);
  for(const current of ['2026-12-11','2026-12-14']){
    const before=requests.length;date=current;
    code('openTab("ledger");openTab("alloc");openTab("alloc");redrawIdle();');
    await settle();
    assert.equal(requests.length,before+2);
    assert.equal(code('sp500Data.latest.date'),date);
    assert.equal(code('goldData.latest.date'),date);
  }
});

test('지수 버튼을 누르는 중 도착한 응답은 포인터가 끝난 뒤 화면에 반영한다',()=>{
  const asset=alloc({groups:[{id:'g',classId:'kr',name:'가상 그룹',items:[{id:'it',name:'가상 종목',ticker:'111111',shares:100,averagePrice:15000}]}]});
  let h;page(asset,{stocks:{'111111':{kind:'국내',asOf:'2026-12-11',close:17800}}},'#alloc',{now:'2026-12-14T00:00:00Z',capture:x=>{h=x;}});
  const {ctx,node,documentListeners}=h;
  const view=node('allocView'), button=node('index:test-press');
  view.querySelector=selector=>selector==='button.alloc-index-pill'?button:null;
  vm.runInContext(`sp500Data={latest:{date:"2026-12-11",close:105},yearEnd:{},monthEnd:{"2026-11":{date:"2026-11-30",close:100}}};
    ledgerSp500Request.status="success";ledgerGoldRequest.failed=true;ledgerNasdaqRequest.failed=true;ledgerUsdKrwRequest.status="success";usdKrwData={days:[["2025-12-31",1200],["2026-11-30",1200],["2026-12-11",1200],["2026-12-14",1200]]};renderAlloc("alloc");`,ctx);
  const card=()=>profitCard(view.innerHTML);
  const shown=value=>new RegExp(`alloc-index-reserve[^>]*>\\${value}<`);
  assert.match(card(),shown('+5.00%'));
  button.onpointerdown({button:0,isPrimary:true,pointerId:7,preventDefault(){}});
  vm.runInContext('sp500Data.latest={date:"2026-12-14",close:110};redrawIdle();',ctx);
  assert.match(card(),shown('+5.00%'));
  documentListeners.pointercancel.forEach(fn=>fn({type:'pointercancel',pointerId:7,isPrimary:true}));
  assert.match(card(),shown('+10.00%'));
});

test('공개 자료의 옛 형식과 이전 일별 종가는 표시했던 최신 종가를 되돌리지 않는다',async()=>{
  let h;page(alloc(),null,'#alloc',{now:'2026-12-14T00:00:00Z',capture:x=>{h=x;}});
  const {ctx}=h;
  const run=value=>vm.runInContext(value,ctx);
  const raw=(symbol,latest)=>({schemaVersion:1,currency:'USD',symbol,latest,monthEnd:[{ym:'2026-11',date:'2026-11-30',close:100}]});
  let latest={date:'2026-12-14',close:105};
  ctx.fetch=async url=>({ok:true,json:async()=>raw(url.includes('gold')?'GLDM':'^SP500TR',latest)});
  const refresh=()=>run('Promise.all([loadSp500(true),loadGold(true)])');
  await refresh();
  assert.equal(run('sp500Data.latest.close'),105);
  for(const stale of [undefined,{date:'2026-12-11',close:103}]){
    latest=stale;await refresh();assert.equal(run('sp500Data.latest.close'),105);assert.equal(run('goldData.latest.close'),105);
  }
  latest={date:'2026-12-14',close:106};await refresh();assert.equal(run('sp500Data.latest.close'),106);
  latest={date:'2026-12-15',close:108};await refresh();assert.equal(run('goldData.latest.close'),108);
});

test('Space 대기 중 지수 응답은 버튼을 유지하고 영역 밖 터치의 뒤늦은 클릭은 누르지 않는다',()=>{
  const asset=alloc({groups:[{id:'g',classId:'kr',name:'가상 그룹',items:[{id:'it',name:'가상 종목',ticker:'111111',shares:100,averagePrice:15000}]}]});
  let h;page(asset,{stocks:{'111111':{kind:'국내',asOf:'2026-12-11',close:17800}}},'#alloc',{now:'2026-12-14T00:00:00Z',capture:x=>{h=x;}});
  const {ctx,node,documentListeners,storage}=h;
  const view=node('allocView'),button=node('keyed:index-button'),value=node('keyed:value');
  view.querySelector=()=>button;button.querySelector=()=>value;button.contains=el=>el===button;
  ctx.document.elementFromPoint=()=>null;
  vm.runInContext(`sp500Data={latest:{date:"2026-12-11",close:105},yearEnd:{},monthEnd:{"2026-11":{date:"2026-11-30",close:100}}};
    ledgerSp500Request.status="success";ledgerGoldRequest.failed=true;ledgerNasdaqRequest.failed=true;ledgerUsdKrwRequest.status="success";usdKrwData={days:[["2025-12-31",1200],["2026-11-30",1200],["2026-12-11",1200],["2026-12-14",1200]]};renderAlloc("alloc");`,ctx);
  const saved=()=>JSON.parse(storage.get('etf-planner-assets-ui')).allocIndexGap;
  button.onkeydown({key:' ',repeat:false});
  vm.runInContext('sp500Data.latest={date:"2026-12-14",close:110};redrawIdle();',ctx);
  const shown=value=>new RegExp(`alloc-index-reserve[^>]*>\\${value}<`);
  assert.match(profitCard(view.innerHTML),shown('+5.00%'));
  button.onclick({detail:0});
  assert.equal(saved(),true);
  assert.match(profitCard(view.innerHTML),shown('+10.00%'));
  button.onpointerdown({button:0,isPrimary:true,pointerType:'touch',pointerId:7,preventDefault(){}});
  documentListeners.pointerup.forEach(fn=>fn({type:'pointerup',pointerId:7,isPrimary:true,clientX:400,clientY:100}));
  button.onclick({detail:1});
  assert.equal(saved(),true,'늦은 터치 클릭을 취소해도 화면 설정은 그대로');
  button.onclick({detail:0});
  assert.equal(saved(),false,'키보드·보조기기 클릭은 취소 대상이 아님');
});

test('기준 총자산 Escape는 두 탭에서 change 저장을 막고 다음 Enter 저장은 허용한다',()=>{
  for(const tab of ['alloc','strategy']){
    for(const initial of [1000,null]){
      let h;const asset=alloc({total:initial});page(asset,null,'#'+tab,{capture:x=>{h=x;}});
      let saves=0, prevented=0;
      h.store.saveSection=section=>{assert.equal(section,'allocation');saves++;};
      const input=h.node('allocTotal');
      input.parentNode={dataset:{}};
      input.setCustomValidity=msg=>{input.error=msg;};
      input.blur=()=>input.onchange();
      input.value='1430';input.oninput();
      input.onkeydown({key:'Escape',isComposing:true,preventDefault:()=>prevented++});
      assert.equal(input.value,'1430');assert.equal(prevented,0);
      input.onkeydown({key:'Escape',preventDefault:()=>prevented++});
      assert.equal(asset.allocation.total,initial);
      assert.equal(input.value,initial===null?'':'1,000만원');
      assert.equal(input.parentNode.dataset.value,initial===null?'700만원':'1,000만원');
      assert.equal(input.error,'');assert.equal(saves,0);assert.equal(prevented,1);
      input.value='1500';input.onkeydown({key:'Enter',preventDefault:()=>prevented++});
      assert.equal(asset.allocation.total,1500);assert.equal(saves,1);assert.equal(prevented,2);
    }
  }
});

test('두 배분 탭의 합계 입력은 처음 등록하며 저장 가능한 change만 기준을 확정한다',()=>{
  for(const tab of ['alloc','strategy']){
    let h;
    const calls=[];
    page(alloc(),null,'#'+tab,{capture:x=>{h=x;},trackInputDraft:(input,options)=>{if(options?.parse)calls.push({input,...options});}});
    const input=h.node('allocTotal');
    input.parentNode={dataset:{}};
    input.setCustomValidity=()=>{};input.reportValidity=()=>{};
    h.store.saveSection=()=>true;
    assert.equal(calls[0]?.input,input);
    assert.equal(calls[0].parse('10,000,000원'),1000);
    input.value='잘못된 값';input.onchange();
    assert.equal(calls.filter(call=>call.reset).length,0);
    input.value='1200';input.onchange();
    assert.equal(calls.filter(call=>call.reset).length,1);
    assert.equal(h.store.doc.allocation.total,1200);
  }
});

test('총자산의 같은 억·만원·원 표기는 두 탭에서 초안이나 새 저장이 아니고 1원 차이는 유지한다',()=>{
  for(const tab of ['alloc','strategy']){
    const state=alloc({total:10009});
    let h,options,saves=0;
    page(state,null,'#'+tab,{capture:x=>{h=x;},trackInputDraft:(_input,opts)=>{if(opts?.parse)options=opts;}});
    const input=h.node('allocTotal');
    input.parentNode={dataset:{}};input.setCustomValidity=()=>{};
    h.store.saveSection=()=>{saves++;return true;};
    const same=(a,b)=>options.equal(options.parse(a),options.parse(b));
    for(const value of ['1.0009억','100,090,000원','1억 9만원','10,009만원']){
      assert.equal(same(value,'10,009만원'),true,tab+' '+value);
      input.value=value;input.onchange();
      assert.equal(state.allocation.total,10009);
    }
    assert.equal(saves,0);
    assert.equal(same('100,090,001원','1.0009억'),false);
    assert.equal(same('1원',''),false);
    assert.equal(same('0',''),true);
    assert.equal(same('잘못된 값',''),false);
    assert.equal(same('99,999,999,999원','99,999,999,998원'),false);
    input.value='100090001원';input.onchange();
    assert.equal(saves,1);
    assert.equal(state.allocation.total,10009.0001);
  }
});

test('자산 배분·투자구성: 실패한 삭제의 접기를 보존하고 저장 성공 뒤 정리',()=>{
  const data=alloc({classes:classes.slice(),groups:[group('a','us',400)]});
  const {groups,classes:beforeClasses}=data.allocation;
  const keys=['asset.card.group.a','asset.class.us'],key='etf-planner-ui-folds-v1';
  let h;page(data,null,'#alloc',{capture:value=>h=value});
  h.storage.set(key,JSON.stringify(Object.fromEntries(keys.map(k=>[k,true]))));
  data.allocation.groups=[];
  data.allocation.classes=[];
  h.store.localSaveFailed=true;
  h.ctx.renderAlloc('alloc');h.ctx.renderAlloc('strategy');
  for(const k of keys)assert.equal(JSON.parse(h.storage.get(key))[k],true,k);
  Object.assign(data.allocation,{groups,classes:beforeClasses});
  h.ctx.renderAlloc('alloc');h.ctx.renderAlloc('strategy');
  h.store.localSaveFailed=false;
  data.allocation.groups=[];
  data.allocation.classes=[];
  h.ctx.renderAlloc('alloc');h.ctx.renderAlloc('strategy');
  for(const k of keys)assert.equal(Object.hasOwn(JSON.parse(h.storage.get(key)),k),false,k);
});

test('정상 동기화에서 자산 배분 전체가 사라져도 본 적 있는 그룹·분류 접기만 정리',()=>{
  const data=alloc();
  let h;page(data,null,'#alloc',{capture:value=>h=value});
  const key='etf-planner-ui-folds-v1';
  h.storage.set(key,JSON.stringify({'asset.card.group.a':true,'asset.class.us':false,'asset.card.group.unseen':true}));
  vm.runInContext('doc={version:1};renderAlloc()',h.ctx);
  assert.deepEqual(JSON.parse(h.storage.get(key)),{'asset.card.group.unseen':true});
});

function totalPointerPage(tab){
  let h;
  page(alloc(),null,'#'+tab,{queuedTimers:true,capture:x=>{h=x;}});
  h.drain();h.drain();
  const input=h.node('allocTotal');input.id='allocTotal';input.setCustomValidity=()=>{};
  const hint=h.node('allocTotalHint').classList;
  let renders=0,saves=0;
  h.ctx.render=()=>renders++;
  h.store.saveSection=section=>{assert.equal(section,'allocation');saves++;return true;};
  const fire=(type,event={})=>(h.documentListeners[type]??[]).forEach(fn=>fn({type,...event}));
  return {...h,input,hint,fire,renders:()=>renders,saves:()=>saves};
}

test('총자산 포커스 해제는 마우스가 눌린 동안 안내와 다시 그리기를 유지한다',()=>{
  const h=totalPointerPage('alloc');
  vm.runInContext('redrawLater=true',h.ctx);
  h.fire('pointerdown',{isPrimary:true});
  h.fire('focusout',{target:h.input});
  assert.equal(h.hint.contains('hold'),true);
  h.drain();
  assert.equal(h.hint.contains('hold'),true,'mouseup 전에는 타이머가 돌아도 숨기지 않음');
  assert.equal(h.renders(),0);
  h.fire('pointerup',{isPrimary:true});
  assert.equal(h.hint.contains('hold'),true,'click이 발생할 동기 구간');
  h.drain();
  assert.equal(h.hint.contains('hold'),false);
  assert.equal(h.renders(),1);
});

test('터치 pointerup 뒤 포커스 해제도 click까지 총자산 안내를 유지한다',()=>{
  const h=totalPointerPage('strategy');
  h.fire('pointerdown',{isPrimary:true});
  h.fire('pointerup',{isPrimary:true});
  h.fire('focusout',{target:h.input});
  assert.equal(h.hint.contains('hold'),true);
  h.drain();
  assert.equal(h.hint.contains('hold'),false);
  assert.match(read('css/assets.css'),/\.alloc-total-hint\.hold\{display:block\}/);
});

test('두 배분 탭의 총자산 change는 먼저 저장하되 포인터 해제 뒤에 다시 그린다',()=>{
  for(const tab of ['strategy','alloc']){
    const h=totalPointerPage(tab);
    h.fire('pointerdown',{isPrimary:true});
    h.input.value='1200';h.input.onchange();
    assert.equal(h.saves(),1);assert.equal(h.store.doc.allocation.total,1200);
    assert.equal(h.renders(),0,'change 안에서 기존 버튼을 교체하지 않음: '+tab);
    h.drain();assert.equal(h.renders(),0,'pointerup 전 타이머가 돌아도 유지: '+tab);
    h.fire('pointerup',{isPrimary:true});
    assert.equal(h.renders(),0);
    h.drain();assert.equal(h.renders(),1);
  }
});

test('총자산 저장 알림이 늦게 와도 누르고 있는 배분 버튼을 교체하지 않는다',()=>{
  for(const tab of ['strategy','alloc']){
    const h=totalPointerPage(tab);
    h.fire('pointerdown',{isPrimary:true});
    h.input.value='1200';h.input.onchange();
    h.fire('focusout',{target:h.input});
    // blur에서 시작한 기기 저장의 비동기 완료 뒤 assets-start.js가 호출한다.
    h.ctx.redrawIdle();
    h.drain();
    assert.equal(h.renders(),0,'비동기 저장 알림도 click까지 대기: '+tab);
    assert.equal(h.hint.contains('hold'),true);
    h.fire('pointerup',{isPrimary:true});
    h.drain();
    assert.ok(h.renders()>0);
    assert.equal(h.hint.contains('hold'),false);
  }
});
