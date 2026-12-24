// 실제 자산 파일의 임시 복사본에서 CLI를 실행한다. 저장소의 ?v=는 바꾸지 않는다.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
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
const versionOf = contents => {
  const [ref] = refsOf('index.html', contents['index.html']);
  assert.ok(ref, 'index.html에 버전을 읽을 로컬 참조가 있어야 한다');
  return ref.version;
};
// 줄 목록과, index가 있는 줄 번호. HTML은 LF·CRLF·CR에서, JS는 U+2028·U+2029에서도 줄이 바뀐다.
const rowsOf = (name, text) => text.split(name.endsWith('.js') ? /\r\n|[\n\r\u2028\u2029]/ : /\r\n?|\n/);
const rowOf = (name, text, index) => rowsOf(name, text.slice(0, index)).length;
const parses = code => { try { new vm.Script(code); return true; } catch { return false; } }; // 해석만 하고 실행하지 않는다
// start~end가 주석·문자열·정규식이 아니라 코드인가. 코드에서만 ' #0'으로 바꾸면 문법 오류가 된다.
const isCode = (text, start, end) => !parses(`${text.slice(0, start)} #0${text.slice(end)}`);
const run = (entry, args, node = []) => spawnSync(process.execPath, [...node, entry, ...args], {cwd: os.tmpdir(), encoding: 'utf8', timeout: 20000});
// 실제 HTML의 태그. 글자로 찾지 않고, 검사기가 허용하는 표기(대소문자, 태그 안의 공백·줄바꿈·속성, 주석 끝의 -->와 --!>)를 모두 읽는다. 주석과 글자 요소 안의 태그 모양은 뺀다.
function tagsOf(html) {
  const tags = [], next = /<!--[^]*?--!?>|<(\/?)([a-z][a-z\d-]*)(?:"[^"]*"|'[^']*'|[^"'>])*>/gi;
  for (let found; found = next.exec(html);) {
    if (!found[2]) continue;
    const name = found[2].toLowerCase(), closing = !!found[1];
    tags.push({name, closing, head: `<${found[1]}${found[2]}`, start: found.index, end: next.lastIndex});
    if (!closing && /^(?:script|title|textarea|noscript)$/.test(name)) next.lastIndex += html.slice(next.lastIndex).search(new RegExp(`</${name}`, 'i'));
  }
  return tags;
}
// 실제로 불러오는 로컬 참조. 주석·template·글자 속의 예시는 뺀다. start~end는 HTML에서 src="…"·href="…" 전체, 서비스 워커에서 "…" 전체의 위치다.
function refsOf(name, text) {
  const refs = [], add = (source, start) => {
    const parts = /"((?:css|js)\/[^"?]+)\?v=(\d+)"$/.exec(source);
    if (parts) refs.push({path: parts[1], version: parts[2], start, end: start + source.length});
  };
  if (name === 'push-sw.js') {
    // 검사기가 허용하는 호출은 importScripts("…", "…") 한 모양뿐이라 그 모양만 읽는다. 따옴표나 괄호의 짝을 세지 않으므로 주석의 따옴표, 주소의 괄호에 어긋나지 않는다.
    for (const {0: call, index} of text.matchAll(/(?<![\w$.])importScripts\(\s*"[^"\\\r\n]*"(?:\s*,\s*"[^"\\\r\n]*")*\s*\)/g))
      if (isCode(text, index, index + 'importScripts'.length)) for (const found of call.matchAll(/"[^"]*"/g)) add(found[0], index + found.index);
    return refs;
  }
  let templates = 0;
  for (const tag of tagsOf(text)) {
    if (tag.name === 'template') templates += tag.closing ? -1 : 1;
    const wanted = {script: 'src=', link: 'href='}[tag.name], from = tag.start + tag.head.length;
    if (!wanted || tag.closing || templates) continue;
    for (const {0: source, index} of text.slice(from, tag.end).matchAll(/[^\s"'=\/>]+(?:="[^"]*"|='[^']*')?/g)) if (source.startsWith(wanted)) add(source, from + index);
  }
  return refs;
}
// path의 실제 참조 전체를 to로 바꾼다.
const swapRef = (name, text, path, to) => {
  const ref = refsOf(name, text).find(ref => ref.path === path);
  assert.ok(ref, `${name}에 시험할 ${path} 참조가 있어야 한다`);
  return text.slice(0, ref.start) + to + text.slice(ref.end);
};
// 참조 하나(ref)에서 ?v=숫자만 뺀다. 같은 경로가 여러 번 있어도 그 자리만 바뀐다.
const withoutVersion = (text, ref) => text.slice(0, ref.end - 1 - `?v=${ref.version}`.length) + text.slice(ref.end - 1);
// 실제 참조(refs)의 버전만 바꾼다.
const withVersion = (text, refs, version) => refs.reduceRight((out, ref) => out.slice(0, ref.end - 1 - ref.version.length) + version + out.slice(ref.end - 1), text);
// 본문 끝(닫는 body 앞)에 더한다.
const inBody = (html, added) => {
  const at = tagsOf(html).findLast(tag => tag.closing && tag.name === 'body')?.start ?? html.length;
  return html.slice(0, at) + added + html.slice(at);
};
// 서비스 워커 끝에 시험 코드를 더한다. 새 줄에서 시작해 마지막 줄의 주석과 섞이지 않고, 블록 안에 두어 실제 파일의 이름과 겹치지 않는다.
const openBlock = (worker, end) => `${worker}${end}{${end}`;
const atEnd = (worker, code, end = '\n') => `${openBlock(worker, end)}${code}${end}}${end}`;
// atEnd로 더한 코드가 시작하는 줄. 마지막 줄 끝(없거나 CR일 수도 있다)과 이어진 뒤에 센다.
const lineAtEnd = (worker, end) => rowOf('push-sw.js', openBlock(worker, end));
// 시험이 만든 작은 워커. 줄 끝·엄격 모드·이름처럼 파일 전체에 걸리는 조건은 실제 push-sw.js를 바꾸지 않고 여기에 붙인다.
const smallWorker = version => `importScripts("js/alert-target.js?v=${version}");\n`;
// JS에서 name(코드에 처음 나오는 자리)보다 앞줄에 있는 주석. 코드와 같은 줄의 주석, 문자열 속의 주석 모양, 첫 줄의 #!는 뺀다.
// 주석은 앞이 코드이고, 전체를 줄이 바뀌는 주석으로 바꿔도 문법에 맞는 것이다. 주석을 지웠을 때 비는 줄이 주석만 있는 줄이다.
function notesBefore(source, name) {
  const note = /\/\/.*|\/\*[^]*?\*\//g;
  let code = source;
  for (let found; found = note.exec(source);) {
    const {0: shown, index} = found, end = index + shown.length;
    if (isCode(source, index, index) && parses(`${source.slice(0, index)}/*\n*/${source.slice(end)}`)) code = code.slice(0, index) + shown.replace(/\S/g, ' ') + code.slice(end);
    else note.lastIndex = index + 1;
  }
  const at = [...code.matchAll(new RegExp(`(?<![\\w$])${name}(?![\\w$])`, 'g'))].find(({index}) => isCode(source, index, index + name.length))?.index ?? 0;
  const left = rowsOf('.js', code);
  return rowsOf('.js', source).slice(0, rowOf('.js', source, at) - 1).filter((row, i) => row.trim() && !left[i].trim()).join('\n');
}
// 거부 이유
const why = {
  shape: '허용한 태그 모양이 아닙니다', element: '쓸 수 없는 요소입니다', src: 'src가 하나만 있어야 합니다', href: 'href가 하나만 있어야 합니다', shadow: '바로 화면에 붙는 template입니다', less: '안에 < 를 쓸 수 없습니다', close: '닫는 태그가 허용한 모양이 아닙니다', end: '닫는 태그가 없습니다', alone: '여는 template이 없습니다',
  open: name => `여기서 연 ${name}`, within: name => `${name} 안에 둘 수 없는 요소입니다`, left: name => `닫지 않은 ${name}이 있습니다`,
  word: '워커에서 쓸 수 없는 이름입니다', call: 'importScripts("…")의 정해진 모양이 아닙니다', computed: '계산한 이름의 속성 접근은 쓸 수 없습니다. 숫자 위치는 x[0]처럼 숫자만 붙여 적습니다',
};
const refused = name => `${name}: ?v=숫자가 없거나 정해진 형식이 아닌 참조가 있습니다(허용 형식은 이 스크립트의 `;
// 거부 출력(stderr)을 본다. shown이 '머리 주석):'으로 시작하면 출력이 그것과 같아야 하고, 아니면 shown이 들어 있고 이유가 순서대로 whys뿐이어야 한다(없으면 잘못된 참조만 나온다).
// 출력에는 실제 파일의 글자도 나오므로 글자만 찾지 않고 줄마다 원문 N행과 맞춘다. 원문에 없는 글자는 원문 줄 끝(열린 요소는 여는 태그의 끝)까지 보인 뒤에 붙은 ' (이유)'뿐이다.
function checkRefusal(name, text, stderr, shown, whys = []) {
  if (shown.startsWith('머리 주석):\n')) return assert.equal(stderr, refused(name) + shown);
  const head = `${refused(name)}머리 주석):\n`, squeeze = row => row.trim().replace(/\s+/g, ' '), source = rowsOf(name, text).map(squeeze), left = [...whys];
  assert.ok(stderr.startsWith(head) && stderr.endsWith('\n') && stderr.includes(shown), `빠진 파일과 참조(${shown})를 출력한다: ${stderr}`);
  // 원문 줄에 있는 글자인가. 검사기는 긴 줄의 가운데(' … ')와 160자 뒤(' …')를 줄인다. 줄인 자리에서 이모지가 잘리면 \ufffd가 된다. toEnd면 그 줄 끝까지 보여야 한다.
  const quotes = (row, quote, toEnd) => {
    const cut = quote.length === 162 && quote.endsWith(' …'), parts = (cut ? quote.slice(0, -2) : quote).split(' … ').map(part => part.replace(/^\ufffd|\ufffd$/g, ''));
    let at = 0;
    return parts.every(part => { const found = row.indexOf(part, at); at = found + part.length; return found >= 0; }) && (!toEnd || cut || row.endsWith(parts.at(-1)));
  };
  for (const row of stderr.slice(head.length, -1).split('\n')) {
    if (row === '…') continue;
    const [, at, quote = ''] = /^(\d+)행(?: (.*))?$/.exec(row) ?? [], line = source[at - 1], end = ` (${left[0]})`;
    assert.ok(line !== undefined, `원문의 줄 번호를 출력한다: ${row}`);
    const before = left.length && quote.endsWith(end) ? quote.slice(0, -end.length) : undefined;
    if (before !== undefined && quotes(line, before, !left[0].startsWith('여기서 연 ') || !before.endsWith('>'))) left.shift();
    else assert.ok(quotes(line, quote), `원문 ${at}행과 의도한 이유만 출력한다: ${row}\n원문: ${line}\n이유: ${whys.join(', ')}`);
  }
  assert.deepEqual(left, [], `의도한 이유로 거부한다: ${stderr}`);
}
// 잘못된 참조 하나의 출력. 100자가 넘으면 앞 40자와 뒤 50자만 보인다.
const brief = source => source.length > 100 ? `${source.slice(0, 40)} … ${source.slice(-50)}` : source;

test('시험이 읽는 참조는 검사기가 갱신하는 참조와 같고, 주석·문자열·외부 주소는 그대로 남는다', t => {
  const root = fixture(t), before = readFiles(root), current = versionOf(before), next = String(BigInt(current) + 1n), v = current;
  // «»로 표시한 자리만 실제 참조다. 워커 코드는 블록 안에 두어 실제 파일의 이름과 겹치지 않는다.
  const html = `
<script «src="js/a.js?v=${v}"» defer></script><SCRIPT title='<script src="js/no.js?v=${v}">' data-src="js/no.js?v=${v}"
  «src="js/b.js?v=${v}"»></SCRIPT
><LINK rel="stylesheet" «href="css/a.css?v=${v}"»/>
<!-- <script src="js/no.js?v=${v}"></script> --><link «href="css/b.css?v=${v}"»><!-- <link href="css/no.css?v=${v}"> --!><script «src="js/c.js?v=${v}"»></script><!-- 끝 --->
<template><script src="js/no.js?v=${v}"></script><template></template><link href="css/no.css?v=${v}"></TEMPLATE ><script «src="js/d.js?v=${v}"»></script>
<title><!-- src="js/no.js?v=${v}"</TITLE><textarea title="a > b"><script src="js/no.js?v=${v}"></textarea ><script «src="js/e.js?v=${v}"»></script>
<script src="https://cdn.example.test/js/no.js?v=${v}"></script><p title="<!--">src="js/no.js?v=${v}"</p><script «src="js/f.js?v=${v}"»></script>
`;
  const worker = `
{ importScripts("https://cdn.example.test/lib(1).js", «"js/a.js?v=${v}"», "https://cdn.example.test/a)b(.js?v=${v}", «"js/b.js?v=${v}"»);
/* quote " */ importScripts(«"js/c.js?v=${v}"»); /* ' \` ( importScripts( */ importScripts(
  «"js/d.js?v=${v}"»
  , "https://cdn.example.test/importScripts(1).js?v=${v}"); // don't "
const rx1 = /["'(]/; if (rx1) importScripts( «"js/e.js?v=${v}"» ); const rx2 = /importScripts("js", "no")/;
// importScripts("js/no.js?v=${v}",
/*
importScripts("js/no.js?v=${v}", "js/no.js?v=${v}"); */ importScripts(«"js/f.js?v=${v}"»);
const quoted = ' importScripts("js/no.js?v=${v}") ', tick = \` importScripts("js/no.js?v=${v}") \${importScripts(«"js/g.js?v=${v}"»)}\`, icon = "js/no.js?v=${v}";
const myimportScripts = () => {}, $importScripts = myimportScripts; myimportScripts("js/no.js?v=${v}"); $importScripts("js/no.js?v=${v}"); }
`;
  for (const end of ['\n', '\r\n']) {
    const after = {};
    for (const name of files) {
      const marked = (name === 'push-sw.js' ? worker : html).replaceAll('\n', end), added = marked.replace(/[«»]/g, ''), expected = [];
      marked.replace(/«([^»]*)»/g, (_, source, at) => { const start = at - expected.length * 2; expected.push([start, start + source.length, source.match(/"([^?]*)/)[1], v]); });
      assert.deepEqual(refsOf(name, added).map(ref => [ref.start, ref.end, ref.path, ref.version]), expected, name);
      const own = refsOf(name, before[name]);
      assert.deepEqual(refsOf(name, before[name] + added).slice(0, own.length), own, name);
      fs.writeFileSync(path.join(root, name), before[name] + added);
      after[name] = withVersion(before[name], own, next) + marked.replace(/«([^»]*)»/g, (_, source) => source.replace(`?v=${v}`, `?v=${next}`));
    }
    const written = readFiles(root);
    for (const [args, shown, expected] of [[['--check'], `${current} (일치)`, written], [[], `${current} → ${next}`, after]]) {
      const result = run(script, [...args, '--root', root]);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.trim(), shown);
      assert.deepEqual(readFiles(root), expected);
    }
  }
});

test('서비스 워커에 더한 시험 코드는 그 파일의 이름·문법·줄 끝과 섞이지 않고, --check는 파일을 바꾸지 않는다', t => {
  const root = fixture(t), contents = readFiles(root), small = smallWorker(versionOf(contents));
  const check = text => {
    const before = {...contents, 'push-sw.js': text};
    fs.writeFileSync(path.join(root, 'push-sw.js'), text);
    const result = run(script, ['--root', root, '--check']);
    assert.deepEqual(readFiles(root), before, '--check는 네 파일을 바꾸지 않는다');
    return result;
  };
  for (const own of [contents['push-sw.js'], `const rx = 1, quoted = 1;\n${small}`, `${small}const r\\u0078 = 1;`, `${small}// 끝 안내`, `${small}/* 끝 */`.replaceAll('\n', '\r\n'), `${small}// 끝 안내\n`.replaceAll('\n', '\r'), `${small}// 끝 안내\u2028`,
    `${small}const text = "abc\\\r\ndef";`, `"use strict";\n${small}`, `${small}const text = "\\123";`, `#!/usr/bin/env node\n${small}`, `${small}// A\0B\n`]) {
    assert.equal(check(own).status, 0, JSON.stringify(own));
    for (const end of ['\n', '\r\n', '\r']) {
      const passed = check(atEnd(own, 'const rx = 2, quoted = 2;', end));
      assert.equal(passed.status, 0, passed.stderr);
      const text = atEnd(own, `const rx = 2, quoted = 2;${end}eval("1");`, end), failed = check(text), line = lineAtEnd(own, end) + 1;
      assert.ok(text.startsWith(own));
      assert.equal(text.split(/\r\n|[\n\r\u2028\u2029]/)[line - 1], 'eval("1");');
      assert.equal(failed.status, 1);
      assert.ok(failed.stderr.endsWith(`\n${line}행 eval("1"); (워커에서 쓸 수 없는 이름입니다)\n`), failed.stderr);
    }
  }
});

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
      assert.equal(after[name], withVersion(before[name], refsOf(name, before[name]), next), name);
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
    fs.writeFileSync(path.join(root, name), withVersion(contents[name], refsOf(name, contents[name]).slice(0, 1), BigInt(current) + 1n));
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

test('닫는 태그가 없으면 여는 줄을, 열린 요소 안에서 어긋나면 여는 태그와 그 자리를 알리고 네 파일을 보존한다', t => {
  const root = fixture(t), contents = readFiles(root);
  for (const end of ['\n', '\r\n', '\r']) {
    // expected는 안내 다음에 나오는 문구 전체이거나, 그 문구를 확인하는 함수([줄 목록], 입력, 출력)
    const fails = (name, html, expected) => {
      const input = html.replace(/\r\n?|\n/g, end);
      fs.writeFileSync(path.join(root, name), input);
      for (const args of [[], ['--check']]) {
        const result = run(script, ['--root', root, ...args]);
        assert.equal(result.status, 1, result.stderr);
        if (typeof expected === 'string') checkRefusal(name, input, result.stderr, `머리 주석):\n${expected}\n`);
        else expected(result.stderr.split('\n').slice(1, -1), input, result.stderr);
        assert.deepEqual(readFiles(root), {...contents, [name]: input});
      }
      fs.writeFileSync(path.join(root, name), contents[name]);
    };
    // 실제 문서의 닫는 태그를 지운다. HTML을 고쳐 표기·줄 나눔·속성·길이가 달라져도 맞도록 줄 번호, 시작 글자, 이유만 본다. 문구 전체는 아래 합성 입력으로 본다.
    const starts = (line, start) => assert.ok(line?.startsWith(start), `${line}\n기대: ${start} …`);
    for (const [name, element] of [['valuation.html', 'title'], ['index.html', 'textarea'], ['valuation.html', 'svg'], ['index.html', 'svg'], ['index.html', 'select'], ['assets.html', 'select']]) {
      const before = contents[name], tags = tagsOf(before), first = tags.findIndex(tag => tag.name === element);
      assert.ok(first >= 0 && !tags[first].closing, `${name}에 시험할 ${element}가 있어야 한다`);
      const open = tags[first], opened = `${rowOf(name, before, open.start)}행 ${open.head}`;
      if (element === 'title' || element === 'textarea') {
        // 뒤에 같은 닫는 태그가 있으면 거기까지가 글자이므로 모두 지운다.
        fails(name, before.slice(0, open.end) + before.slice(open.end).replace(new RegExp(`</${element}[^>]*>`, 'gi'), ''), (shown, input, stderr) => {
          assert.equal(shown.length, 1);
          starts(shown[0], opened);
          checkRefusal(name, input, stderr, opened, [why.end]);
        });
        continue;
      }
      const last = tags.findIndex((tag, i) => i > first && tag.closing && tag.name === element), close = tags[last];
      const next = tags.slice(last + 1).find(tag => element !== 'select' || tag.name !== 'hr'); // 뒤에서 처음 걸리는 태그. hr은 select 안에 둘 수 있다.
      const html = before.slice(0, close.start) + before.slice(close.end);
      fails(name, html, (shown, input, stderr) => {
        starts(shown[0], opened);
        starts(shown.at(-1), `${rowOf(name, html, next.start - (close.end - close.start))}행 ${next.head}`);
        checkRefusal(name, input, stderr, opened, [why.open(element), why.within(element)]);
      });
    }
    for (const tag of ['template', 'svg', 'select']) {
      const html = inBody(contents['index.html'], `<${tag}>\n`);
      fails('index.html', html, `${rowOf('index.html', html, html.lastIndexOf(`<${tag}>\n`))}행 <${tag}> (닫지 않은 ${tag}이 있습니다)`);
    }
    for (const [html, shown] of [
      ['<template>\n<template id="inner">\n<p>글</p>', '2행 <template id="inner"> (닫지 않은 template이 있습니다)'],
      ['<template>\n<template id="inner">\n</template>', '1행 <template> (닫지 않은 template이 있습니다)'],
      ['<template></template>\n</template>', '2행 </template> (여는 template이 없습니다)'],
      ['<template>\n<svg>\n<path/>', '2행 <svg> (닫지 않은 svg이 있습니다)'],
      ['<div>\n<select>\n<option>값', '2행 <select> (닫지 않은 select이 있습니다)'],
      // 끝까지 닫지 않은 여는 태그가 여러 줄이면 시작한 줄만 보인다.
      ['<svg\n  id="b">\n<path/>', '1행 <svg (닫지 않은 svg이 있습니다)'],
      ['<template\n  id="b">\n<p>글</p>', '1행 <template (닫지 않은 template이 있습니다)'],
      ['<textarea\n  name="b">\n글', '1행 <textarea (닫는 태그가 없습니다)'],
      ['<svg>\n</html>', '1행 <svg> (닫지 않은 svg이 있습니다)'],
      ['<select>\n</html>', '1행 <select> (닫지 않은 select이 있습니다)'],
      ['<svg>\n<body>', '1행 <svg> (여기서 연 svg)\n2행 <body> (svg 안에 둘 수 없는 요소입니다)'],
      ['<select>\n<html>', '1행 <select> (여기서 연 select)\n2행 <html> (select 안에 둘 수 없는 요소입니다)'],
      ['<svg>\n<div>내용</div>\n</svg>', '1행 <svg> (여기서 연 svg)\n2행 <div>내용</div> (svg 안에 둘 수 없는 요소입니다)'],
      ['<svg></svg>\n<i></i><svg\n  id="b"><path/>\n<path/>\n<path/>\n<path/>\n<path/>\n<svg id="c"></svg>', '2행 <svg\n3행 id="b"> (여기서 연 svg)\n8행 <svg id="c"></svg> (svg 안에 둘 수 없는 요소입니다)'],
      // 100자가 넘는 여는 태그는 앞 40자와 뒤 50자만 보인다.
      ['<svg id="chart" class="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" viewBox="0 0 720 230" aria-label="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbcccccccccc">\n<path/>\n<p>글</p>',
        '1행 <svg id="chart" class="aaaaaaaaaaaaaaaaa … bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbcccccccccc"> (여기서 연 svg)\n3행 <p>글</p> (svg 안에 둘 수 없는 요소입니다)'],
      // 앞에서 찾은 잘못된 참조도 함께 알린다.
      ['<script src="js/a.js"></script>\n<svg>\n<p>', '1행 src="js/a.js"\n2행 <svg> (여기서 연 svg)\n3행 <p> (svg 안에 둘 수 없는 요소입니다)'],
      ['<select>\n<path d = "x">', '2행 <path d = "x"> (허용한 태그 모양이 아닙니다)'],
      ['<svg>\n<style></style>', '2행 <style></style> (쓸 수 없는 요소입니다)'],
      // title·textarea 안의 <는 template 안에서만 막으므로, 닫지 않은 template 때문일 수도 있다.
      ['<template></template><template>\n<template id="b">\n<p>\n<textarea>1 < 2</textarea>', '2행 <template id="b"> (여기서 연 template)\n4행 <textarea>1 < 2</textarea> (안에 < 를 쓸 수 없습니다)'],
      ['<template>\n<title>1 < 2</title>', '1행 <template> (여기서 연 template)\n2행 <title>1 < 2</title> (안에 < 를 쓸 수 없습니다)'],
      ['<template>\n<textarea>1 < 2', '2행 <textarea>1 < 2 (닫는 태그가 없습니다)'],
      ['<template>\n<noscript><p>글</p></noscript>', '2행 <noscript><p>글</p></noscript> (안에 < 를 쓸 수 없습니다)'],
      ['<template>\n<script>1 < 2</script>', '2행 <script>1 < 2</script> (안에 < 를 쓸 수 없습니다)'],
      ['<noscript>\n<p>글</p>', '1행 <noscript> (닫는 태그가 없습니다)'],
      ['<script src="js/a.js">\n글', '1행 src="js/a.js"\n1행 <script src="js/a.js"> (닫는 태그가 없습니다)'],
      ['<title>제목\n</title', '1행 <title>제목\n2행 </title (닫는 태그가 허용한 모양이 아닙니다)'],
      ['<title>제목\n</title x = "1">\n<p>다음 문단</p>', '1행 <title>제목\n2행 </title x = "1"> (닫는 태그가 허용한 모양이 아닙니다)'],
      ['<title>제목\n</title\n  x = "1">\n<p>다음 문단</p>', '1행 <title>제목\n2행 </title\n3행 x = "1"> (닫는 태그가 허용한 모양이 아닙니다)'],
    ]) fails('index.html', html + '\n', shown);
  }
});

test('로컬 참조 하나라도 ?v=가 빠지거나 형식이 다르면 일반 실행·--check 모두 코드 1로 끝나고 파일을 보존한다', t => {
  const root = fixture(t), contents = readFiles(root), current = versionOf(contents);
  // shown과 whys는 checkRefusal이 본다.
  const fails = (name, text, shown, ...whys) => {
    fs.writeFileSync(path.join(root, name), text);
    for (const args of [[], ['--check']]) {
      const result = run(script, ['--root', root, ...args]);
      assert.equal(result.status, 1, `${name} ${shown}: ${result.stdout}`);
      checkRefusal(name, text, result.stderr, shown, whys);
      assert.deepEqual(readFiles(root), {...contents, [name]: text}, `${name}: 어느 파일도 바꾸지 않는다`);
    }
    fs.writeFileSync(path.join(root, name), contents[name]);
  };
  // 네 파일마다 처음·가운데·마지막 참조, 서비스 워커는 모든 참조. 같은 경로를 여러 번 부르는 작은 문서는 모든 참조를 하나씩 본다.
  const lengthy = `js/${'a'.repeat(170)}.js`, twice = {
    'index.html': `<script src="${lengthy}?v=${current}"></script>\n<script src="js/core.js?v=${current}"></script>\n<script src="${lengthy}?v=${current}"></script>\n<link rel="stylesheet" href="css/app.css?v=${current}">\n<script src="js/core.js?v=${current}"></script>\n<link rel="stylesheet" href="css/app.css?v=${current}">\n`,
    'push-sw.js': `importScripts("${lengthy}?v=${current}",\n  "${lengthy}?v=${current}");\nimportScripts("js/core.js?v=${current}",\n  "js/core.js?v=${current}");\n/* second */ importScripts("js/core.js?v=${current}");\n`,
  };
  for (const [name, text, every] of [...files.map(name => [name, contents[name], name === 'push-sw.js']), ...Object.entries(twice).map(([name, text]) => [name, text, true])]) {
    const refs = refsOf(name, text), least = every ? 1 : 3, tried = new Set();
    const shownAt = ref => `${rowOf(name, text, ref.start)}행 ${brief(text.slice(ref.start, ref.end).replace(`?v=${current}`, ''))}\n`;
    assert.ok(refs.length >= least, `${name}: 시험할 참조가 ${least}개 이상 있어야 한다(지금 ${refs.length}개)`);
    for (const ref of every ? refs : [refs[0], refs[refs.length >> 1], refs.at(-1)]) {
      const changed = withoutVersion(text, ref);
      tried.add(changed);
      fails(name, changed, `머리 주석):\n${shownAt(ref)}`);
    }
    // 모두 잘못되면 같은 경로라도 저마다의 줄을 순서대로 알린다.
    fails(name, refs.reduceRight(withoutVersion, text), `머리 주석):\n${refs.map(shownAt).join('')}`);
    assert.equal(tried.size, every ? refs.length : 3, `${name}: 참조마다 다른 자리를 시험한다`);
  }
  const ref = 'js/stock-names.js', inWorker = to => swapRef('push-sw.js', contents['push-sw.js'], ref, to), inIndex = (path, to) => swapRef('index.html', contents['index.html'], path, to);
  for (const to of [`"${ref}?v="`, `"./${ref}?v=${current}"`, `"/${ref}"`, `'${ref}?v=${current}'`, `\`${ref}\``]) fails('push-sw.js', inWorker(to), ref, ...to.startsWith('"') ? [] : [why.call]);
  for (const to of [`'${ref}?v=${current}'`, `${ref}?v=${current}`, `"${ref}?v=${current}&mode=1"`, `"${ref}#cached?v=${current}"`, `"${ref}?v=${current}#cached"`, `"${ref}?mode=1&v=${current}"`, `" ${ref}?v=${current}"`, `"./${ref}?v=${current}"`, `"js/../${ref}?v=${current}"`]) fails('index.html', inIndex(ref, `src=${to}`), ref, .../^["']/.test(to) ? [] : [why.shape]);
  for (const name of files.slice(0, 3)) for (const attr of ['src = ', 'src= ', 'src\n=', 'SRC=', 'Src='])
    fails(name, swapRef(name, contents[name], 'js/theme.js', `${attr}"js/theme.js?v=${current}"`), 'js/theme.js', .../\s/.test(attr) ? [why.shape] : []);
  fails('index.html', inIndex('css/app.css', `HREF="css/app.css?v=${current}"`), 'css/app.css');
  fails('index.html', inBody(contents['index.html'], '<SCRIPT defer title="a > b" src="js/later.js"></SCRIPT>'), 'js/later.js');
  // 브라우저는 같은 로컬 파일을 읽지만 정해진 형식이 아닌 표기(문자 참조·퍼센트·이스케이프·절대 주소)
  const core = `src="js/core.js?v=${current}"`;
  for (const value of ['js&#47;core.js', 'js&#x2F;core.js', 'js&#X2f;core.js', 'js&#047core.js', 'js&sol;core.js', '&#106;s/core.js', '&#x6A;s/core&period;js', 'js/core&#46js', '&#46;/js/core.js', 'j&Tab;s/core.js', 'js&bsol;core.js', 'js%2Fcore.js', 'j%73/core.j%73', 'js/core', 'core.js', 'js/a/../core.js', '/etf-planner/js/core.js',
    ...['https://oax2310-blip.github.io', 'http://oax2310-blip.github.io', '//oax2310-blip.github.io', 'https://OAX2310-blip.github.io', 'https://oax2310-blip.github.io:443', 'https://oax2310-blip.github.io.', 'https://a@oax2310-blip.github.io', 'https://oax2310-blip&period;github.io', 'https:/oax2310-blip.github.io', 'https:\\\\oax2310-blip.github.io', 'HTTPS://oax2310-blip.github.io'].map(site => `${site}/etf-planner/js/core.js`)])
    fails('index.html', inIndex('js/core.js', `src="${value}?v=${current}"`), value);
  for (const query of [`&#63;v=${current}`, `&quest;v=${current}`, `?v&equals;${current}`, `?v=&#57;${current.slice(1)}`]) fails('index.html', inIndex('js/core.js', `src="js/core.js${query}"`), 'js/core.js');
  fails('index.html', inIndex('css/app.css', `href="css&#47;app.css?v=${current}"`), 'css&#47;app.css');
  fails('index.html', inIndex('js/core.js', `src="js/core.js" ${core}`), 'js/core.js', why.src); // 겹친 속성
  fails('index.html', inIndex('css/app.css', `href="https://oax2310-blip.github.io/etf-planner/css/app.css?v=${current}"`), 'oax2310-blip.github.io');
  for (const [html, shown, ...whys] of [['<script href="js/later.js"></script>', 'js/later.js', why.src], ['<link rel="stylesheet" src="css/later.css">', 'css/later.css', why.href], ['<script>import("./js/later.js")</script>', '<script', why.src], ['<base href="js/">', '<base', why.element],
    ['<svg><script href="js/later.js"></script></svg>', '<script', why.open('svg'), why.within('svg')], ['<svg><title><script src="js/later.js"></script></title></svg>', '<title', why.open('svg'), why.within('svg')], ['<svg><![CDATA[<!--]]></svg>', '<![CDATA[', why.shape], ['<svg><template><script src="js/later.js"></script></template></svg>', '<template', why.open('svg'), why.within('svg')],
    ['<template shadowrootmode="open"><link rel="stylesheet" href="css/later.css"></template>', '<template', why.shadow], ['<template></template><script src="js/later.js"></script>', 'js/later.js'], ['</template><script src="js/later.js"></script>', 'js/later.js', why.alone],
    ['<template><textarea></template></textarea></template><script src="js/later.js"></script>', 'js/later.js', why.open('template'), why.less], ['<noscript><link rel="stylesheet" href="css/later.css"></noscript>', '<noscript', why.less], ['<i title=it\'s></i><script src="js/later.js"></script><i title=\'\'></i>', 'js/later.js', why.shape],
    ['<!x <!-- ><script src="js/later.js"></script>', 'js/later.js', why.shape], ['<script/src="js/later.js"></script>', 'js/later.js', why.shape], ['<link rel="icon" href="js/later.js">', 'js/later.js'], ['<script src="icons/later.svg"></script>', 'icons/later.svg']])
    fails('index.html', inBody(contents['index.html'], html), shown, ...whys);
  // 브라우저가 template·주석·글자로 보지 않는 자리의 참조. 허용한 문법이 아니면 건너뛰지 않고 멈춘다.
  const later = ['<script src="js/later.js" defer></script>', '<link rel="stylesheet" href="css/later.css">'];
  for (const [name, space, ref] of [...['template', 'textarea', 'title', 'svg'].flatMap(name => later.map(ref => [name, '\u00a0', ref])), ...['\u2003', '\ufeff', '\v', '\0'].map(space => ['template', space, later[0]])])
    fails('index.html', inBody(contents['index.html'], `<${name}${space}id="t">${ref}</${name}>`), 'later', why.shape);
  const tags = tagsOf(contents['index.html']), loaded = refsOf('index.html', contents['index.html']).find(ref => ref.path === 'js/core.js').start;
  const at = tags.findIndex(tag => tag.start < loaded && loaded < tag.end), {start} = tags[at], {end} = tags[at + 1];
  fails('index.html', `${contents['index.html'].slice(0, start)}<template\u00a0id="t">${contents['index.html'].slice(start, end)}</template>${contents['index.html'].slice(end)}`, '<template', why.shape); // 버전이 있어도 조용히 빠지지 않는다
  for (const [html, ...whys] of [['<select><title><script src="js/later.js"></script></title></select>', why.open('select'), why.within('select')], ['<template><col><textarea></template><script src="js/later.js"></script></textarea></template>', why.open('template'), why.less],
    ['<svg><desc><div></svg></div></desc><script src="js/later.js"></script></svg>', why.open('svg'), why.within('svg')], ['<math><annotation-xml></math><script src="js/later.js"></script>', why.element], ['<textarea></textarea\u00a0><script src="js/later.js"></script></textarea>', why.close], ['<template></template\u00a0></template><script src="js/later.js"></script></template>', why.shape],
    ['<template><script src="js/later.js"></script>', why.left('template')], ['<select><option>', why.left('select')], ['<style>@import "css/later.css";</style>', why.element], ['<iframe src="js/later.js"></iframe>', why.element], ['<i a="1"b="2"></i>', why.shape], ['<i a=1></i>', why.shape], ['1 < 2', why.shape]])
    fails('index.html', inBody(contents['index.html'], html), '행 ', ...whys);
  fails('index.html', inBody(contents['index.html'], '<!--><script src="js/later.js"></script> -->'), 'js/later.js', why.shape); // <!-->는 바로 끝나는 빈 주석이다
  fails('index.html', inBody(contents['index.html'], '<i title="<!--"></i><script src="js/later.js"></script>'), 'js/later.js');
  for (const value of ['js\\x2fstock-names.js', '\\u006as/stock-names\\u002ejs', 'js\\/stock-names.js', '\\u{6a}s/stock-names.js']) fails('push-sw.js', inWorker(`"${value}?v=${current}"`), value, why.call);
  for (const [call, ...whys] of [['importScripts(`${base}later`);', why.call], ['self.importScripts("js/later.js?v=1");', why.call], ["importScripts('https://cdn.example.test/later.js');", why.call], ['self["importScripts"]("js/later.js");', why.computed, why.call], ['importScripts("https://oax2310-blip.github.io/etf-planner/js/later.js");']])
    fails('push-sw.js', atEnd(contents['push-sw.js'], call), whys.length ? 'importScripts' : 'js/later.js', ...whys);
  for (const code of ['const slash = /\\/*/;', 'const slash = /[//*]/;', 'const slash = /:\\/\\//;', 'const slash = "/*";', "const slash = '//';", 'const slash = `/*`;'])
    fails('push-sw.js', atEnd(contents['push-sw.js'], `${code} importScripts("js/later.js"); /* 끝 */`), 'js/later.js'); // 정규식·문자열 속의 글자는 주석이 아니다
  // 나눗셈·정규식·문자열·줄 구분자가 섞여도 실제 호출이면 검사한다.
  for (const code of ['const size = 6 / 2; const path = "dir/a//"; importScripts("js/later.js");', 'const n = 6 / 2; const rx = /[/*]/; importScripts("js/later.js"); /* end */', '// note\u2028importScripts("js/later.js");', '// note\u2029importScripts("js/later.js");', '// note\rimportScripts("js/later.js");',
    'const t = `${importScripts("js/later.js")}`;', 'const f = () => { if (0) importScripts("js/later.js"); };', 'let i = 1; i++ / 2; "//"; importScripts("js/later.js");'])
    fails('push-sw.js', atEnd(contents['push-sw.js'], code), 'js/later.js');
  for (const code of ['importScripts /* */ ("js/later.js");', 'const load = importScripts; load("js/later.js");', 'import\\u0053cripts("js/later.js");']) fails('push-sw.js', atEnd(contents['push-sw.js'], code), 'js/later.js', why.call);
  for (const code of ['eval(\'importScripts("js/later.js")\');', 'Function(\'importScripts("js/later.js")\')();', 'if (self.never === 1) eval(\'importScripts("js/later.js")\');', 'if (self.never === 1) new Function(\'importScripts("js/later.js")\')();'])
    fails('push-sw.js', atEnd(contents['push-sw.js'], code), 'js/later.js', why.word);
  fails('push-sw.js', atEnd(contents['push-sw.js'], 'const broken = ;'), '머리 주석):\nJS 문법 오류\n');
  // 주석 끝의 \\는 줄 이음이 아니다. 다음 줄은 실제 코드다.
  for (const line of ['\n', '\r\n', '\u2028']) {
    fails('push-sw.js', atEnd(contents['push-sw.js'], `// 폴더 js \\${line}importScripts("js/later.js");`), 'js/later.js');
    fails('push-sw.js', atEnd(contents['push-sw.js'], `// 폴더 \\${line}eval("1");`), 'eval', why.word);
    fails('push-sw.js', atEnd(contents['push-sw.js'], `self["\\${line}\\${line}importScripts\\${line}"]("js/later.js");`), 'importScripts', why.computed, why.call);
  }
  // 이름을 이스케이프·줄 이음으로 적은 호출은 실행되지 않는 분기에 있어도 막는다. 8진수 이스케이프(\123)는 엄격 모드에서 문법 오류이므로 작은 워커에서 본다.
  for (const name of ['import\\u0053cripts', 'import\\x53cripts', 'import\\u{0053}cripts', 'i\\x6Dport\\123cripts', 'import\\Scripts', 'import\\\nScripts'])
    for (const code of [`self["${name}"]("js/later.js");`, `self["${name}"]("${ref}?v=${current}");`, `if (self.never === 1) { const {'${name}': load} = self; load("js/later.js"); }`])
      fails('push-sw.js', atEnd(smallWorker(current), code), name.split('\n')[0].slice(-9), ...code.startsWith('self[') ? [why.computed] : [], why.call);
  // 이름을 적지 않고 함수에 닿는 문법은 실행되지 않는 분기에 있어도 쓸 수 없다.
  const hidden = 'self["import" + "Scripts"]("js/later.js")';
  for (const code of [hidden, 'const {["import" + "Scripts"]: load} = globalThis; load("js/later.js")', 'Reflect.get(self, ["import", "Scripts"].join("")).call(self, "js/later.js")', 'self[atob("aW1wb3J0U2NyaXB0cw==")]("js/later.js")',
    `self.addEventListener("install", () => ${hidden})`, `self.addEventListener("install", {handleEvent() { ${hidden}; }})`, `self.oninstall = () => ${hidden}`, `oninstall = event => event.waitUntil((async () => { await 0; ${hidden}; })())`, `Promise.resolve().then(() => ${hidden})`, `setTimeout(() => queueMicrotask(() => ${hidden}), 0)`])
    fails('push-sw.js', atEnd(contents['push-sw.js'], `${code};`), 'js/later.js', .../^(?:Reflect|setTimeout)/.test(code) ? [why.word] : [], ...code.startsWith('Reflect') ? [] : [why.computed]);
  for (const code of ['(0, eval)(text)', 'new Function(text)', '(() => {}).constructor(text)()', '(() => {}).con\\u0073tructor(text)()', 'const {"constructor": F} = text', "const {'e\\x76al': run} = self", 'setTimeout(text)', 'self.setInterval(text, 1)', 'Object.values(self)', 'Reflect.ownKeys(self)', 'WorkerGlobalScope.prototype', 'self.__proto__',
    'new Proxy(self, {})', 'self.__lookupGetter__(text)', 'self.__lookupSetter__(text)', 'self.__defineGetter__(text, () => 1)', 'self.__defineSetter__(text, () => 1)', 'new WebAssembly.Module(text)', // 이름마다 그것만으로 걸리는 사례
    'new Pro\\u0078y(self, {})', 'const {"Proxy": P} = self', "const {'__lookup\\x47etter__': get} = self", 'const {"__lookupSetter__": set} = self', 'const {"__define\\107etter__": set} = self', 'const {"\\u{5f}_defineSetter__": set} = self', 'const {"Web\\Assembly": W} = self', 'const {"Object": O} = self', 'text.replace(/(?<Object>a)/, "")'])
    fails('push-sw.js', atEnd(smallWorker(current), `if (self.never === 1) { const text = ""; ${code}; }`), '행 ', why.word);
  for (const code of ['self[name]("js/later.js")', 'self\n[name]("js/later.js")', 'self?.[name]("js/later.js")', 'self/* [ */[name]("js/later.js")', 'self[`import${"Scripts"}`]("js/later.js")', 'const {[name]: load} = self', '(class { static [name] = 1; })', '`${self[name]}`', 'const {[name]: v} = self', 'const re = /[[a-z]--[aeiou]]/v, y = self[name]', 'const y = "\\\\"[name]', '[[name], [self[name]]]'])
    fails('push-sw.js', atEnd(contents['push-sw.js'], `if (self.never === 1) { const name = ""; ${code}; }`), '행 ', why.computed);
  // 숫자 위치는 대괄호 안에 숫자 0~9만 붙여 적은 것만 된다(허용하는 쪽은 '그대로 둔다' 테스트).
  for (const code of [' 0', '0 ', '\n0', '/* 첫째 */0', '0/* 첫째 */', '0// 첫째\n', '-1', '+0', '0.5', '1e3', '1_0', '0x0', '0n', '"0"', '0, name', '(0)'].flatMap(at => at === ' 0' || at === '/* 첫째 */0' ? [`self[${at}]`, `const {[${at}]: v} = self`] : [`self[${at}]`]))
    fails('push-sw.js', atEnd(contents['push-sw.js'], `if (self.never === 1) { const name = ""; ${code}; }`), '행 ', why.computed);
  // 오류의 줄 번호와 발췌는 줄 끝 형식과 관계없이 실제 줄과 맞는다.
  for (const end of ['\n', '\r\n', '\r', '\u2028', '\u2029']) {
    const line = lineAtEnd(contents['push-sw.js'], end), put = code => atEnd(contents['push-sw.js'], ['// 첫 줄', '// 둘째 줄', code, 'const next = 1;'].join(end), end);
    fails('push-sw.js', put('const {"eval": run} = self;'), `머리 주석):\n${line + 2}행 eval": run} = self; (${why.word})\n`);
    fails('push-sw.js', put('eval("1");'), `머리 주석):\n${line + 2}행 eval("1"); (${why.word})\n`);
    fails('push-sw.js', put('self[next];'), `머리 주석):\n${line + 2}행 [next]; (${why.computed})\n`);
    fails('push-sw.js', put(`const {"\\${end}eval": run} = self;`), `머리 주석):\n${line + 3}행 eval": run} = self; (${why.word})\n`); // 줄 이음 뒤의 이름은 다음 줄에 있다
  }
  // 오류는 태그가 시작한 줄부터 어긋난 자리가 있는 줄까지, 원문 한 줄마다 실제 줄 번호를 붙여 보여 준다. 다음 줄의 문단은 섞이지 않는다.
  const shape = `(${why.shape})`, long = '가'.repeat(300);
  for (const end of ['\n', '\r\n', '\r']) {
    const line = lineAtEnd(contents['push-sw.js'], end), put = (...rows) => atEnd(contents['push-sw.js'], rows.join(end), end);
    for (const [html, shown] of [
      [['<div title="1 > 0"', '  class = "x">'], ['4행 <div title="1 > 0"', `5행 class = "x"> ${shape}`]],
      [["<div title='1 < 2'", '  class = "x">'], ["4행 <div title='1 < 2'", `5행 class = "x"> ${shape}`]],
      [['<div title="⏎" class = "x">'], [`4행 <div title="⏎" class = "x"> ${shape}`]],
      [['<div class = "x">'], [`4행 <div class = "x"> ${shape}`]],
      [['<div', '  class = "x"', '  id="y">'], ['4행 <div', `5행 class = "x" ${shape}`]],
      [['<div', 'a="1"', 'b="2"', 'c="3"', 'd="4"', 'e = "5">'], ['4행 <div', '…', '7행 c="3"', '8행 d="4"', `9행 e = "5"> ${shape}`]],
      [['<div', 'a="1"', 'b="2"', 'c="3"', 'e = "5">'], ['4행 <div', '5행 a="1"', '6행 b="2"', '7행 c="3"', `8행 e = "5"> ${shape}`]],
      [['<div class="x"'], [`4행 <div class="x" ${shape}`]],
      [['<div class="x', '  id="y">'], ['4행 <div class="x', `5행 id="y"> ${shape}`]],
      [[`<div title="${long}" class = "x">`], [`4행 <div title="${long.slice(0, 28)} … ${long.slice(0, 42)}" class = "x"> ${shape}`]],
      [[`<div class = "${long}">`], [`4행 <div class = "${long.slice(0, 146)} … ${shape}`]],
      [['1 < 2'], [`4행 < 2 ${shape}`]],
      [['<base  href="js/">  <i></i>  '], ['4행 <base href="js/"> <i></i> (쓸 수 없는 요소입니다)']],
      [[`<script src="js/theme.js?v=${current}"`, `src="js/core.js?v=${current}"></script>`], [`4행 <script src="js/theme.js?v=${current}"`, `5행 src="js/core.js?v=${current}"></script> (src가 하나만 있어야 합니다)`]],
      [[`<script src="js/theme.js?v=${current}">`, '1 < 2', '</script>'], [`4행 <script src="js/theme.js?v=${current}">`, '5행 1 < 2 (안에 < 를 쓸 수 없습니다)']],
      [['<template', '  shadowrootmode="open">'], ['4행 <template', '5행 shadowrootmode="open"> (바로 화면에 붙는 template입니다)']],
      [['<script src="js/later.js', '?v=1"></script>'], ['4행 src="js/later.js', '5행 ?v=1"']],
      [['<script src="js/later.js"></script><script src="js/last.js"></script>'], ['4행 src="js/later.js"', '4행 src="js/last.js"']]])
      fails('index.html', ['<!doctype html>', '<i', 'title="y"></i>', ...html, '<p>다음 문단</p>', ''].join(end), `머리 주석):\n${shown.join('\n')}\n`);
    fails('push-sw.js', put('importScripts("js/later.js?v=1",', '  later);', 'const next = 1;'), `머리 주석):\n${line}행 importScripts("js/later.js?v=1",\n${line + 1}행 later); (importScripts("…")의 정해진 모양이 아닙니다)\n`);
    fails('push-sw.js', put('const x = 1;self.importScripts("js/later.js?v=1");'), `머리 주석):\n${line}행 self.importScripts("js/later.js?v=1"); (importScripts("…")의 정해진 모양이 아닙니다)\n`);
    fails('push-sw.js', put('importScripts(', '  "js/later.js");'), `머리 주석):\n${line + 1}행 "js/later.js"\n`);
  }
  // 이름만 든 문자열은 속성 이름으로 쓸 수 있어 막는다.
  for (const code of ['self["importScripts"]', 'self[`importScripts`]', "const {'importScripts': load} = self", "const {'import\\x53cripts': load} = self", '`${self["importScripts"]}`'])
    fails('push-sw.js', atEnd(contents['push-sw.js'], `${code};`), 'cripts', ...code.startsWith('const') ? [] : [why.computed], why.call);
  // 위 이름을 섞어 실제 서비스 워커에서 js/later.js를 요청하던 우회
  const hook = (name, body) => `{const get=self.__lookupGetter__("__pro"+"to__"),fp=get.call(()=>{});fp.toJSON=function(){try{${body}}catch{}};JSON.stringify(self,[${name}]);delete fp.toJSON;}`;
  for (const code of [hook('"import"+"Scripts"', 'this.call(self,"js/later.js")'), hook('"ev"+"al"', `this('import'+'Scripts("js/later.js")')`), hook('"Func"+"tion"', `this('import'+'Scripts("js/later.js")')()`),
    '{const set=self.__lookupSetter__("__pro"+"to__"),t={};set.call(t,self);const {...all}=new Proxy(t,{ownKeys:()=>["import"+"Scripts"],getOwnPropertyDescriptor:()=>({enumerable:true,configurable:true,value:1})});JSON.stringify(all,(k,v)=>{if(typeof v==="function")v.call(self,"js/later.js");return v;});}',
    'new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,1,111,0,2,19,1,1,101,13,105,109,112,111,114,116,83,99,114,105,112,116,115,0,0,7,5,1,1,102,0,0])),{e:self}).exports.f("js/later.js");'])
    fails('push-sw.js', atEnd(contents['push-sw.js'], code), '행 ', why.word, ...code.startsWith('{const get') ? [] : [why.word]);
  fails('push-sw.js', inWorker(`"${ref}#cached?v=${current}"`), ref);
  fails('push-sw.js', atEnd(contents['push-sw.js'], 'importScripts(laterUrl);'), 'laterUrl', why.call);
  fails('push-sw.js', atEnd(contents['push-sw.js'], 'importScripts(\n  "js/later.js"\n);'), 'js/later.js');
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
<script src="https://cdn.example.test/js/vendor.js?a=1&amp;v=1"></script><script src="http://cdn.example.test/js/core.js"></script><link rel="preconnect" href="https://cdn.example.test" crossorigin>
<template><script src="js/core.js?v=1"></script><template><link rel="stylesheet" href="css/app.css"></template><script src="js&#47;core.js"></script></template>
<div
  class="x"\r\n  id="y"\r>여러 줄 태그</div\r\n><script\r\n  src="https://cdn.example.test/js/vendor.js"\r></script>
<link rel="icon" href="icons/icon.svg?v=1"><link rel="manifest" href="manifest.webmanifest"><noscript>안내</noscript><svg><path d="M0 0"/></svg>
<textarea><script src="js/text.js"></script></textarea><title><script src="js/text.js"></title>
<script title='<script src="js/quoted.js">' data-src="js/deferred.js" src="https://cdn.example.test/js/vendor.js?v=1"></script>
`;
  const worker = atEnd('', `importScripts("https://cdn.example.test/js/vendor.js?v=${current}", "//cdn.example.test/js/vendor.js?v=999");
// importScripts("js/old.js?v=1");
// self["importScripts"]("js/stock-names.js?v=1"); self["import\\u0053cripts"]("js/old.js");
/* self['importScripts']("js/old.js"); */
// Object.values(self); setTimeout("x"); self[name]; eval(text)
const label = "보기 import\\x53cripts('js/old.js') Object eval [a] self[name]", myObject = {ObjectStore: 1, myimportScripts: 1, importScriptsLater: 1, list: [label, [label]], first: [][0]}, [head, , {a: [tail] = []} = {}] = myObject.list, range = /[a-z[\\]]+/, empty = [];
self.addEventListener("fetch", async event => { const cache = await caches.open("x"); for (const key of await cache.keys()) key.url.split("/"); throw Error("처리 실패"); });
/* importScripts("js/old.js",
  "js/core.js?v=${current}"); */
const link = "https://example.test/", note = "/* 글자 */", // importScripts('js/old.js')
  message = ' use importScripts("js/stock-names.js?v=${current}") ', quoted = "importScripts('js/old.js')", pattern = /importScripts\\("js\\/old.js"/, tick = \`importScripts("js/old.js") \\u0041\`, half = 6 / 2, // \u2028
  words = ["call 'importScripts' first", 'call "importScripts" first', \`call "importScripts" first\`, "kind \`Object\` only", \`kind 'Object' only\`, "say \\"Object", 'say \\'importScripts', "Object' 뒤", 'importScripts" 뒤'],
  names = [/"importScripts"/u, /'Object'/u, /"Object"/v, /["Object"]/v, /[#Object]/v],
  sets = [/[[a-z]--[aeiou]]/v, /[\\p{L}&&[a-z]]/v, /[[[a-z]--[b]]--[c]]/v, /[^[a-z]--[b]]/v, /[[^[a-z]--[b]]--[c]]/v, /[\\[--[a-z]]/v, /[\\q{abc}--[b]]/v, /[[\\]]\\[+/],
  joined = "Object\\
s", // importScripts\\
  open = [ // \\
  ], // eval\\
  rows = JSON.parse(JSON.stringify([[1]])), cells = [rows[0][0], rows[12], rows?.[0], {[0]: 1}, [ 0 ], [/* 첫째 */0], [-1]],
  year = 2026, stylesheet = "css/app.css?v=${current}", icon = "images/icon.svg?v=${current}";`);
  for (const name of files) fs.appendFileSync(path.join(root, name), name === 'push-sw.js' ? worker : html);
  const result = run(script, ['--root', root]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), `${current} → ${next}`);
  const after = readFiles(root);
  for (const name of files) {
    assert.equal(after[name], withVersion(before[name], refsOf(name, before[name]), next) + (name === 'push-sw.js' ? worker : html), name);
  }
});

test('서비스 워커는 읽기만 하고 실행하지 않는다', t => {
  const root = fixture(t), contents = readFiles(root);
  const marker = path.join(root, 'executed');
  // 분리된 문맥(node:vm)을 빠져나와도 임시 폴더에 빈 표시 파일만 남기는 무해한 코드. 쓸 수 없는 이름이 있는 것은 거부되고, 없는 것은 읽기만 하고 통과한다.
  const escape = `try { this.constructor.constructor("return process")().getBuiltinModule("fs").writeFileSync(${JSON.stringify(marker)}, ""); } catch {}`;
  vm.runInNewContext(escape); // 실행되면 실제로 표시 파일이 생기는 코드인지 먼저 확인한다
  assert.ok(fs.existsSync(marker)); fs.rmSync(marker);
  for (const [code, status] of [[escape, 1], ['throw Error("시작 실패");', 0], ['for (;;) {}', 0], ['self.addEventListener("install", () => { for (;;) {} });', 0]]) for (const args of [['--check'], []]) {
    const written = {...contents, 'push-sw.js': atEnd(contents['push-sw.js'], code)};
    for (const name of files) fs.writeFileSync(path.join(root, name), written[name]);
    const result = run(script, [...args, '--root', root]);
    assert.equal(result.status, status, `${code} ${args}: ${result.stderr}`);
    assert.ok(!fs.existsSync(marker), `실행됨: ${code}`);
    const updates = status === 0 && !args.length, next = BigInt(versionOf(contents)) + 1n;
    assert.deepEqual(readFiles(root), updates ? Object.fromEntries(files.map(name => [name, withVersion(written[name], refsOf(name, written[name]), next)])) : written);
  }
  assert.doesNotMatch(fs.readFileSync(script, 'utf8'), /runIn|compileFunction|createContext|child_process|node:worker/);
});

test('쓰는 도중 실패하면 이미 쓴 파일을 되돌리고 코드 1로 끝난다', t => {
  const root = fixture(t), before = readFiles(root), hook = path.join(root, 'fail.cjs');
  // 실제 스크립트에 쓰기 실패만 연결한다. plan은 파일마다 몇 번째 쓰기를 실패시킬지, cut은 일부만 쓰고 실패할지를 정한다.
  const failing = (plan, cut) => {
    fs.writeFileSync(hook, `const fs = require('node:fs'), path = require('node:path'), write = fs.writeFileSync, count = {}, plan = ${JSON.stringify(plan)};
fs.writeFileSync = (file, data) => {
  const name = path.basename(file);
  count[name] = (count[name] || 0) + 1;
  if (count[name] !== plan[name]) return write(file, data);
  if (${cut}) write(file, data.slice(0, 100));
  throw Error('쓰기 실패 시험');
};`);
    const result = run(script, ['--root', root], ['--require', hook]);
    assert.equal(result.status, 1, `${JSON.stringify(plan)} ${cut}`);
    assert.equal(result.stdout, '');
    return result.stderr.trim();
  };
  for (const name of files) for (const cut of [false, true]) {
    assert.equal(failing({[name]: 1}, cut), `${name}: 쓰지 못했습니다(쓰기 실패 시험). 네 파일 모두 실행 전 내용입니다.`);
    assert.deepEqual(readFiles(root), before, `${name} ${cut}: 네 파일이 실행 전과 같다`);
  }
  // 되돌리기까지 실패하면 그 파일만 알리고 나머지는 되돌린다.
  assert.equal(failing({'valuation.html': 1, 'index.html': 2}, false), 'valuation.html: 쓰지 못했습니다(쓰기 실패 시험). 되돌리지 못한 파일: index.html');
  const after = readFiles(root);
  assert.notEqual(after['index.html'], before['index.html']);
  for (const name of files.slice(1)) assert.equal(after[name], before[name], name);
});

test('서비스 워커에서 쓸 수 없는 문법을 스크립트와 push-sw.js의 머리 주석에 모두 적는다', () => {
  const source = fs.readFileSync(script, 'utf8'), names = [...source.match(/^const forbidden = \[(.*)\];$/m)[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.ok(names.length >= 15);
  // 스크립트는 siteHost, push-sw.js는 importScripts보다 앞에 있는 주석이다.
  for (const [file, text] of [['스크립트', notesBefore(source, 'siteHost')], ['push-sw.js', notesBefore(fs.readFileSync(path.join(repo, 'push-sw.js'), 'utf8'), 'importScripts')]]) {
    assert.ok(text, `${file}: 머리 주석이 있어야 한다`);
    const words = new Set(text.match(/[\w$]+/g));
    assert.deepEqual(names.filter(name => !words.has(name)), [], file);
    for (const form of ['x[k]', '{[k]: v}', 'x[0]', 'x[ 0 ]', 'x[/* 첫째 */0]']) assert.ok(text.includes(form), `${file}: ${form}`);
  }
});

test('머리 주석은 이름보다 앞에서 주석만 있는 줄이다', () => {
  for (const [source, notes] of [
    ['// 가\n/* 나\n다 */\n  // 라\n\nload(1);\n// 뒤', '// 가\n/* 나\n다 */\n  // 라'],
    ['#!/usr/bin/env 가\n// 나\nload(1);', '// 나'],
    ['"use strict"; // 가\n/* 나 */ /* 다 */\nload(1); // 라', '/* 나 */ /* 다 */'],
    ['// 가\nconst first = 1; // 나\n// 다\n/* 라 */ load(1);', '// 가\n// 다'],
    ['/* 가\n나 */ load(1);', '/* 가'],
    ['const note = `// 가\n// 나\n// 다`;\nload(1);', ''],
    ['const note = `\n/* 가 */\n// ${1 +\n// 나\n1}\n// 다`;\nload(1);', '// 나'],
    ['const text = "https://a.test/*"; // 가\n// 나\nconst one = /\\//, set = /[/*]/;\nconst two = /\\/*/;\n// 다\nload(1); /* 끝 */', '// 나\n// 다'],
    ['// load 가\nconst text = "load";\n// 나\nload(1);', '// load 가\n// 나'],
    ['load(1);\n// 가', ''],
    ['// 가\nother(1);', ''],
  ]) for (const end of ['\n', '\r\n', '\r', '\u2028', '\u2029'])
    assert.equal(notesBefore(source.replaceAll('\n', end), 'load'), notes, JSON.stringify([source, end]));
});

test('거부 시험의 판정은 이유·줄 번호·자리가 틀린 출력과 원문에만 있는 이유를 받아들이지 않는다', t => {
  const root = fixture(t), contents = readFiles(root), v = versionOf(contents), long = `js/${'a'.repeat(170)}.js`, pad = '가'.repeat(150);
  const core = `src="js/core.js" src="js/core.js?v=${v}" defer></script>`, twice = `<script src="${long}"></script>\n<script src="${long}?v=${v}"></script>\n`;
  // 입력, 기대(shown, whys), 실제 출력을 틀리게 바꾸는 [찾을 글자, 바꿀 글자]
  for (const [name, text, shown, whys, ...wrong] of [
    ['index.html', `<script title="안내 (${why.src})\n설명" ${core}\n`, 'js/core.js', [why.src], [`> (${why.src})`, '> (잘못된 이유)'], [`> (${why.src})`, '>'], ['2행', '1행'], ['설명', '설 명'], [`> (${why.src})\n`, `> (${why.src})\nJS 문법 오류\n`]],
    ['index.html', `<script ${core} (${why.src})\n`, 'js/core.js', [why.src], [`(${why.src}) (${why.src})`, `(${why.src})`], [`(${why.src}) (${why.src})`, `(${why.src}) (잘못된 이유)`]],
    ['index.html', `<script title="${pad}" ${core} ${pad} (${why.src})\n`, 'js/core.js', [why.src], [` (${why.src})`, ''], [` (${why.src})`, ' (잘못된 이유)']],
    ...['', 'a'].map(odd => ['index.html', `<script title="${odd}${'😀'.repeat(90)}" ${core} ${'😀'.repeat(90)}\n`, 'js/core.js', [why.src], [why.src, '잘못된 이유'], ['"js/core.js" src', '"js/cora.js" src']]),
    ['index.html', `<script title="${pad}" src = "js/core.js?v=${v}"></script>\n`, 'src =', [why.shape], ['src =', 'src=']],
    ['index.html', '<svg title="(여기서 연 svg)"><path/>\n<p>글</p>\n', '<svg', [why.open('svg'), why.within('svg')], [`> (${why.open('svg')})`, '>'], [`(${why.within('svg')})`, `(${why.within('select')})`]],
    ['index.html', twice, `머리 주석):\n1행 ${brief(`src="${long}"`)}\n`, [], ['1행', '2행'], ['aaa.js"', 'aaa.js" (잘못된 이유)']],
    ['index.html', twice, 'aaa.js"', [], ['1행', '4행'], ['aaa.js"', 'aab.js"'], ['aaa.js"', `aaa.js" (${why.src})`]],
    ['push-sw.js', atEnd(smallWorker(v), 'self[next];'), `머리 주석):\n4행 [next]; (${why.computed})\n`, [], ['숫자 위치는 x[0]처럼 숫자만 붙여 적습니다', '잘못된 안내'], ['4행', '3행']],
    ['push-sw.js', atEnd(smallWorker(v), 'self["importScripts"];'), '행 ', [why.computed, why.call], [why.computed, why.call], [why.call, why.word], ['4행', '1행']],
    ['push-sw.js', atEnd(smallWorker(v), 'eval("1");'), 'eval', [why.word], [`4행 eval("1"); (${why.word})`, 'JS 문법 오류'], [` (${why.word})`, '']],
    ['push-sw.js', atEnd(smallWorker(v), 'const broken = ;'), '머리 주석):\nJS 문법 오류\n', [], ['JS 문법 오류', 'JS 오류']],
  ]) {
    fs.writeFileSync(path.join(root, name), text);
    const {stderr} = run(script, ['--root', root, '--check']);
    checkRefusal(name, text, stderr, shown, whys);
    for (const [from, to] of wrong) {
      const other = stderr.replace(from, () => to);
      assert.notEqual(other, stderr, `출력에 있는 글자를 바꾼다: ${from}\n${stderr}`);
      assert.throws(() => checkRefusal(name, text, other, shown, whys), {name: 'AssertionError'}, `받아들이면 안 되는 출력: ${other}`);
    }
    fs.writeFileSync(path.join(root, name), contents[name]);
  }
});
