// 세 HTML과 push-sw.js의 로컬 자산 버전을 확인하고 함께 +1 한다.
// 사용: node scripts/bump-asset-version.cjs [--check] [--root <폴더>]
const fs = require('node:fs');
const path = require('node:path');

const files = ['index.html', 'assets.html', 'valuation.html', 'push-sw.js'];

const blank = text => text.replace(/[^\r\n]/g, ' ');
// 실제로 불러오는 로컬 css·js 참조 목록. 검사와 갱신이 이 목록 하나를 함께 쓴다.
// HTML은 link·script 태그의 href·src, 서비스 워커는 importScripts의 인수이며 주석과 다른 출처의 주소는 뺀다.
// 정해진 형식(href="css/…?v=숫자", src="js/…?v=숫자", 서비스 워커는 "js/…?v=숫자")이면 version과 숫자의 위치를 담고, 아니면 version이 없다.
function localRefs(name, text) {
  const found = []; // {source: 원문, value: 따옴표를 뺀 주소, index: 원문 위치}
  const add = (source, raw, index) => found.push({source, value: raw.replace(/^(["'`])([\s\S]*)\1$/, '$2'), index});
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
      const rest = call[1].replace(/"[^"]*"|'[^']*'|`[^`]*`/g, (part, at) => { add(part, part, from + at); return ''; });
      if (/[^\s,]/.test(rest)) throw Error(`${name}: importScripts의 인수는 문자열이어야 버전을 확인할 수 있습니다: ${rest.trim()}`);
    }
  } else {
    const html = text.replace(/<!--[\s\S]*?(?:-->|$)/g, blank);
    for (const tag of html.matchAll(/<(?:link|script)(?=[\s\/])(?:"[^"]*"|'[^']*'|[^"'>])*>/gi)) {
      const from = tag.index + tag[0].search(/[\s\/]/);
      for (const attr of html.slice(from, tag.index + tag[0].length - 1).matchAll(/([^\s"'<>\/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g))
        if (/^(?:href|src)$/i.test(attr[1]) && attr[2]) add(attr[0], attr[2], from + attr.index);
    }
  }
  const base = 'https://local.invalid/app/';
  return found.flatMap(({source, value, index}) => {
    let url;
    try { url = new URL(value, base + name); } catch { return []; }
    if (url.origin !== new URL(base).origin || !/\.(?:css|js|mjs)$/i.test(url.pathname) && !/^\/(?:app\/)?(?:css|js)\//i.test(url.pathname)) return [];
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
