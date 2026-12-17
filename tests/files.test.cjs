const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const refsOf = text => [...text.matchAll(/(?:href|src)="((?:css|js)\/[^"?]+)\?v=(\d+)"/g)];
const refs = refsOf(html);
const scripts = refs.map(r => r[1]).filter(f => f.startsWith('js/'));
// 자산 현황 페이지(assets.html)는 theme.js·app.css를 같이 쓰고 자기 css·js를 따로 불러온다
const assetRefs = refsOf(fs.readFileSync(path.join(root, 'assets.html'), 'utf8'));
const assetScripts = assetRefs.map(r => r[1]).filter(f => f.startsWith('js/'));
const valuationHtml = fs.readFileSync(path.join(root, 'valuation.html'), 'utf8');
const valuationRefs = refsOf(valuationHtml);
const valuationScripts = valuationRefs.map(r => r[1]).filter(f => f.startsWith('js/'));

test('index.html이 css·js 파일을 빠짐없이 같은 버전(?v=)으로 불러온다', () => {
  assert.equal(new Set([...refs, ...assetRefs, ...valuationRefs].map(r => r[2])).size, 1, '세 HTML의 모든 ?v= 숫자가 같아야 한다');
  for (const [, f] of [...refs, ...assetRefs, ...valuationRefs]) assert.ok(fs.existsSync(path.join(root, f)), `${f} 파일이 없다`);
  const onDisk = ['css', 'js'].flatMap(d => fs.readdirSync(path.join(root, d)).map(f => `${d}/${f}`));
  assert.deepEqual([...new Set([...refs, ...assetRefs, ...valuationRefs].map(r => r[1]))].sort(), onDisk.sort(), '세 HTML에서 불러오지 않는 파일이 있다');
  assert.deepEqual(scripts.slice(-4),['js/split-adjust.js','js/split-dialog.js','js/split-notices.js','js/start.js'],'액면분할 계산·창·대기 안내를 초기화 전에 순서대로 불러온다');
  assert.deepEqual(assetScripts, ['js/theme.js', 'js/repo-security.js', 'js/gold-estimate.js', 'js/money-input.js', 'js/ui-folds.js', 'js/ma-ladder.js', 'js/prices.js', 'js/futures-holdings.js', 'js/split-auto.js', 'js/data-validation.js', 'js/assets-calc.js', 'js/price-collection.js', 'js/page-leave.js', 'js/trade-storage.js', 'js/records-sync.js', 'js/linked-records.js', 'js/split-adjust.js', 'js/purchase-history.js', 'js/assets-store.js', 'js/alloc-link.js', 'js/member-link.js', 'js/stock-names.js', 'js/ledger-benchmark.js', 'js/assets.js', 'js/assets-ledger.js', 'js/assets-savings.js', 'js/assets-installments.js', 'js/split-notices.js', 'js/assets-start.js'], 'assets.html은 감지 검증·공유 수집을 assets-store보다 먼저, 삭제 공통 함수를 assets보다 먼저, 종목 이름을 대기 안내보다 먼저, 첫 화면은 마지막에 불러온다');
  assert.ok(assetRefs.some(r => r[1] === 'css/app.css'), 'assets.html도 공통 토큰(css/app.css)을 불러야 한다');
  assert.equal(scripts[0], 'js/theme.js', '화면 모드(theme.js)는 head에서 가장 먼저 불러야 첫 화면 색이 맞는다');
  assert.deepEqual(scripts.slice(5, 17), ['js/ma-ladder.js', 'js/split-auto.js', 'js/data-validation.js', 'js/trade-storage.js', 'js/records-sync.js', 'js/linked-records.js', 'js/futures-holdings.js', 'js/core.js', 'js/price-collection.js', 'js/page-leave.js', 'js/price-chart.js', 'js/sync.js'], '감지·차트 검증, 공유 수집, 페이지 이동 대기를 sync보다 먼저 불러와야 한다');
  assert.deepEqual(scripts.slice(scripts.indexOf('js/purchases.js') - 1, scripts.indexOf('js/purchases.js') + 1), ['js/price-chart-view.js', 'js/purchases.js'], '차트 렌더러는 분할매수보다 먼저 불러와야 한다');
  assert.ok(scripts.indexOf('js/gold-estimate.js') < scripts.indexOf('js/sync.js'));
  assert.equal(scripts.at(-1), 'js/start.js', '초기화(start.js)는 모든 파일 다음에 실행한다');
  assert.deepEqual(valuationScripts, ['js/theme.js', 'js/repo-security.js', 'js/gold-estimate.js', 'js/money-input.js', 'js/ui-folds.js', 'js/page-leave.js', 'js/valuation.js', 'js/currency-pressure.js'], '시나리오 계산·통화강도는 시나리오에만 불러온다');
  const valuation = fs.readFileSync(path.join(root, 'valuation.html'), 'utf8');
  assert.deepEqual([...valuation.matchAll(/src="js\/theme\.js\?v=(\d+)"/g)].map(r => r[1]), [refs[0][2]], 'valuation.html도 같은 버전의 theme.js를 한 번 불러야 한다');
});

test('세 화면은 page-leave.js를 한 번씩 등록자보다 먼저 불러온다',()=>{
  for(const list of [scripts,assetScripts,valuationScripts]){
    assert.equal(list.filter(f=>f==='js/page-leave.js').length,1);
    for(const consumer of ['js/sync.js','js/assets-store.js','js/valuation.js','js/alerts.js'])if(list.includes(consumer))
      assert.ok(list.indexOf('js/page-leave.js')<list.indexOf(consumer),consumer);
  }
  assert.ok(scripts.indexOf('js/alerts.js')<scripts.indexOf('js/alert-history.js'),'공통 알림 삭제 대기를 쓰는 alert-history.js는 alerts.js 뒤에 불러야 한다');
  for(const list of [refs,assetRefs,valuationRefs])
    assert.equal(list.filter(r=>r[1]==='css/page-leave.css').length,1,'세 화면에서 같은 동기화 대기 표시를 쓴다');
});

test('세 화면은 css/safe-area.css를 한 번씩 불러온다', () => {
  for (const [name, list] of [['index.html', refs], ['assets.html', assetRefs], ['valuation.html', valuationRefs]])
    assert.equal(list.filter(r => r[1] === 'css/safe-area.css').length, 1, `${name}: 상단 여백 전환 스타일은 한 번 불러야 한다`);
});

test('push-sw.js의 importScripts는 세 HTML과 같은 버전(?v=)으로 불러온다', () => {
  const worker = fs.readFileSync(path.join(root, 'push-sw.js'), 'utf8');
  const workerRefs = [...worker.matchAll(/\bimportScripts\s*\(([^)]*)\)/g)]
    .flatMap(([, args]) => [...args.matchAll(/["'](js\/[^"'?]+)\?v=(\d+)["']/g)]);
  assert.ok(workerRefs.length > 0, 'push-sw.js의 importScripts에 버전이 지정된 공유 js 파일이 있어야 한다');
  const versions = [...new Set([...refs, ...assetRefs, ...valuationRefs].map(r => r[2]))];
  for (const [, file, version] of workerRefs)
    assert.deepEqual(versions, [version], `${file}의 ?v=는 세 HTML의 모든 로컬 참조와 같아야 한다`);
});

test('분할매수·분할매도·재매수 계획 창은 같은 종목 검색(item-search.js)을 쓴다', () => {
  for (const f of ['js/purchases.js', 'js/plans.js', 'js/rebuy.js']) {
    assert.ok(scripts.indexOf('js/item-search.js') >= 0 && scripts.indexOf('js/item-search.js') < scripts.indexOf(f), `item-search.js를 ${f}보다 먼저 불러야 한다`);
    assert.match(fs.readFileSync(path.join(root, f), 'utf8'), /itemSearch\.create\(/, `${f}는 공통 검색 칸을 만든다`);
  }
  for (const [dialog, host] of [['purchaseDialog', 'purchaseItemSearch'], ['planDialog', 'planItemSearch'], ['rebuyDialog', 'rebuyItemSearch']]) {
    const body = html.slice(html.indexOf(`<dialog id="${dialog}"`), html.indexOf('</dialog>', html.indexOf(`<dialog id="${dialog}"`)));
    assert.match(body, new RegExp(`<div class="item-search" id="${host}"></div>`), `${dialog}에 검색 칸 자리가 있다`);
  }
  assert.doesNotMatch(html, /type="search"|class="purchase-pick"|id="planAllocTicker"|<select name="holding"/, '검색 입력·목록은 index.html에 따로 두지 않는다');
});

test('js 파일을 차례로 이어도 문법 오류·겹치는 맨 위 이름이 없다', () => {
  // 일반 <script>는 맨 위 이름을 함께 쓰므로, 이어 붙여 한 번에 해석하면 겹치는 const·let이 오류로 드러난다.
  for (const list of [scripts, assetScripts, valuationScripts])
    assert.doesNotThrow(() => new vm.Script(list.map(f => fs.readFileSync(path.join(root, f), 'utf8')).join('\n;\n')));
  for (const list of [scripts, assetScripts, valuationScripts]) {
    assert.equal(list.filter(f => f === 'js/money-input.js').length, 1, '금액 처리기는 한 번만 불러온다');
    for (const consumer of ['js/assets.js', 'js/valuation.js', 'js/plans.js', 'js/purchases.js', 'js/futures.js', 'js/futures-plan.js', 'js/futures-rebuy.js', 'js/rebuy.js']) if (list.includes(consumer))
      assert.ok(list.indexOf('js/money-input.js') < list.indexOf(consumer), `${consumer}보다 금액 처리기를 먼저 불러온다`);
  }
});

test('theme.js만 CSS보다 먼저 바로 실행하고 나머지 script는 defer로 한꺼번에 받는다', () => {
  // CSP meta가 있으면 Chromium(크롬·삼성 인터넷)은 뒤쪽 파일을 미리 받지 않아, 일반 script는 앞 파일을 실행한 뒤에야 다음을 요청한다.
  // defer는 문서 읽기를 멈추지 않아 모두 바로 요청하고, 실행은 문서를 다 읽은 뒤 태그 순서대로 한다(head의 defer가 먼저).
  // theme.js는 첫 화면 색 때문에 바로 실행한다. 일반 script는 앞의 CSS(외부 글꼴 포함)를 다 받아야 실행되므로 CSS보다 앞에 둔다.
  for (const name of ['index.html', 'assets.html', 'valuation.html']) {
    const text = fs.readFileSync(path.join(root, name), 'utf8'), [first, ...rest] = [...text.matchAll(/<script\b[^>]*>/g)];
    assert.match(first[0], /^<script src="js\/theme\.js\?v=\d+">$/, `${name}: 첫 script는 defer 없는 theme.js`);
    assert.ok(first.index < text.indexOf('</head>') && !text.slice(0, first.index).includes('rel="stylesheet"'), `${name}: theme.js는 head에서 CSS보다 먼저 와야 글꼴 CSS를 기다리지 않는다`);
    assert.ok(rest.length && rest.every(m => /^<script src="js\/[^"]+" defer>$/.test(m[0])), `${name}: theme.js 밖의 script는 모두 defer 파일이어야 한다`);
  }
});

test('토큰을 쓰는 세 페이지는 같은 보안 정책(CSP)을 맨 앞에 두고 이 사이트 script 파일만 허용한다', () => {
  const policies = [];
  for (const name of ['index.html', 'assets.html', 'valuation.html']) {
    const text = fs.readFileSync(path.join(root, name), 'utf8');
    const metas = [...text.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/g)];
    assert.equal(metas.length, 1, `${name}에 CSP meta가 하나 있어야 한다`);
    const head = text.slice(text.indexOf('<head>'), metas[0].index);
    assert.doesNotMatch(head, /<script|<link|<style/, `${name}의 CSP는 script·link·style보다 먼저 와야 적용된다`);
    const policy = Object.fromEntries(metas[0][1].split(';').map(s => s.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
    assert.doesNotMatch(text, /<script(?![^>]*\ssrc=)[^>]*>/, `${name}: 인라인 script는 CSP에 막힌다(초기화는 js 파일로)`);
    assert.deepEqual(policy['script-src'], ["'self'"], `${name}: 이 사이트의 script 파일만 허용한다(해시·외부 script 금지)`);
    assert.deepEqual(policy['default-src'], ["'none'"]);
    assert.deepEqual(policy['connect-src'], ["'self'", 'https://api.github.com', 'blob:'], '네트워크는 이 사이트·GitHub API만, 백업은 메모리 blob만 읽는다');
    assert.deepEqual(policy['img-src'], ["'self'", 'data:'], 'CSS·주입 이미지로 외부 주소에 값을 보내지 못하게 한다');
    for (const k of ['base-uri', 'object-src']) assert.ok(policy[k], `${name}: ${k} 필요`);
    assert.doesNotMatch(text, /\son[a-z]+="/, `${name}: 인라인 이벤트 속성은 CSP에 막힌다`);
    policies.push(metas[0][1]);
  }
  assert.equal(new Set(policies).size, 1, '세 페이지의 정책이 같다');
});

test('달러선물·시나리오의 음수 가능 칸은 \'-\'·\'.\' 키가 있는 키패드(inputmode=numeric)를 쓴다', () => {
  // 삼성 키보드는 inputmode=decimal·type=number 키패드에 '-' 키가 없다. 자산 현황 칸은 ledger-benchmark·savings-ui 테스트가 확인한다.
  const futures = fs.readFileSync(path.join(root, 'js/futures.js'), 'utf8');
  for (const id of ['fpnl', 'frollSpread']) assert.match(futures, new RegExp(`<input id="${id}" type="text" inputmode="numeric" autocomplete="off" data-money data-money-step="any" value=`), id);
  const china = valuationHtml.match(/<input id="chinaFx" type="text" inputmode="numeric" autocomplete="off" pattern="([^"]+)" value="0">/);
  assert.ok(china, '위안화 연 변화');
  // 범위(−15~15%)와 0.5 단위는 pattern이 checkValidity로 검사한다(브라우저는 v 플래그로 전체 일치).
  const pattern = new RegExp(`^(?:${china[1]})$`, 'v');
  for (const v of ['0', '-15', '15', '-0.5', '3.5', '14.50', '-7']) assert.ok(pattern.test(v), v);
  for (const v of ['-', '15.5', '-16', '0.3', 'abc', '1,5', '+1']) assert.ok(!pattern.test(v), v);
});
