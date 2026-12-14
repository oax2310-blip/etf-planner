const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const pages = ['index.html', 'assets.html', 'valuation.html'];
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const manifest = JSON.parse(read('manifest.webmanifest'));
// 파일 바이트가 달라지면 주소도 자동 테스트에서 요구하는 값으로 달라져야 한다.
const versioned = file => `${file}?v=${createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex').slice(0, 12)}`;
const tags = (html, tag) => [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'g'))]
  .map(([text]) => Object.fromEntries([...text.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value])));

test('홈 화면 앱은 전체화면으로 열고 미지원 환경에서는 독립 창으로 대체하며 특정 탭·종목을 시작 주소에 고정하지 않는다', () => {
  assert.equal(manifest.display, 'fullscreen');
  assert.ok(!manifest.display_override || manifest.display_override[0] === 'fullscreen', 'display_override로 전체화면 요청을 다른 모드로 덮어쓰지 않음');
  assert.equal(manifest.theme_color, '#f5f6f8', '기본 밝은 본문과 폴백 상태바 요청 색 일치');
  assert.ok(manifest.name && manifest.short_name);
  assert.equal(manifest.lang, 'ko');
  for (const key of ['start_url', 'scope']) {
    assert.equal(typeof manifest[key], 'string', key);
    assert.ok(manifest[key], key);
  }
  const base = new URL('https://example.test/etf-planner/manifest.webmanifest');
  const start = new URL(manifest.start_url, base);
  assert.equal(start.href, 'https://example.test/etf-planner/');
  assert.equal(start.search, '');
  assert.equal(start.hash, '');
});

test('앱 ID는 프로젝트 시작 주소를 쓰며 같은 출처의 다른 Pages 앱과 겹치지 않는다', () => {
  const href = tags(read(pages[0]), 'link').find(tag => tag.rel === 'manifest').href;
  for (const prefix of ['/etf-planner/', '/preview/etf-planner/']) {
    const base = new URL(href, `https://example.test${prefix}`);
    const start = new URL(manifest.start_url, base);
    // 명시한 id는 manifest 폴더가 아닌 출처 루트에 상대적이다. 생략하면 start_url이 ID다.
    const identity = manifest.id === undefined ? start : new URL(manifest.id, start.origin);
    assert.equal(identity.href, `https://example.test${prefix}`);
    assert.equal(start.href, identity.href);
    assert.equal(new URL(manifest.scope, base).href, identity.href);
  }
});

test('프로젝트 하위 경로에서도 세 화면·알림 링크는 앱 안에, 이웃 사이트는 밖에 두고 전체화면 상단 이동 링크를 연결한다', () => {
  const headerLinks = name => {
    const html = read(name), start = html.indexOf('<header class="top"');
    assert.ok(start >= 0, `${name}: <header class="top"> 필요`);
    return tags(html.slice(start, html.indexOf('</header>', start)), 'a').map(tag => tag.href).filter(Boolean);
  };
  const linkMap = Object.fromEntries(pages.map(name => [name, headerLinks(name)]));
  assert.ok(linkMap['index.html'].includes('assets.html'), '플래너 상단에서 자산 화면 이동 링크 유지');
  assert.ok(linkMap['index.html'].includes('valuation.html'), '플래너 상단에서 시나리오 이동 링크 유지');
  assert.ok(linkMap['assets.html'].includes('index.html'), '자산 화면 상단에서 플래너 복귀 링크 유지');
  assert.ok(linkMap['valuation.html'].includes('index.html'), '시나리오 상단에서 플래너 복귀 링크 유지');
  for (const prefix of ['/etf-planner/', '/preview/etf-planner/']) {
    const base = new URL(`https://example.test${prefix}manifest.webmanifest`);
    const scope = new URL(manifest.scope, base);
    const inside = href => {
      const url = new URL(href, base);
      return url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
    };
    assert.equal(scope.href, `https://example.test${prefix}`);
    for (const href of ['./', ...pages, 'index.html#alert?ticker=TEST', 'index.html?split=TEST%3A2026-11-01%3A1%3A3', 'assets.html#allocation'])
      assert.ok(inside(href), href);
    for (const href of ['../other-site/', '/', 'https://outside.test/etf-planner/'])
      assert.equal(inside(href), false, href);
    assert.equal(new URL(manifest.start_url, base).href, scope.href);
  }
});

test('세 화면 모두 CSP가 허용한 같은 설치 정보를 읽고 iOS 앱 모드를 제공한다', () => {
  for (const name of pages) {
    const html = read(name), links = tags(html, 'link'), metas = tags(html, 'meta');
    const manifestLinks = links.filter(tag => tag.rel === 'manifest');
    assert.equal(manifestLinks.length, 1, name);
    assert.equal(manifestLinks[0].href, versioned('manifest.webmanifest'), `${name}: 매니페스트 내용과 주소 버전 일치`);
    const policy = Object.fromEntries(metas.find(tag => tag['http-equiv'] === 'Content-Security-Policy').content
      .split(';').map(s => s.trim().split(/\s+/)).map(([key, ...values]) => [key, values]));
    assert.deepEqual(policy['manifest-src'], ["'self'"], `${name}: 기본 차단 CSP에서 설치 정보만 같은 출처로 허용`);
    for (const key of ['mobile-web-app-capable', 'apple-mobile-web-app-capable'])
      assert.deepEqual(metas.filter(tag => tag.name === key).map(tag => tag.content), ['yes'], `${name}: ${key}`);
    assert.deepEqual(metas.filter(tag => tag.name === 'apple-mobile-web-app-title').map(tag => tag.content), [manifest.name], name);
    assert.deepEqual(metas.filter(tag => tag.name === 'apple-mobile-web-app-status-bar-style').map(tag => tag.content), ['default'], `${name}: 상태 막대와 본문이 겹치지 않음`);
    assert.deepEqual(links.filter(tag => tag.rel === 'apple-touch-icon').map(tag => [tag.href, tag.sizes]), [['icons/apple-touch-icon.png', '180x180']], name);
  }
});

test('세 화면의 탭 아이콘 주소는 같은 SVG 내용 버전을 읽는다', () => {
  // 탭 아이콘은 설치 앱의 매니페스트 아이콘과 별개다.
  for (const name of pages) {
    const icons = tags(read(name), 'link').filter(tag => tag.rel === 'icon');
    assert.equal(icons.length, 1, name);
    assert.equal(icons[0].type, 'image/svg+xml', name);
    assert.equal(icons[0].href, versioned('push-icon.svg'), name);
  }
});

for (const name of pages) test(`안전 영역: ${name}은 카메라 영역까지 viewport를 확장한다`, () => {
  const viewport = tags(read(name), 'meta').filter(tag => tag.name === 'viewport');
  assert.equal(viewport.length, 1, name);
  assert.match(viewport[0].content, /(?:^|,)\s*viewport-fit\s*=\s*cover\s*(?:,|$)/, name);
});

const { cssRule } = require('./helpers/css-rule.cjs');
const inset = edge => `env(safe-area-inset-${edge},0px)`;
const installedPlannerMedia = ['standalone', 'fullscreen'].map(mode =>
  `screen and (max-width:700px) and (hover:none) and (pointer:coarse) and (display-mode:${mode})`).join(',');

test('설치된 터치 플래너의 상단바 전체는 문서와 함께 사라지고 맨 위에서 돌아온다', () => {
  assert.ok((tags(read('index.html'), 'body')[0].class || '').split(/\s+/).includes('planner-page'));
  for (const page of ['assets.html', 'valuation.html'])
    assert.ok(!tags(read(page), 'body')[0].class?.split(/\s+/).includes('planner-page'), page);
  const bar = cssRule('css/app.css', '.planner-page>.top', `@media ${installedPlannerMedia}`);
  assert.equal(bar.position, 'relative', '설치 플래너에서는 탭까지 문서와 함께 스크롤');
  assert.equal(bar.top, '0', '문서 맨 위에서는 접히지 않은 상단바 전체 표시');
  assert.equal(cssRule('css/app.css', '.top').position, 'sticky', '일반 브라우저·PC의 기존 배치 유지');
});

test('설치 플래너의 상단바는 본문 배경을 불투명하게 써서 상태바 요청 색과 맞춘다', () => {
  const bar = cssRule('css/app.css', '.planner-page>.top', `@media ${installedPlannerMedia}`);
  assert.equal(bar.background, 'var(--bg)');
  assert.equal(bar['backdrop-filter'], 'none');
  assert.equal(bar['-webkit-backdrop-filter'], 'none');
});

test('초기 상태바 요청 색은 세 페이지의 밝은·어두운 본문 배경과 같고 fallback 태그·설치 기본 색도 맞춘다', () => {
  for (const page of pages) {
    const css = page === 'valuation.html' ? 'css/valuation.css' : 'css/app.css';
    const colors = tags(read(page), 'meta').filter(meta => meta.name === 'theme-color');
    const light = cssRule(css, ':root')['--bg'];
    const dark = cssRule(css, ':root[data-theme=dark]', '@media screen')['--bg'];
    assert.equal(colors.find(meta => meta.media === '(prefers-color-scheme: light)')?.content, light, `${page}: light`);
    assert.equal(colors.find(meta => meta.media === '(prefers-color-scheme: dark)')?.content, dark, `${page}: dark`);
    const fallbackIndex = colors.findIndex(meta => !meta.media);
    assert.ok(fallbackIndex > colors.findIndex(meta => meta.media === '(prefers-color-scheme: dark)'), `${page}: media 조건 뒤 fallback theme-color`);
    assert.equal(colors[fallbackIndex]?.content, light, `${page}: fallback theme-color`);
    assert.equal(manifest.theme_color, light);
  }
});

const dialogInset = ['top', 'right', 'bottom', 'left'].map(inset).join('');
const dialogWidth = `calc(100%-6px-2em-${inset('left')}-${inset('right')})`;
const safeAreaRules = [
  ['플래너 기본 헤더 위 여백', 'css/app.css', '.top', '', 'padding', value => { assert.equal(cssRule('css/app.css', '.top')['--top-pad'], '11px'); assert.ok(value?.startsWith(`calc(var(--top-pad)+${inset('top')})`)); }],
  ['플래너 모바일 헤더 위 여백', 'css/app.css', '.top', '@media(max-width:700px)', 'padding', value => { assert.equal(cssRule('css/app.css', '.top', '@media(max-width:700px)')['--top-pad'], '10px'); assert.ok(value?.startsWith(`calc(var(--top-pad)+${inset('top')})`)); }],
  ['플래너 모바일 접힌 탭 위치', 'css/app.css', '.top', '@media(max-width:700px)', 'top', 'calc(-1*var(--tuck,40px))'],
  ['플래너 입력 창 위치', 'css/app.css', 'dialog', '', 'inset', dialogInset],
  ['플래너 입력 창 폭', 'css/app.css', 'dialog', '', 'max-width', dialogWidth],
  ['시나리오 탐색 줄 위 여백', 'css/valuation.css', '.nav', '', 'padding-top', inset('top')],
  ['시나리오 기본 절 이동 여백', 'css/valuation.css', 'section', '', 'scroll-margin-top', `calc(68px+${inset('top')})`],
  ['시나리오 모바일 절 이동 여백', 'css/valuation.css', 'section', '@media(max-width:760px)', 'scroll-margin-top', `calc(57px+${inset('top')})`],
  ['시나리오 모바일 요약 줄 위치', 'css/valuation.css', '.mobile-valuation', '@media(max-width:760px)', 'top', `calc(48px+${inset('top')})`],
  ['시나리오 입력 창 위치', 'css/valuation.css', '.saves-dialog', '', 'inset', dialogInset],
  ['시나리오 입력 창 높이', 'css/valuation.css', '.saves-dialog', '', 'max-height', `calc(100dvh-32px-${inset('top')}-${inset('bottom')})`],
  ['시나리오 입력 창 폭', 'css/valuation.css', '.saves-dialog', '', 'max-width', dialogWidth],
];
for (const [name, file, selector, media, property, expected] of safeAreaRules) test(`안전 영역: ${name}`, () => {
  const value = cssRule(file, selector, media)[property];
  if (typeof expected === 'function') expected(value);
  else assert.equal(value, expected, `${file}: ${selector} ${property}`);
});
test('안전 영역: 접힌 헤더 덮개가 카메라 영역을 배경으로 가린다', () => {
  const cover = cssRule('css/app.css', 'body::before', '@media screen');
  assert.equal(cover.content, '""');
  assert.equal(cover.position, 'fixed');
  assert.equal(cover.inset, '00auto');
  assert.equal(cover.height, inset('top'));
  assert.equal(cover.background, 'var(--bg)');
  assert.ok(Number(cover['z-index']) > Number(cssRule('css/app.css', '.top')['z-index']));
});

test('자산 모달 동안 html·body 배경 스크롤을 막고 창 내부 스크롤은 유지한다', () => {
  const lock = cssRule('css/assets.css', 'html:has(body.assets-page dialog:modal),body.assets-page:has(dialog:modal)');
  assert.equal(lock.overflow, 'hidden', '문서 루트·body의 터치와 휠 스크롤을 함께 막음');
  assert.equal(lock['overscroll-behavior'], 'none');
  assert.equal(cssRule('css/assets.css', '.assets-page dialog')['overscroll-behavior'], 'contain', '창 가장자리에서 배경으로 스크롤 전달 차단');
});

for (const [selector, transition] of [
  ['.top,.nav', 'padding-top.24sease-out'],
  ['body::before', 'height.24sease-out'],
  ['.side,.mobile-valuation', 'top.24sease-out'],
]) test(`안전 영역 전환: ${selector}는 screen·no-preference 조건에서 0.24초 전환을 선언한다`, () => {
  assert.equal(cssRule('css/safe-area.css', selector, '@media screen and (prefers-reduced-motion:no-preference)').transition, transition);
});

// core.js 전체를 실행해 초기 호출과 실제 이벤트 등록을 함께 확인한다. 금융 계산은 이 배치 검사에서 호출하지 않는다.
function layoutHarness(initial = {}) {
  const layout = {offsetTop:56, paddingTop:'10px', basePad:'10px', wide:false, visible:true, sideTop:'84px', rectTop:100, ...initial};
  const listeners = new Map(), frames = new Map();
  let frameId = 0;
  const style = () => {
    const values = new Map();
    return {setProperty:(key, value) => values.set(key, String(value)), getPropertyValue:key => values.get(key) ?? ''};
  };
  const tabs = {get offsetTop() { return layout.offsetTop; }};
  const bar = {style:style(), querySelector:() => tabs};
  const side = {style:style(), matches:selector => selector === '.layout>.side',
    getClientRects:() => layout.visible ? [{}] : [], getBoundingClientRect:() => ({top:layout.rectTop})};
  const context = vm.createContext({
    MA_LINES:[], ensureFutureMovingLines() {}, localStorage:{getItem:() => null},
    document:{querySelector:() => bar, querySelectorAll:selector => selector === '.layout>.side' ? [side] : []},
    getComputedStyle:element => element === bar
      ? {paddingTop:layout.paddingTop, getPropertyValue:key => key === '--top-pad' ? layout.basePad : ''}
      : {top:layout.sideTop},
    matchMedia:query => { assert.equal(query, '(min-width:1001px)'); return {get matches() { return layout.wide; }}; },
    addEventListener:(name, handler) => { if (!listeners.has(name)) listeners.set(name, []); listeners.get(name).push(handler); },
    requestAnimationFrame:handler => { const id = ++frameId; frames.set(id, handler); return id; },
  });
  vm.runInContext(read('js/futures-holdings.js'), context);
  vm.runInContext(read('js/core.js'), context, {filename:'js/core.js'});
  return {layout, bar, side, frames,
    emit:(name, event = {}) => (listeners.get(name) || []).forEach(handler => handler(event)),
    flush:() => { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(handler => handler()); },
  };
}

test('fitTop 초기 실행은 안전 여백만 빼서 접는 높이를 정한다', () => {
  for (const initial of [{}, {offsetTop:84, paddingTop:'38px'}])
    assert.equal(layoutHarness(initial).bar.style.getPropertyValue('--tuck'), '48px');
  assert.equal(layoutHarness({offsetTop:4}).bar.style.getPropertyValue('--tuck'), '0px', '음수 접힘 높이는 0으로 제한');
});

test('fitTop resize는 바뀐 탭 위치와 안전 여백을 다시 측정한다', () => {
  const h = layoutHarness();
  Object.assign(h.layout, {offsetTop:96, paddingTop:'38px'});
  h.emit('resize');
  assert.equal(h.bar.style.getPropertyValue('--tuck'), '60px', '줄 높이가 달라지면 접는 높이도 갱신');
  h.layout.offsetTop = 84;
  h.emit('resize');
  assert.equal(h.bar.style.getPropertyValue('--tuck'), '48px', '28px 안전 여백은 접는 높이에 포함하지 않음');
});

test('fitTop 전환 중 resize도 반올림된 탭 위치에서 정수 접힘 높이를 유지한다', () => {
  const h = layoutHarness();
  Object.assign(h.layout, {offsetTop:68, paddingTop:'21.6455px'});
  h.emit('resize');
  assert.equal(h.bar.style.getPropertyValue('--tuck'), '48px');
});

for (const propertyName of ['padding-top', 'top']) test(`fitSide는 ${propertyName} 전환 완료 뒤 다음 프레임에서 목록 높이 기준을 갱신한다`, () => {
  const h = layoutHarness({wide:true});
  h.emit('resize'); h.flush();
  assert.equal(h.side.style.getPropertyValue('--side-top'), '100px');
  Object.assign(h.layout, {rectTop:128, sideTop:'112px'});
  const event = {target:propertyName === 'padding-top' ? h.bar : h.side, propertyName};
  h.emit('transitionend', event); h.emit('transitionend', event);
  assert.equal(h.side.style.getPropertyValue('--side-top'), '100px', '측정은 다음 프레임까지 미룸');
  assert.equal(h.frames.size, 1, '겹친 완료 이벤트는 한 프레임에 한 번 측정');
  h.flush();
  assert.equal(h.side.style.getPropertyValue('--side-top'), '128px', '전환 후 실제 목록 시작 위치 반영');
  h.layout.rectTop = 80;
  h.emit('transitionend', event); h.flush();
  assert.equal(h.side.style.getPropertyValue('--side-top'), '112px', '붙은 위치보다 위로 계산하지 않음');
});

test('fitSide는 좁은 화면·숨겨진 목록과 관련 없는 전환에서 높이 기준을 쓰지 않는다', () => {
  for (const initial of [{wide:false}, {wide:true, visible:false}]) {
    const h = layoutHarness(initial);
    h.emit('transitionend', {target:h.bar, propertyName:'padding-top'}); h.flush();
    assert.equal(h.side.style.getPropertyValue('--side-top'), '');
  }
  const h = layoutHarness({wide:true});
  h.emit('transitionend', {target:h.bar, propertyName:'opacity'});
  assert.equal(h.frames.size, 0);
});

// 확장자·선언 크기만 맞고 실제 PNG가 없거나 잘린 경우도 잡는다. 외부 이미지 라이브러리를 쓰지 않는다.
function readPng(file) {
  assert.match(file, /^icons\/[\w-]+\.png$/);
  return parsePng(fs.readFileSync(path.join(root, file)), file);
}
function parsePng(data, file) {
  assert.equal(data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', file);
  assert.equal(data.toString('ascii', 12, 16), 'IHDR', file);
  const compressed = [];
  let end = false;
  for (let pos = 8; pos < data.length;) {
    assert.ok(pos + 12 <= data.length, `${file}: 잘린 PNG 청크`);
    const size = data.readUInt32BE(pos), type = data.toString('ascii', pos + 4, pos + 8);
    const payloadEnd = pos + 8 + size;
    assert.ok(payloadEnd + 4 <= data.length, `${file}: 잘린 ${type}`);
    assert.equal(zlib.crc32(data.subarray(pos + 4, payloadEnd)), data.readUInt32BE(payloadEnd), `${file}: ${type} CRC`);
    if (type === 'IDAT') compressed.push(data.subarray(pos + 8, payloadEnd));
    pos = payloadEnd + 4;
    if (type === 'IEND') { end = true; assert.equal(pos, data.length); }
  }
  assert.ok(end, `${file}: IEND`);
  const raw = zlib.inflateSync(Buffer.concat(compressed));
  assert.ok(raw.length > 0, `${file}: 픽셀 데이터`);
  return {data, raw, width: data.readUInt32BE(16), height: data.readUInt32BE(20)};
}
function pngSize(file) {
  const {width, height} = readPng(file);
  return `${width}x${height}`;
}

test('매니페스트와 Apple Touch 아이콘이 실제 크기의 투명 PNG를 읽고, 매니페스트 PNG 주소는 내용과 일치한다', () => {
  const files = ['32x32', '48x48', '64x64', '192x192', '512x512', '1024x1024'].map(size => [`icons/planner-${size.split('x')[0]}.png`, size]);
  assert.equal(manifest.icons.length, files.length);
  for (const [file, size] of files) {
    const icon = manifest.icons.find(icon => icon.sizes === size);
    assert.ok(icon, size);
    assert.equal(icon.src, versioned(file), file);
    assert.equal(icon.type, 'image/png');
    // 투명 로고의 바탕은 브라우저·런처가 채우므로 maskable로 선언하지 않는다.
    assert.equal(icon.purpose, 'any');
  }
  for (const [file, size] of [...files, ['icons/apple-touch-icon.png', '180x180']]) {
    assert.equal(pngSize(file), size);
    assert.equal(fs.readFileSync(path.join(root, file))[25], 6, `${file}: 투명도(RGBA) PNG`);
  }
});

// 8비트 RGBA·비인터레이스 PNG에서 로고(알파 > 8)의 가로·세로 비율과 픽셀 면적, 투명 배경을 잰다.
function logoCover({data, raw, width, height}, file) {
  assert.deepEqual([data[24], data[25], data[28]], [8, 6, 0], `${file}: 8비트 RGBA 비인터레이스`);
  const stride = width * 4;
  assert.equal(raw.length, (stride + 1) * height, `${file}: 스캔라인 길이`);
  let prev = Buffer.alloc(stride), minX = width, minY = height, maxX = -1, maxY = -1;
  let logo = 0, background = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    assert.ok(filter <= 4, `${file}: 잘못된 PNG 필터 (행 ${y}, ${filter})`);
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? line[i - 4] : 0, b = prev[i], c = i >= 4 ? prev[i - 4] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      line[i] = (line[i] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter]) & 255;
    }
    for (let x = 0; x < width; x++) {
      const alpha = line[x * 4 + 3];
      if (alpha === 0) background++;
      if (alpha <= 8) continue;
      logo++;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    prev = line;
  }
  return {w: (maxX - minX + 1) / width, h: (maxY - minY + 1) / height, area: logo / (width * height), background: background / (width * height)};
}

test('32·48·64·1024px는 로고를 거의 채우고 기존 192·512px는 투명 여백을 유지한다', () => {
  // 파일의 그림과 여백을 검사한다. 런처·시작 화면에 어느 크기를 쓸지는 브라우저와 설치 경로가 결정한다.
  for (const icon of manifest.icons) {
    const file = icon.src.split('?')[0], size = Number(icon.sizes.split('x')[0]);
    const {w, h, area, background} = logoCover(readPng(file), file);
    assert.ok(background >= 0.1, `${file}: 완전히 투명한 배경 면적 10% (${background})`);
    // 끝점 두 점만으로 영역 검사를 통과하지 않도록 로고의 픽셀 면적도 본다.
    assert.ok(area >= 0.1, `${file}: 최소 로고 픽셀 면적 10% (${area})`);
    if (size >= 192 && size <= 512) assert.ok(w > 0.5 && w < 0.65 && h > 0.5 && h < 0.65, `${icon.sizes}: 기존 아이콘의 투명 여백 유지 (${w}, ${h})`);
    else assert.ok(w >= 0.85 && h >= 0.85, `${icon.sizes}: 여백을 줄인 아이콘의 로고 채움 (${w}, ${h})`);
  }
  // 데스크톱 Chrome의 신뢰 아이콘 경로(목표·상한 1024px)에 필요한 매니페스트 후보를 확인한다.
  const sizes = manifest.icons.map(icon => Number(icon.sizes.split('x')[0]));
  const largest = Math.max(...sizes.filter(size => size <= 1024));
  assert.equal(largest, 1024, '데스크톱 신뢰 아이콘 후보 1024px 유지');
  assert.ok(!sizes.some(size => size > 512 && size !== 1024), '512px보다 큰 매니페스트 후보는 1024px 하나뿐');
});

test('두 알림 경로가 공유하는 data URL은 모든 픽셀이 투명한 192×192 RGBA PNG다', () => {
  const shared = 'js/push-notification-icon.js';
  const scripts = tags(read('index.html'), 'script').filter(tag => tag.src).map(tag => tag.src.split('?')[0]);
  assert.ok(scripts.includes(shared) && scripts.indexOf(shared) < scripts.indexOf('js/push.js'), '테스트 버튼보다 공유 스크립트를 먼저 로드');
  for (const page of pages) {
    assert.doesNotMatch(read(page), /icons\/push-192\.png/);
  }
  assert.doesNotMatch(read('manifest.webmanifest'), /icons\/push-192\.png|data:image/);
  assert.ok(!fs.existsSync(path.join(root, 'icons/push-192.png')), '사용하지 않는 알림 PNG를 제거');
  const sandbox = vm.createContext({});
  vm.runInContext(read(shared), sandbox);
  const url = vm.runInContext('PUSH_NOTIFICATION_ICON_DATA_URL', sandbox);
  const m = /^data:image\/png;base64,([A-Za-z0-9+/]+=*)$/.exec(url);
  assert.ok(m, '별도 주소·SVG가 아닌 PNG data URL');
  const png = parsePng(Buffer.from(m[1], 'base64'), '공유 알림 PNG');
  assert.equal(png.data.readUInt32BE(8), 13, 'IHDR 길이');
  assert.deepEqual([png.width, png.height], [192, 192]);
  assert.deepEqual([...png.data.subarray(24,29)], [8,6,0,0,0], '8비트 RGBA, PNG 압축·필터, 비인터레이스');
  const {background, area} = logoCover(png, '공유 알림 PNG');
  assert.equal(background, 1, 'alpha가 0인 픽셀 비율');
  assert.equal(area, 0);
});
