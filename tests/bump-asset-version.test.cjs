// 실제 자산 파일의 임시 복사본에서 CLI를 실행한다. 저장소의 ?v=는 바꾸지 않는다.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const repo = path.resolve(__dirname, '..');
const script = path.join(repo, 'scripts/bump-asset-version.cjs');
const files = ['index.html', 'assets.html', 'valuation.html', 'push-sw.js'];

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bump asset version-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  for (const name of files) fs.copyFileSync(path.join(repo, name), path.join(root, name));
  return root;
}
const readFiles = root => Object.fromEntries(files.map(name => [name, fs.readFileSync(path.join(root, name), 'utf8')]));
const versionOf = contents => contents['index.html'].match(/src="js\/theme\.js\?v=(\d+)"/)[1];
const run = (entry, args) => spawnSync(process.execPath, [entry, ...args], {cwd: os.tmpdir(), encoding: 'utf8'});

test('기본 루트와 --root에서 네 파일의 모든 로컬 ?v=를 함께 +1 한다', t => {
  for (const useRoot of [false, true]) {
    const root = fixture(t), before = readFiles(root), current = versionOf(before);
    const next = String(BigInt(current) + 1n);
    let entry = script;
    if (!useRoot) {
      fs.mkdirSync(path.join(root, 'scripts'));
      entry = path.join(root, 'scripts/bump-asset-version.cjs');
      fs.copyFileSync(script, entry);
    }
    const result = run(entry, useRoot ? ['--root', root] : []);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), `${current} → ${next}`);
    const after = readFiles(root);
    for (const name of files) {
      assert.notEqual(after[name], before[name], `${name}의 버전도 올린다`);
      assert.equal(after[name], before[name].replaceAll(`?v=${current}"`, `?v=${next}"`), name);
    }
  }
});

test('--check는 현재 버전과 일치를 출력하고 파일을 쓰지 않는다', t => {
  const root = fixture(t), before = readFiles(root);
  const oldTime = new Date('2000-01-01T00:00:00Z');
  for (const name of files) fs.utimesSync(path.join(root, name), oldTime, oldTime);
  const result = run(script, ['--check', '--root', root]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), `${versionOf(before)} (일치)`);
  assert.deepEqual(readFiles(root), before);
  for (const name of files) assert.equal(fs.statSync(path.join(root, name)).mtimeMs, oldTime.getTime(), name);
});

test('어느 파일에서든 버전이 섞이면 일반 실행·--check 모두 코드 1로 끝나고 모든 파일을 보존한다', t => {
  for (const name of files) {
    const root = fixture(t), contents = readFiles(root), current = versionOf(contents);
    fs.writeFileSync(path.join(root, name), contents[name].replace(`?v=${current}"`, `?v=${BigInt(current) + 1n}"`));
    const before = readFiles(root);
    for (const args of [[], ['--check']]) {
      const result = run(script, ['--root', root, ...args]);
      assert.equal(result.status, 1, `${name}: ${result.stderr}`);
      assert.match(result.stderr, /버전 불일치/);
      assert.ok(result.stderr.includes(name), '불일치 파일을 출력한다');
      assert.ok(result.stderr.includes(current) && result.stderr.includes(String(BigInt(current) + 1n)), '서로 다른 값을 출력한다');
      assert.deepEqual(readFiles(root), before, `${name}: 어느 파일도 바꾸지 않는다`);
    }
  }
});

test('로컬 참조 하나라도 ?v=가 빠지거나 형식이 다르면 일반 실행·--check 모두 코드 1로 끝나고 파일을 보존한다', t => {
  const root = fixture(t), contents = readFiles(root), current = versionOf(contents);
  const fails = (name, text, ref) => {
    fs.writeFileSync(path.join(root, name), text);
    for (const args of [[], ['--check']]) {
      const result = run(script, ['--root', root, ...args]);
      assert.equal(result.status, 1, `${name} ${ref}: ${result.stdout}`);
      assert.ok(result.stderr.includes(name) && result.stderr.includes(ref), `빠진 파일과 참조를 출력한다: ${result.stderr}`);
      assert.deepEqual(readFiles(root), {...contents, [name]: text}, `${name}: 어느 파일도 바꾸지 않는다`);
    }
    fs.writeFileSync(path.join(root, name), contents[name]);
  };
  // 네 파일마다 처음·가운데·마지막 참조, 서비스 워커는 모든 참조
  for (const name of files) {
    const refs = [...contents[name].matchAll(/"((?:css|js)\/[^"?]+)\?v=\d+"/g)].map(match => match[1]);
    assert.ok(refs.length >= 4, name);
    for (const ref of name === 'push-sw.js' ? refs : [refs[0], refs[refs.length >> 1], refs.at(-1)])
      fails(name, contents[name].replace(`"${ref}?v=${current}"`, `"${ref}"`), ref);
  }
  const ref = 'js/stock-names.js', from = `"${ref}?v=${current}"`;
  for (const to of [`"${ref}?v="`, `"./${ref}?v=${current}"`, `"/${ref}"`, `'${ref}?v=${current}'`, `\`${ref}\``]) fails('push-sw.js', contents['push-sw.js'].replace(from, to), ref);
  for (const to of [`'${ref}?v=${current}'`, `${ref}?v=${current}`, `"${ref}?v=${current}&mode=1"`, `"${ref}#cached?v=${current}"`, `"${ref}?v=${current}#cached"`, `"${ref}?mode=1&v=${current}"`, `" ${ref}?v=${current}"`, `"./${ref}?v=${current}"`, `"js/../${ref}?v=${current}"`]) fails('index.html', contents['index.html'].replace(from, to), ref);
  for (const name of files.slice(0, 3)) for (const attr of ['src = ', 'src= ', 'src\n=', 'SRC=', 'Src='])
    fails(name, contents[name].replace(`src="js/theme.js?v=${current}"`, `${attr}"js/theme.js?v=${current}"`), 'js/theme.js');
  fails('index.html', contents['index.html'].replace(`href="css/app.css?v=${current}"`, `HREF="css/app.css?v=${current}"`), 'css/app.css');
  fails('index.html', contents['index.html'].replace('</body>', '<SCRIPT defer title="a > b" src="js/later.js"></SCRIPT></body>'), 'js/later.js');
  // 문자 참조·퍼센트·이스케이프로 적어도 브라우저는 같은 로컬 파일을 읽는다.
  const core = `src="js/core.js?v=${current}"`;
  for (const value of ['js&#47;core.js', 'js&#x2F;core.js', 'js&#X2f;core.js', 'js&#047core.js', 'js&sol;core.js', '&#106;s/core.js', '&#x6A;s/core&period;js', 'js/core&#46js', '&#46;/js/core.js', 'j&Tab;s/core.js', 'js&bsol;core.js', 'js%2Fcore.js', 'j%73/core.j%73'])
    fails('index.html', contents['index.html'].replace(core, `src="${value}?v=${current}"`), value);
  for (const query of [`&#63;v=${current}`, `&quest;v=${current}`, `?v&equals;${current}`, `?v=&#57;${current.slice(1)}`]) fails('index.html', contents['index.html'].replace(core, `src="js/core.js${query}"`), 'js/core.js');
  fails('index.html', contents['index.html'].replace('href="css/app.css?', 'href="css&#47;app.css?'), 'css&#47;app.css');
  fails('index.html', contents['index.html'].replace(core, `src="js/core.js" ${core}`), 'js/core.js'); // 겹친 속성은 첫 번째만 쓰인다
  fails('index.html', contents['index.html'].replace('</body>', '<!--><script src="js/later.js"></script> --></body>'), 'js/later.js'); // <!-->는 바로 끝나는 빈 주석이다
  fails('index.html', contents['index.html'].replace('</body>', '<i title="<!--"></i><script src="js/later.js"></script></body>'), 'js/later.js');
  for (const value of ['js\\x2fstock-names.js', '\\u006as/stock-names\\u002ejs', 'js\\/stock-names.js', '\\u{6a}s/stock-names.js']) fails('push-sw.js', contents['push-sw.js'].replace(from, `"${value}?v=${current}"`), value);
  fails('push-sw.js', contents['push-sw.js'] + '\nimportScripts(`${base}later`);\n', '${base}later');
  fails('push-sw.js', contents['push-sw.js'].replace(from, `"${ref}#cached?v=${current}"`), ref);
  fails('push-sw.js', contents['push-sw.js'] + '\nimportScripts(laterUrl);\n', 'laterUrl');
  fails('push-sw.js', contents['push-sw.js'] + '\nimportScripts(\n  "js/later.js"\n);\n', 'js/later.js');
});

test('Pretendard·외부 URL·대상 밖의 참조와 다른 숫자는 그대로 둔다', t => {
  const root = fixture(t), before = readFiles(root), current = versionOf(before);
  const next = String(BigInt(current) + 1n);
  const html = `
<link href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.css">
<link href="https://cdn.example.test/css/vendor.css?v=${current}">
<script src="//cdn.example.test/js/vendor.js?v=999"></script>
<img src="images/icon.svg?v=${current}">
<div data-src="js/deferred.js?v=${current}" data-href="css/deferred.css?v=998" data-year="2026"></div>
<a href="js/example.js?v=${current}&mode=1">2026</a>
<!-- <script src="js/old.js"></script> <script src="js/core.js?v=1"></script> src="js/core.js?v=1" -->
<!--
<link rel="stylesheet" href="css/app.css?v=${current}">
-->
<!-- <script src="js&#47;core.js?v=1"></script> --!>
<script src="https&colon;//cdn.example.test/js/vendor.js?a=1&amp;v=1"></script><script src="&#47;&#47;cdn.example.test/js/core.js"></script>
<script data-note="1" src="https://cdn.example.test/a.js" src="js/duplicate.js"></script><script href="js/not-loaded.js"></script><link src="js/not-loaded.js">
<textarea><script src="js/text.js"></script></textarea><title><script src="js/text.js"></title>
<script title='<script src="js/quoted.js">' data-src="js/deferred.js" src="https://cdn.example.test/js/vendor.js?v=1"></script>
`;
  const worker = `
importScripts("https://cdn.example.test/js/vendor.js?v=${current}", "//cdn.example.test/js/vendor.js?v=999");
// importScripts("js/old.js?v=1");
/* importScripts("js/old.js",
  "js/core.js?v=${current}"); */
const link = "https://example.test/", note = "// importScripts('js/old.js')", year = 2026, stylesheet = "css/app.css?v=${current}", icon = "images/icon.svg?v=${current}";
`;
  for (const name of files) fs.appendFileSync(path.join(root, name), name === 'push-sw.js' ? worker : html);
  const result = run(script, ['--root', root]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), `${current} → ${next}`);
  const after = readFiles(root);
  for (const name of files) {
    assert.equal(after[name], before[name].replaceAll(`?v=${current}"`, `?v=${next}"`) + (name === 'push-sw.js' ? worker : html), name);
  }
});
