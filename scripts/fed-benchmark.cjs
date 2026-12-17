// FRED's CSV endpoint is keyless. No user input may select an arbitrary URL.
const validDate=date=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&new Date(date).toJSON()?.slice(0,10)===date;
async function readFred(series,fetcher=fetch){
  if(!['DEXKOUS','NASDAQXNDX'].includes(series))throw Error('unapproved-series');
  const response=await fetcher(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${series}&cosd=2020-12-01`,{
    signal:AbortSignal.timeout(30000),credentials:'omit'
  });
  if(!response.ok)throw Error(`fred-http-${response.status}`);
  const lines=(await response.text()).trim().split(/\r?\n/);
  if(![`observation_date,${series}`,`DATE,${series}`].includes(lines.shift()))throw Error('invalid-fred-header');
  const rows=[];
  for(const line of lines){
    const fields=line.split(','), [date,raw]=fields, previous=rows.at(-1);
    if(fields.length!==2||!validDate(date)||date<'2020-12-01'||previous&&date<=previous.date)throw Error('invalid-fred-date');
    const close=raw==='.'||raw===''?null:Number(raw);
    if(close!==null&&(!/^\d+(?:\.\d+)?$/.test(raw)||!Number.isFinite(close)||close<=0))throw Error('invalid-fred-observation');
    rows.push({date,close});
  }
  if(!rows.length)throw Error('empty-fred-series');
  return rows;
}
module.exports={readFred};
