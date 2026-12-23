// 세 HTML과 push-sw.js의 로컬 자산 버전을 확인하고 함께 +1 한다.
// 사용: node scripts/bump-asset-version.cjs [--check] [--root <폴더>]
const fs = require('node:fs');
const path = require('node:path');

const files = ['index.html', 'assets.html', 'valuation.html', 'push-sw.js'];

const blank = text => text.replace(/[^\r\n]/g, ' ');
// 브라우저가 읽는 값으로 바꾼다. HTML 문자 참조는 숫자(&#47; &#x2F;, 세미콜론 생략 포함)와 ASCII 문자가 되는 이름 전부이며, 그 밖의 이름은 로컬 경로가 될 수 없어 그대로 둔다.
const named = {Tab: '\t', NewLine: '\n', excl: '!', quot: '"', QUOT: '"', num: '#', dollar: '$', percnt: '%', amp: '&', AMP: '&', apos: "'", lpar: '(', rpar: ')', ast: '*', midast: '*', plus: '+', comma: ',', period: '.', sol: '/', colon: ':', semi: ';', lt: '<', LT: '<', equals: '=', gt: '>', GT: '>', quest: '?', commat: '@', lsqb: '[', lbrack: '[', bsol: '\\', rsqb: ']', rbrack: ']', Hat: '^', lowbar: '_', UnderBar: '_', grave: '`', DiacriticalGrave: '`', fjlig: 'fj', lcub: '{', lbrace: '{', verbar: '|', vert: '|', VerticalLine: '|', rcub: '}', rbrace: '}'};
const codePoint = number => number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : '\ufffd';
const htmlValue = text => text.replace(/&(?:#(?:x([\da-f]+)|(\d+));?|([a-z]+);|(amp|lt|gt|quot)(?![\da-z=;]))/gi, (whole, hex, decimal, name, bare) =>
  hex || decimal ? codePoint(parseInt(hex || decimal, hex ? 16 : 10)) : named[name || bare] ?? whole);
const jsValue = text => text.replace(/\\(?:x([\da-f]{2})|u([\da-f]{4})|u\{([\da-f]+)\}|(\r\n|[\s\S]))/gi, (_, x, u, brace, char) =>
  char === undefined ? codePoint(parseInt(x || u || brace, 16)) : /[\r\n]/.test(char) ? '' : ({t: '\t', n: '\n', r: '\r'})[char] ?? char);
// 실제로 불러오는 로컬 css·js 참조 목록. 검사와 갱신이 이 목록 하나를 함께 쓴다.
// HTML은 link의 href와 script의 src, 서비스 워커는 importScripts의 인수이며 주석과 다른 출처의 주소는 뺀다. 로컬인지는 브라우저가 읽는 값으로 판단한다.
// 정해진 형식(href="css/…?v=숫자", src="js/…?v=숫자", 서비스 워커는 "js/…?v=숫자")이면 version과 숫자의 위치를 담고, 아니면 version이 없다.
function localRefs(name, text) {
  const found = []; // {source: 원문, value: 브라우저가 읽는 주소, index: 원문 위치}
  const add = (source, raw, index, decode) => found.push({source, value: decode(raw.replace(/^(["'`])([\s\S]*)\1$/, '$2')), index});
  if (name === 'push-sw.js') {
    // 주석은 같은 길이의 빈칸으로 지워 위치를 지키고, 문자열 안의 importScripts 글자는 호출로 보지 않는다.
    const strings = [];
    const code = text.replace(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|`(?:\\.|[^`\\])*`/g, (part, at) => {
      if (part[0] === '/') return blank(part);
      strings.push([at, at + part.length]);
      return part;
    });
    for (const call of code.matchAll(/\bimportScripts\s*\(((?:"[^"]*"|'[^']*'|`[^`]*`|[^"'`)])*)\)/g)) {
      if (strings.some(([start, end]) => start < call.index && call.index < end)) continue;
      const from = call.index + call[0].length - 1 - call[1].length;
      const rest = call[1].replace(/"[^"]*"|'[^']*'|`[^`]*`/g, (part, at) => {
        if (/^`[\s\S]*\$\{/.test(part)) return part;
        add(part, part, from + at, jsValue);
        return '';
      });
      if (/[^\s,]/.test(rest)) throw Error(`${name}: importScripts의 인수는 문자열이어야 버전을 확인할 수 있습니다: ${rest.trim()}`);
    }
  } else {
    // 주석과 script·style·title·textarea의 글자 내용은 태그로 읽지 않는다. 같은 속성이 겹치면 브라우저처럼 첫 번째만 쓴다.
    for (const tag of text.matchAll(/<!--(?:-?>|[\s\S]*?(?:--!?>|$))|(<(script|style|title|textarea)(?=[\s\/>])(?:"[^"]*"|'[^']*'|[^"'>])*>)(?:[\s\S]*?(?=<\/\2[\s\/>])|[\s\S]*)|<(\/?[a-z][^\s\/>]*)(?:"[^"]*"|'[^']*'|[^"'>])*>/gi)) {
      const wanted = {script: 'src', link: 'href'}[(tag[2] || tag[3] || '').toLowerCase()], open = tag[1] || tag[0];
      if (!wanted) continue;
      const from = open.search(/[\s\/]/);
      if (from < 0) continue;
      const attr = [...open.slice(from, -1).matchAll(/([^\s"'<>\/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g)].find(match => match[1].toLowerCase() === wanted);
      if (attr?.[2]) add(attr[0], attr[2], tag.index + from + attr.index, htmlValue);
    }
  }
  const base = 'https://local.invalid/app/';
  return found.flatMap(({source, value, index}) => {
    let url, file;
    try { url = new URL(value, base + name); } catch { return []; }
    try { file = decodeURIComponent(url.pathname); } catch { file = url.pathname; }
    if (url.origin !== new URL(base).origin || !/\.(?:css|js|mjs)$/i.test(file) && !/^\/(?:app\/)?(?:css|js)\//i.test(file)) return [];
    const exact = (name === 'push-sw.js' ? /^("js(?:\/[\w-][\w.-]*)+\?v=)(\d+)"$/ : /^((?:href|src)="(?:css|js)(?:\/[\w-][\w.-]*)+\?v=)(\d+)"$/).exec(source);
    return [exact ? {source, version: exact[2], start: index + exact[1].length, end: index + exact[1].length + exact[2].length} : {source}];
  });
}

function main(args) {
  let root = path.resolve(__dirname, '..');
  let check = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--check') check = true;
    else if (args[i] === '--root' && args[i + 1] && !args[i + 1].startsWith('--')) root = path.resolve(args[++i]);
    else throw Error('사용법: node scripts/bump-asset-version.cjs [--check] [--root <폴더>]');
  }

  // 모든 파일을 읽고 검증한 뒤에만 쓴다. 형식이 다르거나 버전이 섞이거나 참조가 없으면 아무것도 바꾸지 않는다.
  const snapshots = files.map(name => {
    const file = path.join(root, name);
    const text = fs.readFileSync(file, 'utf8');
    const refs = localRefs(name, text);
    const invalid = refs.filter(ref => !ref.version);
    if (invalid.length) throw Error(`${name}: ?v=숫자가 없거나 형식이 다른 로컬 참조가 있습니다: ${invalid.map(ref => ref.source).join(', ')}`);
    if (!refs.length) throw Error(`${name}: 로컬 ?v= 참조가 없습니다.`);
    return {name, file, text, refs, versions: [...new Set(refs.map(ref => ref.version))]};
  });
  const versions = [...new Set(snapshots.flatMap(snapshot => snapshot.versions))];
  if (versions.length !== 1) {
    throw Error(`버전 불일치: ${snapshots.map(({name, versions}) => `${name}=${versions.join(', ')}`).join('; ')}`);
  }

  const current = versions[0];
  if (check) {
    console.log(`${current} (일치)`);
    return;
  }
  const next = String(BigInt(current) + 1n);
  for (const {file, text, refs} of snapshots) {
    let out = '', at = 0;
    for (const {start, end} of refs) { out += text.slice(at, start) + next; at = end; }
    fs.writeFileSync(file, out + text.slice(at));
  }
  console.log(`${current} → ${next}`);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
