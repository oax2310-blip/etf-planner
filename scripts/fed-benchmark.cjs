// FRED 공식 API(선택 키) 또는 키 없는 공개 CSV. 계열·호스트는 고정하고 오류에 키나 응답 본문을 남기지 않는다.
const START='2020-12-01';
const validDate=date=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&new Date(date).toJSON()?.slice(0,10)===date;
function validateRow(date,raw,rows){
  const previous=rows.at(-1);
  if(!validDate(date)||date<START||(previous&&date<=previous.date))throw Error('invalid-fred-date');
  const close=raw==='.'||raw===''?null:Number(raw);
  if(close!==null&&(typeof raw!=='string'||!/^\d+(?:\.\d+)?$/.test(raw)||!Number.isFinite(close)||close<=0))throw Error('invalid-fred-observation');
  rows.push({date,close});
}
function parseCsv(body,series,rows){
  const lines=body.trim().split(/\r?\n/);
  if(![`observation_date,${series}`,`DATE,${series}`].includes(lines.shift()))throw Error('invalid-fred-header');
  for(const line of lines){
    const fields=line.split(',');
    if(fields.length!==2)throw Error('invalid-fred-date');
    validateRow(...fields,rows);
  }
}
function parseJson(body,rows){
  if(!Array.isArray(body?.observations))throw Error('invalid-fred-json');
  if(Number.isFinite(body.count)&&body.count>body.observations.length)throw Error('truncated-fred-series');
  // API는 문자열 값을 준다. 빈 날짜·값, 중복·역순 날짜는 CSV와 같은 규칙으로 검사한다.
  for(const record of body.observations){
    if(typeof record?.date!=='string'||typeof record?.value!=='string')throw Error('invalid-fred-json');
    validateRow(record.date,record.value,rows);
  }
}
function safeDiag(mode,response,apiKey){
  // 자유 형식 헤더의 URL·여러 줄·긴 값·키 원문/인코딩 값은 통째로 생략한다.
  const denied=apiKey?[apiKey,encodeURIComponent(apiKey),new URLSearchParams({k:apiKey}).toString().slice(2)].map(s=>s.toLowerCase()):[];
  const headers=[];
  for(const name of ['server','content-type','cf-ray','x-location','x-cache','retry-after']){
    const value=response.headers?.get?.(name);
    if(typeof value==='string'&&value.length<=60&&!/[\r\n]/.test(value)&&/^[a-z0-9][a-z0-9 ._+;=/()-]*$/i.test(value)
      &&!value.includes('//')&&!denied.some(key=>value.toLowerCase().includes(key)))headers.push(`${name}=${value}`);
  }
  return `[${[mode,...headers].join('; ')}]`;
}
async function readFred(series,fetcher=fetch,env=process.env){
  if(!['DEXKOUS','NASDAQXNDX'].includes(series))throw Error('unapproved-series');
  const apiKey=typeof env?.FRED_API_KEY==='string'?env.FRED_API_KEY.trim():'';
  const mode=apiKey?'api':'csv';
  const url=apiKey
    ?`https://api.stlouisfed.org/fred/series/observations?${new URLSearchParams({
      series_id:series,observation_start:START,file_type:'json',sort_order:'asc',limit:'100000',api_key:apiKey})}`
    :`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${series}&cosd=${START}`;
  let response;
  try{
    response=await fetcher(url,{
      signal:AbortSignal.timeout(30000),credentials:'omit',...(apiKey?{redirect:'error'}:{}),
      headers:{'User-Agent':'etf-planner-public-statistics/1.0',Accept:apiKey?'application/json':'text/csv,*/*;q=0.9'}
    });
  }catch{throw Error(`fred-${mode}-network-error`);}
  if(!response.ok)throw Error(`fred-http-${response.status} ${safeDiag(mode,response,apiKey)}`);
  let body;
  try{body=apiKey?await response.json():await response.text();}
  catch{throw Error(apiKey?'invalid-fred-json':'invalid-fred-csv');}
  const rows=[];
  if(apiKey)parseJson(body,rows);
  else parseCsv(body,series,rows);
  if(!rows.length)throw Error('empty-fred-series');
  return rows;
}
module.exports={readFred};
