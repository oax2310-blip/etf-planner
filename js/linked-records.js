// 저장소에서 체결 원본과 계좌 반영 키를 같은 선택으로 처리한다.
const linkedRecords=(()=>{
  const trades=pair=>pair?.assets?.allocation?.trades||{};
  const keys=(...pairs)=>[...new Set(pairs.flatMap(pair=>Object.keys(trades(pair))))].filter(plannerTradeKey);
  function sale(plan,index){return [!!plan.checked?.[index],plan.fills?.[index]??null];}
  function cut(item,index){return item.cuts?.[index]??null;}
  function buy(stage,index){
    return stage.done&&index===0?[stage.shares,stage.execPrice,stage.partial,stage.plannedShares]:stage.buys?.[index]??null;
  }
  function owners(planner,kind){
    if(kind==="sell")return planner?.plans||[];
    const rebuy=planner?.rebuy;
    return Array.isArray(rebuy?.items)?rebuy.items:rebuy?[rebuy]:[];
  }
  function target(planner,key){
    const [kind,...parts]=key.split(":"),slot=parts.pop(),index=Number(slot),ref=parts.join(":");
    if(!ref||!/^\d+$/.test(slot)||!Number.isSafeInteger(index))return null;
    const found=owners(planner,kind).filter(item=>typeof item.id==="string"&&item.id&&
      (kind==="rebuy"?ref.startsWith(item.id+":"):ref===item.id));
    // 끝의 회차 앞에는 가져온 ID나 단계 이름에 있는 콜론도 들어갈 수 있다.
    if(new Set(found.map(item=>item.id)).size!==found.length)throw Error("같은 ID의 체결 기록이 있어 계좌 반영을 동기화하지 않았습니다.");
    if(kind!=="rebuy"){
      const item=found[0];
      return item?{item,owner:item,index,kind,ticker:item.ticker,value:kind==="sell"?sale(item,index):cut(item,index)}:null;
    }
    const matches=found.flatMap(item=>(item.stages||[]).filter(stage=>item.id+":"+stage.name===ref)
      .map(stage=>({item:stage,owner:item,index,kind,ticker:item.ticker,value:buy(stage,index)})));
    if(matches.length>1)throw Error("재매수 체결 단계를 하나로 확인할 수 없어 계좌 반영을 동기화하지 않았습니다.");
    return matches[0]??null;
  }
  function slot(array,index,value){
    const next=[...(array||[])];next[index]=value;
    while(next.length&&next.at(-1)==null)next.pop();
    return next;
  }
  function apply(target,source){
    if(!target)return;
    const {item,index,kind}=target,value=source?.value;
    if(kind==="sell"){
      (item.checked??=[])[index]=value?.[0]||false;
      if(value?.[1])(item.fills??={})[index]=value[1];
      else if(item.fills){delete item.fills[index];if(!Object.keys(item.fills).length)delete item.fills;}
    }else if(kind==="cut")item.cuts=slot(item.cuts,index,value??null);
    else if(source?.item.done||item.done&&index===0){
      for(const field of ["done","shares","execPrice","partial","plannedShares"]){
        if(source?.item[field]!==undefined)item[field]=source.item[field];else delete item[field];
      }
      const buys=slot(item.buys,index,source?.item.buys?.[index]??null);
      if(buys.length)item.buys=buys;else delete item.buys;
    }else{
      const buys=slot(item.buys,index,value??null);
      if(buys.length)item.buys=buys;else delete item.buys;
    }
  }
  function executionAmounts(original){
    const {kind,value}=original;
    if(kind==="sell"){
      const fill=value[1];
      // 통합·추종 ETF 매도에서 바깥 qty·value는 기준 ETF로 환산한 표시값이다.
      return fill?.execution?{qty:fill.execution.qty}:fill;
    }
    return {qty:Array.isArray(value)?value[0]:value?.shares};
  }
  function hasTradeQuantity(original,record,qty,applied){
    return qty!==null&&applied!==null||original.kind==="sell"&&original.value[1]?.execution?.group&&
      (record.items||[]).some(row=>row.qty!=null);
  }
  const round=(n,digits)=>Number(n.toFixed(digits));
  // 두 비트 마스크로 중간 구간 결과를 재사용할 수 있는 범위에서 전수 확인한다.
  const splitSearchLimit=65536;
  const splitOptions=v=>v.mixed?v.opts:[true,false];
  const exhaustiveSplitChoices=vars=>vars.length<=16&&vars.reduce((n,v)=>n*splitOptions(v).length,1)<=splitSearchLimit;
  function gcd(a,b){while(b){const t=a%b;a=b;b=t;}return a;}
  function reduceRatio(num,den){const d=gcd(num,den);return [num/d,den/d];}
  function pathUnit(path){
    if(path.unit)return path.unit;
    const stack=[];
    let cur=path;
    while(!cur.unit){stack.push(cur);cur=cur.next;}
    let [num,den]=cur.unit;
    for(let i=stack.length-1;i>=0;i--){
      const node=stack[i];
      [num,den]=reduceRatio(num*BigInt(node.to),den*BigInt(node.from));
      node.unit=[num,den];
    }
    return path.unit;
  }
  function sameUnit(p,a){
    if(p===a)return true;
    const pu=pathUnit(p),au=pathUnit(a);
    return pu[0]===au[0]&&pu[1]===au[1];
  }
  function splitPaths(){
    const empty={next:null,factor:1,unit:[1n,1n],qtyLossy:false,priceLossy:false,previous:new Map()};
    function prepend(next,{from,to},optional=false){
      const key=(optional?"?":"")+from+":"+to;
      if(!next.previous.has(key)){
        next.previous.set(key,{
          from,to,next,optional,
          factor:next.factor*(to/from),
          unit:null,
          qtyLossy:next.qtyLossy||to%from!==0,
          priceLossy:next.priceLossy||from%to!==0,
          previous:new Map(),
        });
      }
      return next.previous.get(key);
    }
    return {empty,prepend,quantity:new Map(),price:new Map()};
  }
  function decimalFraction(value){
    if(!Number.isFinite(value)||value<=0)return null;
    const [mantissa,expText]=String(value).split(/[eE]/);
    const exp=expText?Number(expText):0;
    const [whole,frac=""]=mantissa.split(".");
    if(!/^\d+$/.test(whole)||frac&&!/^\d+$/.test(frac))return null;
    const digits=BigInt(whole+frac),shift=exp-frac.length;
    return shift>=0?[digits*10n**BigInt(shift),1n]:[digits,10n**BigInt(-shift)];
  }
  // 현재 단위의 새 정정 입력을 중간 반올림 없이 환산한다. 호출부는 먼저 플래너 경로에
  // 역상이 없는지 확인한다. 자산도 이미 분할됐으면 나누어떨어지는 값은 과거 반올림
  // 결과의 변조와 구별할 수 없다. 아직 분할되지 않은 자산에는 원본 격자가 없다.
  // 후속 분할은 그 전에 확인한 정정값을 새 비율까지 곱해서 한 번만 반올림한다.
  function directUnitValue(value,p,a,digits,{next,currentEdit=false}={}){
    if(plus(value)===null||!next&&!currentEdit&&sameUnit(p,a))return null;
    const frac=decimalFraction(value);
    if(!frac)return null;
    const pu=pathUnit(p),au=pathUnit(a);
    const [pNum,pDen]=digits===6?pu:[pu[1],pu[0]];
    const [aNum,aDen]=digits===6?au:[au[1],au[0]];
    const stepNum=next?BigInt(digits===6?next.to:next.from):1n;
    const stepDen=next?BigInt(digits===6?next.from:next.to):1n;
    const num=frac[0]*aNum*pDen*stepNum,den=frac[1]*aDen*pNum*stepDen;
    const scaled=num*10n**BigInt(digits);
    const q=scaled/den,r=scaled%den;
    const lossy=digits===6?p.qtyLossy:p.priceLossy;
    if(!next&&!currentEdit&&lossy&&r===0n&&a.next)return null;
    const rounded=r*2n>=den?q+1n:q;
    if(rounded<=0n)return null;
    const text=rounded.toString().padStart(digits+1,"0");
    return plus(Number(`${text.slice(0,-digits)}.${text.slice(-digits)}`));
  }
  const splitRatio=({from,to},digits)=>digits===6?to/from:from/to;
  function forwardValue(start,path,digits){
    let v=start;
    for(let step=path;step.next;step=step.next){
      v=round(v*splitRatio(step,digits),digits);
    }
    return v;
  }
  // 근사점 양옆에서 실제 단조 판정을 확인하고, 경계가 밖이면 탐색 구간을 넓힌다.
  // 중간값이 양끝과 같아지면 멈추므로 안전한 정수 범위 밖에서도 끝난다.
  function crossing(test,near){
    const pad=near*Number.EPSILON*4+Number.MIN_VALUE;
    let l=Math.max(0,near-pad),r=Math.min(Number.MAX_VALUE,near+pad);
    if(!(l<r)){l=0;r=Number.MAX_VALUE;}
    if(test(l)){
      l/=2;
      if(test(l)){
        if(l===0||test(0))return [-Infinity,0];
        l=0;
      }
    }
    if(!test(r)){
      r=Math.min(Number.MAX_VALUE,r*2+1);
      if(!test(r)){
        if(r===Number.MAX_VALUE||!test(Number.MAX_VALUE))return [Number.MAX_VALUE,Infinity];
        r=Number.MAX_VALUE;
      }
    }
    for(;;){
      const m=l+(r-l)/2;
      if(!(m>l&&m<r))return [l,r];
      if(test(m))r=m;else l=m;
    }
  }
  // 같은 끝부분의 역상을 재사용한다. 중간 구간에는 double을 모두 두어도,
  // 바로 앞 단계의 실제 반올림 결과만 이 구간에 들어갈 수 있다.
  function preimage(value,path,digits,cache){
    if(!path.next)return [value,value];
    if(cache.has(path))return cache.get(path);
    const bounds=preimage(value,path.next,digits,cache);
    const applied=bounds&&invertStep(bounds,path,digits);
    // 선택 이력은 적용·제외 역상의 합집합을 감싼다.
    const result=path.optional?(applied?[Math.min(bounds[0],applied[0]),Math.max(bounds[1],applied[1])]:bounds):applied;
    cache.set(path,result);
    return result;
  }
  function invertStep([lo,hi],step,digits){
    const r=splitRatio(step,digits),h=0.5*10**-digits;
    const f=x=>round(x*r,digits);
    const low=round(lo,digits);
    const first=crossing(x=>f(x)>=lo,Math.max(0,(low+(low<lo?h:-h))/r))[1];
    if(first>Number.MAX_VALUE||f(first)>hi)return null;
    const high=round(hi,digits);
    const last=crossing(x=>f(x)>hi,Math.max(0,(high+(high<=hi?h:-h))/r))[0];
    return [first,last];
  }
  function pathBounds(value,path,digits,cache){
    if(!cache.has(value))cache.set(value,new Map());
    return preimage(value,path,digits,cache.get(value));
  }
  function witnessMatch(pVal,aVal,pPath,aPath,digits,cache){
    if(!pPath.next)return forwardValue(pVal,aPath,digits)===aVal;
    if(!aPath.next){
      if(forwardValue(aVal,pPath,digits)===pVal)return true;
      return !pathBounds(pVal,pPath,digits,cache)&&directUnitValue(pVal,pPath,aPath,digits)===aVal;
    }
    const p=pathBounds(pVal,pPath,digits,cache);
    if(!p)return directUnitValue(pVal,pPath,aPath,digits)===aVal;
    const a=pathBounds(aVal,aPath,digits,cache);
    if(!a)return false;
    const lo=Math.max(p[0],a[0]),hi=Math.min(p[1],a[1]);
    if(lo>hi)return false;
    const mid=lo+(hi-lo)/2;
    // 허용은 후보가 양쪽 결과에 정확히 도달할 때만 한다.
    return [mid,lo,hi,round(mid,digits)].some(c=>c>=0&&forwardValue(c,pPath,digits)===pVal&&forwardValue(c,aPath,digits)===aVal);
  }
  const appliedSplits=(splits,state,side)=>splits.filter((_,i)=>state[i][side]);
  const splitPath=(steps,{empty,prepend})=>steps.reduceRight((next,step)=>prepend(next,step),empty);
  function parseSplitBasis(basis,splits){
    if(!basis||!Array.isArray(basis.planner)||plus(basis.qty)===null)return null;
    if(basis.optional!==undefined&&(!Array.isArray(basis.optional)||!basis.optional.length))return null;
    const indexById=new Map(splits.map((s,i)=>[s.id,i]));
    const required=new Set(),optional=new Set();
    let prev=-1,last=-1;
    for(const id of basis.planner){
      const idx=indexById.get(id);
      if(idx===undefined||idx<=prev)return null;
      required.add(id);prev=idx;if(idx>last)last=idx;
    }
    prev=-1;
    for(const id of basis.optional||[]){
      const idx=indexById.get(id);
      if(idx===undefined||idx<=prev||required.has(id))return null;
      const s=splits[idx];
      // optional에는 플래너 적용 범위가 미확정인 옛 이력만 허용해 확정·자산 단측·후속 이력 주입을 차단한다.
      if(!s.planner||Array.isArray(s.plannerTrades))return null;
      optional.add(id);prev=idx;if(idx>last)last=idx;
    }
    return {required,optional,last,indexById};
  }
  function mergeSplitBasis(first,second,splits){
    if(!first||!second)return undefined;
    if(first.qty!==second.qty)return null;
    const aReq=new Set(first.planner),aOpt=new Set(first.optional||[]);
    const bReq=new Set(second.planner),bOpt=new Set(second.optional||[]);
    const planner=[],optional=[];
    for(const s of splits){
      const inA=aReq.has(s.id)||aOpt.has(s.id),inB=bReq.has(s.id)||bOpt.has(s.id);
      if(aReq.has(s.id)&&bReq.has(s.id))planner.push(s.id);
      else if(inA||inB){
        if(!s.planner||Array.isArray(s.plannerTrades))return null;
        optional.push(s.id);
      }
    }
    return {qty:first.qty,planner,...(optional.length?{optional}:{})};
  }
  // 실제 수량 입력 때 저장한 플래너 단위에서 재생한다. 먼저 이력 ID와 플래너의
  // 후속 반올림을 확인하고, 자산 수량은 정정 입력부터 누적 비율로 한 번만 반올림한다.
  function editedQty(basis,basisInfo,qty,plannerSteps,assetsPath,paths,next){
    if(!basisInfo)return null;
    const {required,optional,last,indexById}=basisInfo,input=basis.qty;
    const originSteps=[],afterSteps=[];
    let requiredCount=0;
    for(const step of plannerSteps){
      const idx=indexById.get(step.id);
      if(idx===undefined)return null;
      if(idx<=last){
        if(required.has(step.id))requiredCount++;
        else if(!optional.has(step.id))return null;
        originSteps.push(step);
      }else afterSteps.push(step);
    }
    if(requiredCount!==required.size)return null;
    if(forwardValue(Number(input),splitPath(afterSteps,paths),6)!==qty)return null;
    const origin=splitPath(originSteps,paths);
    return directUnitValue(Number(input),origin,assetsPath,6,{next,currentEdit:true});
  }
  function tradePrices(original,record){
    const execution=original.kind==="sell"?original.value[1]?.execution:null;
    const sourcePrice=original.kind==="sell"
      ?plus(execution?execution.price:original.value[1]?.price)
      :plus(Array.isArray(original.value)?original.value[1]:original.value?.price);
    return [sourcePrice,plus(record.price)];
  }
  function buildSplitChoices(splits,key,locks){
    const fixed=new Map(),vars=[],unpaired=[];
    splits.forEach((split,index)=>{
      const pScoped=Array.isArray(split.plannerTrades),aScoped=Array.isArray(split.assetsTrades);
      if(pScoped&&aScoped){
        fixed.set(index,[!!split.planner&&split.plannerTrades.includes(key),!!split.assets&&split.assetsTrades.includes(key)]);
        return;
      }
      if(locks?.has(split.id)){
        fixed.set(index,locks.get(split.id));
        return;
      }
      if(!pScoped&&!aScoped&&split.planner&&split.assets){
        vars.push({members:[[index,true,true]]});
        return;
      }
      if(!pScoped&&!aScoped&&!!split.planner!==!!split.assets){
        const code=linkTicker(split.ticker),opp=unpaired.findIndex(u=>u.code===code&&u.from===split.from&&u.to===split.to&&u.planner!==!!split.planner);
        if(opp>=0){
          const other=unpaired.splice(opp,1)[0];
          vars.push({members:[[other.index,other.planner,!other.planner],[index,!!split.planner,!split.planner]]});
        }else unpaired.push({index,code,from:split.from,to:split.to,planner:!!split.planner});
        return;
      }
      const pOpts=pScoped?[!!split.planner&&split.plannerTrades.includes(key)]:split.planner?[true,false]:[false];
      const aOpts=aScoped?[!!split.assets&&split.assetsTrades.includes(key)]:split.assets?[true,false]:[false];
      if(pOpts.length===1&&aOpts.length===1)fixed.set(index,[pOpts[0],aOpts[0]]);
      else vars.push({mixed:true,index,opts:pOpts.flatMap(p=>aOpts.map(a=>[p,a]))});
    });
    for(const u of unpaired)vars.push({members:[[u.index,u.planner,!u.planner]]});
    return {fixed,vars};
  }
  // 긴 옛 기준 이력은 현재 후보의 공통 ID를 강제해 실제로 같은 선택을 할 수 있는지 확인한다.
  function constrainChoices(splits,{fixed,vars},required){
    const allowed=(i,p,a)=>{
      const choice=required.get(splits[i].id);
      return !choice||(choice[0]===null||choice[0]===p)&&(choice[1]===null||choice[1]===a);
    };
    for(const [i,[p,a]] of fixed)if(!allowed(i,p,a))return null;
    const free=[];
    for(const v of vars){
      if(v.mixed){
        const opts=v.opts.filter(([p,a])=>allowed(v.index,p,a));
        if(!opts.length)return null;
        if(opts.length===1)fixed.set(v.index,opts[0]);
        else free.push({...v,opts});
      }else{
        const opts=splitOptions(v).filter(on=>v.members.every(([i,p,a])=>allowed(i,on&&p,on&&a)));
        if(!opts.length)return null;
        if(opts.length===1){
          for(const [i,p,a] of v.members)fixed.set(i,[opts[0]&&p,opts[0]&&a]);
        }else free.push(v);
      }
    }
    return {fixed,vars:free};
  }
  // 고정 이력 구간은 붙일 끝부분이 같으면 한 번만 계산한다.
  function buildSplitPath(splits,fixed,side,{empty,prepend},start=0,end=splits.length){
    const parts=[];
    let run=[];
    const flush=()=>{
      if(!run.length)return;
      const steps=run,cache=new Map();
      parts.push(path=>{
        if(!cache.has(path))cache.set(path,steps.reduce((next,step)=>prepend(next,step),path));
        return cache.get(path);
      });
      run=[];
    };
    for(let i=end-1;i>=start;i--){
      if(fixed.has(i)){
        if(fixed.get(i)[side])run.push(splits[i]);
      }else{
        flush();
        const split=splits[i];
        parts.push((path,state)=>state[i][side]?prepend(path,split):path);
      }
    }
    flush();
    return state=>parts.reduce((path,part)=>part(path,state),empty);
  }
  function enumerateAssignments(splits,{fixed,vars},paths,check,accept,possible,stopIfNonExhaustive=false){
    const state=splits.map((_,i)=>fixed.get(i)||[false,false]);
    const sequence=side=>paths?buildSplitPath(splits,fixed,side,paths):state=>splits.filter((_,i)=>state[i][side]);
    const plannerPath=sequence(0),assetsPath=sequence(1);
    const setChoice=(v,pick)=>{
      if(v.mixed)state[v.index]=pick;
      else{
        for(const [i,pOn,aOn] of v.members)state[i]=[pick&&pOn,pick&&aOn];
      }
    };
    const exhaustive=exhaustiveSplitChoices(vars);
    const test=selection=>{
      if(possible&&!possible(state,selection))return false;
      const p=paths?plannerPath(state):null,a=paths?assetsPath(state):null;
      const matched=check(p,a,state);
      // 판정 예산 소진(undefined)은 불일치(false)와 다르다. 미완료를 그대로 올려 일부 후보로 이력 ID를 잠그지 않는다.
      if(matched===undefined)return undefined;
      if(!matched)return false;
      const accepted=paths?accept(state,p,a):accept(state,plannerPath(state),assetsPath(state));
      return accepted||(!exhaustive&&stopIfNonExhaustive?undefined:false);
    };
    if(exhaustive){
      const walk=(i,selection)=>{
        if(i===vars.length)return test(selection);
        const v=vars[i],opts=splitOptions(v);
        for(let j=0;j<opts.length;j++){
          setChoice(v,opts[j]);
          const result=walk(i+1,selection|(j<<(2*i)));
          if(result!==false)return result;
        }
        return false;
      };
      return walk(0,0);
    }
    // 긴 옛 이력은 모두 제외(동일 단위)와 제외가 적은 조합부터 확인한다. 탐색을 마치지 못한 결과는 이력 잠금의 근거로 삼을 수 없다.
    let remaining=Math.max(1,Math.floor(splitSearchLimit*16/splits.length));
    for(const v of vars)setChoice(v,splitOptions(v).at(-1));
    const none=remaining--<=0?undefined:test();
    if(none!==false)return none;
    for(const v of vars)setChoice(v,splitOptions(v)[0]);
    const omit=(start,count)=>{
      if(!count)return remaining--<=0?undefined:test();
      for(let i=start;i<=vars.length-count;i++){
        const v=vars[i],opts=splitOptions(v);
        for(const pick of opts.slice(1)){
          setChoice(v,pick);
          const result=omit(i+1,count-1);
          setChoice(v,opts[0]);
          if(result!==false)return result;
        }
      }
      return false;
    };
    for(let count=0;count<=vars.length;count++){
      const result=omit(0,count);
      if(result!==false)return result;
    }
    return false;
  }

  // 서로 묶인 선택도 상한·하한을 구할 때는 각각 허용한다.
  function possiblePath(splits,{fixed,vars},side,{empty,prepend}){
    const required=splits.map((_,i)=>!!fixed.get(i)?.[side]);
    const optional=new Set();
    for(const v of vars){
      if(v.mixed){
        if(v.opts.every(pick=>pick[side]))required[v.index]=true;
        else if(v.opts.some(pick=>pick[side]))optional.add(v.index);
      }else{
        for(const member of v.members)if(member[side+1])optional.add(member[0]);
      }
    }
    let path=empty;
    for(let i=splits.length-1;i>=0;i--){
      if(required[i]||optional.has(i))path=prepend(path,splits[i],optional.has(i));
    }
    return path;
  }
  const intersects=(a,b)=>a&&b&&a[0]<=b[1]&&b[0]<=a[1];
  // 각 선택에 두 비트를 쓰며, 양쪽 구간에 걸친 선택은 두 마스크에 모두 포함한다.
  // 고정 이력 길이와 각 구간의 선택 수를 기준으로 계산량이 가장 작은 분할점을 고른다.
  function searchCheckpoint(splits,vars){
    const ranges=vars.map(v=>v.mixed?[v.index,v.index]:[v.members[0][0],v.members.at(-1)[0]]);
    let best=null,cost=Infinity;
    for(let i=1;i<splits.length;i++){
      let before=0,after=0,nBefore=0,nAfter=0;
      for(const [j,[first,last]] of ranges.entries()){
        if(first<i){before|=3<<(2*j);nBefore++;}
        if(last>=i){after|=3<<(2*j);nAfter++;}
      }
      if(nBefore===vars.length||nAfter===vars.length)continue;
      const work=i*2**nBefore+2*(splits.length-i)*2**nAfter;
      if(work<cost){best={index:i,before,after};cost=work;}
    }
    return best;
  }
  function splitRangeCheck(splits,choices,paths,segments,pVal,aVal,digits,cache){
    const p=pathBounds(pVal,possiblePath(splits,choices,0,paths),digits,cache);
    const a=pathBounds(aVal,possiblePath(splits,choices,1,paths),digits,cache);
    if(!intersects(p,a))return null;
    if(!segments)return ()=>true;

    const {before,after,start,end}=segments;
    const inputs=[Math.max(p[0],a[0]),Math.min(p[1],a[1])];
    const outputs=[pVal,aVal],prefixBounds=new Map(),suffixBounds=new Map(),forward=new Map();
    const forwardBounds=path=>{
      if(!forward.has(path))forward.set(path,inputs.map(x=>forwardValue(x,path,digits)));
      return forward.get(path);
    };
    // 중간 지점에서 실제 반올림으로 전진한 범위와 뒤쪽의 역상이 겹쳐야 한다.
    // 겹친 후보만 전체 이력의 정확 도달 검증으로 넘긴다.
    return (state,selection)=>{
      const head=selection&before,tail=selection&after;
      if(!prefixBounds.has(head))prefixBounds.set(head,start.map(path=>forwardBounds(path(state))));
      if(!suffixBounds.has(tail))suffixBounds.set(tail,end.map((path,i)=>pathBounds(outputs[i],path(state),digits,cache)));
      const [pStart,aStart]=prefixBounds.get(head),[pEnd,aEnd]=suffixBounds.get(tail);
      return intersects(pStart,pEnd)&&intersects(aStart,aEnd);
    };
  }
  function sameUnitCheck({before,after,start,end}){
    const headRatio=new Map(),tailRatio=new Map();
    const ratio=(paths,state,invert)=>{
      const [p,a]=paths.map(path=>path(state));
      if(p===a)return "1/1";
      const [pNum,pDen]=pathUnit(p),[aNum,aDen]=pathUnit(a);
      const [num,den]=invert?reduceRatio(aNum*pDen,aDen*pNum):reduceRatio(pNum*aDen,pDen*aNum);
      return `${num}/${den}`;
    };
    return (state,selection)=>{
      const head=selection&before,tail=selection&after;
      if(!headRatio.has(head))headRatio.set(head,ratio(start,state,false));
      if(!tailRatio.has(tail))tailRatio.set(tail,ratio(end,state,true));
      return headRatio.get(head)===tailRatio.get(tail);
    };
  }
  function directRatioCheck({before,after,start,end},pVal,aVal,digits){
    const h=0.5*10**-digits;
    const min=Math.max(0,(aVal-h)/pVal)*(1-1e-9),max=(aVal+h)/pVal*(1+1e-9);
    const headRatio=new Map(),tailRatio=new Map();
    const factor=(paths,state)=>{
      const [p,a]=paths.map(path=>path(state));
      const r=digits===6?a.factor/p.factor:p.factor/a.factor;
      return Number.isFinite(r)&&r>0?r:NaN;
    };
    return (state,selection)=>{
      const head=selection&before,tail=selection&after;
      if(!headRatio.has(head))headRatio.set(head,factor(start,state));
      if(!tailRatio.has(tail))tailRatio.set(tail,factor(end,state));
      const r=headRatio.get(head)*tailRatio.get(tail);
      return !(Number.isFinite(r)&&r>0)||r>=min&&r<=max;
    };
  }
  // 6자리 소수(×10^6) 배정밀도 왕복 오차가 0.5×10^-6보다 충분히 작도록 10^7주(10^13) 이하만 축소한다.
  const maxSafeBigInt=10n**13n;
  function exactScaled(value,digits){
    const frac=decimalFraction(value);
    if(!frac)return null;
    const scaled=frac[0]*10n**BigInt(digits);
    return scaled%frac[1]===0n?scaled/frac[1]:null;
  }
  // 구간 [start, end)의 해당 종목 공통 이력을 거꾸로 통과할 때 모든 부분집합이
  // 반올림 없는 정확한 6자리 숫자로 유지되는지 보수적으로 판정한다.
  function exactThroughCommon(splits,choices,code,start,end,scaledVals,extraFactor=1n){
    if(!scaledVals.length)return false;
    for(const initial of scaledVals){
      let m=initial,maxM=initial;
      if(maxM*extraFactor>maxSafeBigInt)return false;
      for(let i=end-1;i>=start;i--){
        if(linkTicker(splits[i].ticker)!==code)continue;
        const [f,t]=reduceRatio(BigInt(splits[i].from),BigInt(splits[i].to));
        const fx=choices.fixed.get(i);
        if(fx){
          if(!fx[0])continue;
          if((m*f)%t!==0n)return false;
          m=(m*f)/t;maxM=(maxM*f)/t;
        }else{
          // 선택 이력은 최악의 경우(from 도움 없이 to 소비, 크기는 to 축소 없이 from 증가)로 확인한다.
          if(m%t!==0n)return false;
          m=m/t;maxM=maxM*f;
        }
        if(maxM*extraFactor>maxSafeBigInt)return false;
      }
    }
    return true;
  }
  function collapseGroupCommonVars(pair,execution,record,splits,choices,extraRows,allowDrop){
    const equalSides=([p,a])=>p===a;
    const isCommonVar=v=>!v.mixed&&v.members.length===1&&v.members[0][1]&&v.members[0][2];
    const bounds=new Map();
    const markUnilateral=(code,idx)=>{
      const b=bounds.get(code)||{first:Infinity,last:-1};
      if(idx<b.first)b.first=idx;
      if(idx>b.last)b.last=idx;
      bounds.set(code,b);
    };
    const varByIndex=new Map();
    for(const [i,choice] of choices.fixed)if(!equalSides(choice))markUnilateral(linkTicker(splits[i].ticker),i);
    for(const v of choices.vars){
      if(v.mixed){
        varByIndex.set(v.index,v);
        if(!v.opts.every(equalSides))markUnilateral(linkTicker(splits[v.index].ticker),v.index);
      }else{
        for(const [i,p,a] of v.members){
          varByIndex.set(i,v);
          if(p!==a)markUnilateral(linkTicker(splits[i].ticker),i);
        }
      }
    }
    const tradeRows=groupTradeRows(pair,execution,record);
    const scaledByCode=code=>{
      const vals=[];
      for(const row of tradeRows)if(row.code===code)vals.push(row.qty);
      for(const row of extraRows||[]){
        if(groupTicker(pair,row)!==code)continue;
        const n=finite(row.qty);
        if(n!==null&&n>0)vals.push(n);
      }
      if(!vals.length)return null;
      const scaled=vals.map(v=>exactScaled(v,6));
      return scaled.every(v=>v!==null)?scaled:null;
    };
    const canDropPrefix=(code,first)=>{
      const scaled=scaledByCode(code);
      if(!scaled)return false;
      let pTail=false,aTail=false,pTailFixedLossless=true,pTailDiv=1n,hasFixedPrefix=false;
      for(let i=0;i<first;i++){
        if(linkTicker(splits[i].ticker)===code&&choices.fixed.get(i)?.[0])hasFixedPrefix=true;
      }
      for(let i=first;i<splits.length;i++){
        if(linkTicker(splits[i].ticker)!==code)continue;
        const fx=choices.fixed.get(i);
        if(fx){
          if(fx[0]){
            pTail=true;
            if(fx[1]||splits[i].from!==1)pTailFixedLossless=false;
            else pTailDiv*=BigInt(splits[i].to);
          }
          if(fx[1])aTail=true;
        }else{
          const v=varByIndex.get(i);
          pTailFixedLossless=false;
          if(v?.mixed){
            if(v.opts.some(([p])=>p))pTail=true;
            if(v.opts.some(([,a])=>a))aTail=true;
          }else if(v){
            for(const [idx,p,a] of v.members){
              if(idx!==i)continue;
              if(p)pTail=true;
              if(a)aTail=true;
            }
          }
        }
      }
      if(!pTail)return exactThroughCommon(splits,choices,code,0,first,scaled);
      if(!aTail&&hasFixedPrefix&&pTailFixedLossless&&scaled.every(m=>m%pTailDiv===0n)){
        return exactThroughCommon(splits,choices,code,0,first,scaled.map(m=>m/pTailDiv));
      }
      return false;
    };
    const canDropSuffix=(code,last)=>{
      const rows=tradeRows.filter(row=>row.code===code);
      if(!rows.length)return false;
      const scaled=scaledByCode(code);
      if(!scaled)return false;
      let aFactor=1n,pFactor=1n;
      for(let i=0;i<=last;i++){
        if(linkTicker(splits[i].ticker)!==code)continue;
        const fx=choices.fixed.get(i);
        if(!fx||fx[0]&&fx[1])return false;
        if(fx[1]){
          if(pFactor>1n||splits[i].from!==1)return false;
          aFactor*=BigInt(splits[i].to);
        }else if(fx[0]){
          if(aFactor>1n||splits[i].from!==1)return false;
          pFactor*=BigInt(splits[i].to);
        }
      }
      const allStated=rows.every(row=>row.applied!=null&&finite(row.applied)!==null);
      if(!allStated){
        // 행별 qty가 생략된 경우(recordPlanGroupFill이 shares===qty일 때 생략)는
        // 다른 종목에 단측 분할이 없고 총계가 정확히 일치할 때만 축소한다(미세 변조는 축소 금지).
        if(extraRows?.length)return false;
        const totalQty=plus(execution.qty),totalApplied=plus(record.qty);
        if(totalQty===null||totalApplied===null)return false;
        for(const otherCode of bounds.keys())if(otherCode!==code)return false;
        const extraQty=totalQty-tradeRows.reduce((sum,r)=>sum+r.qty,0);
        let expected=Math.abs(extraQty)<=1e-12?0n:exactScaled(extraQty,6);
        if(expected===null)return false;
        for(const r of tradeRows){
          const q=exactScaled(r.qty,6);if(q===null)return false;
          if(r.code!==code){
            if(r.applied!=null){const a=exactScaled(r.applied,6);if(a===null||a!==q)return false;}
            expected+=q;
          }else if(pFactor>1n){
            if(q%pFactor!==0n)return false;
            const a=q/pFactor;
            if(r.applied!=null&&exactScaled(r.applied,6)!==a)return false;
            expected+=a;
          }else{
            const a=q*aFactor;
            if(r.applied!=null&&exactScaled(r.applied,6)!==a)return false;
            expected+=a;
          }
        }
        if(exactScaled(totalApplied,6)!==expected)return false;
      }
      if(pFactor>1n){
        if(allStated&&rows.some(row=>{
          const q=exactScaled(row.qty,6),a=exactScaled(row.applied,6);
          return q===null||a===null||q!==a*pFactor;
        })||scaled.some(m=>m%pFactor!==0n))return false;
        return exactThroughCommon(splits,choices,code,last+1,splits.length,scaled.map(m=>m/pFactor),pFactor);
      }
      if(allStated&&rows.some(row=>{
        const q=exactScaled(row.qty,6),a=exactScaled(row.applied,6);
        return q===null||a===null||a!==q*aFactor;
      }))return false;
      return exactThroughCommon(splits,choices,code,last+1,splits.length,scaled,aFactor);
    };
    const dropPrefix=new Map(),dropSuffix=new Map(),dropped=new Set();
    const drop=v=>{
      if(v.mixed)return false;
      if(allowDrop&&v.members.some(([i])=>!allowDrop.has(i)))return false;
      for(const [i] of v.members)dropped.add(i);
      return true;
    };
    const vars=choices.vars.filter(v=>{
      if(v.mixed)return bounds.has(linkTicker(splits[v.index].ticker));
      const code=linkTicker(splits[v.members[0][0]].ticker);
      const b=bounds.get(code);
      if(!b)return !drop(v);
      if(!isCommonVar(v))return true;
      const idx=v.members[0][0];
      if(idx<b.first){
        if(!dropPrefix.has(code))dropPrefix.set(code,canDropPrefix(code,b.first));
        return !(dropPrefix.get(code)&&drop(v));
      }
      if(idx>b.last){
        if(!dropSuffix.has(code))dropSuffix.set(code,canDropSuffix(code,b.last));
        return !(dropSuffix.get(code)&&drop(v));
      }
      return true;
    });
    return {fixed:choices.fixed,vars,dropped};
  }
  function buildGroupPaths(splits,fixed,side,paths,codes){
    const builders=new Map();
    for(const code of codes){
      const parts=[];
      let run=[];
      const flush=()=>{
        if(!run.length)return;
        const steps=run,cache=new Map();
        parts.push(path=>{
          if(!cache.has(path))cache.set(path,steps.reduce((next,step)=>paths.prepend(next,step),path));
          return cache.get(path);
        });
        run=[];
      };
      for(let i=splits.length-1;i>=0;i--){
        if(linkTicker(splits[i].ticker)!==code)continue;
        if(fixed.has(i)){
          if(fixed.get(i)[side])run.push(splits[i]);
        }else{
          flush();
          const split=splits[i];
          parts.push((path,state)=>state[i][side]?paths.prepend(path,split):path);
        }
      }
      flush();
      builders.set(code,state=>parts.reduce((path,part)=>part(path,state),paths.empty));
    }
    return state=>code=>builders.get(code)?.(state)??paths.empty;
  }
  function searchSplitPair(pair,original,record,qty,applied,splits,key,locks,paths,allowEqual,accept,{priceCorrection=false,required,collapseCommon=false,extraRows,onCollapsed,allowDrop,onDropped,stopIfNonExhaustive=false}={}){
    const execution=original.kind==="sell"?original.value[1]?.execution:null;
    let choices=buildSplitChoices(splits,key,locks);
    if(required)choices=constrainChoices(splits,choices,required);
    const basis=record.splitBasis;
    if(basis&&execution?.group)return false;
    const basisInfo=basis?parseSplitBasis(basis,splits):null;
    if(basis&&!basisInfo)return false;
    if(choices&&basisInfo&&basisInfo.last>=0){
      // 정정 시점까지의 플래너 선택을 먼저 좁혀 역상이 없는 경우에도 큰 옛 이력을 반복 탐색하지 않는다.
      choices=constrainChoices(splits,choices,new Map(splits.slice(0,basisInfo.last+1).map(({id})=>[
        id,[basisInfo.required.has(id)?true:basisInfo.optional.has(id)?null:false,null],
      ])));
    }
    // 후보마다 긴 기준 이력을 다시 전수 탐색하지 않는다. 공통 ID로 좁혀지지 않으면 보류한다.
    if(!choices||required&&choices.vars.length>4)return false;
    const equalSides=([p,a])=>p===a;
    if(execution?.group){
      // 종목별로 양쪽 동일 단계이거나, 단측 이력 앞뒤의 공통 구간이 모든 부분집합에서
      // 반올림 없이 동일한 결과를 내는 경우만 축소한다(호출부에서 축소 인덱스를 추적해 이력 잠금·원격 대조를 유지).
      if(collapseCommon&&!required){
        const collapsed=collapseGroupCommonVars(pair,execution,record,splits,choices,extraRows,allowDrop);
        choices=collapsed;
        onDropped?.(collapsed.dropped);
      }
      const evaluate=groupSplitCheck(pair,execution,record,qty,applied,splits,choices.fixed,paths,allowEqual&&qty===applied);
      return enumerateAssignments(splits,choices,null,evaluate,accept,null,stopIfNonExhaustive);
    }
    if(collapseCommon&&!required&&!basis&&[...choices.fixed.values()].every(equalSides)&&choices.vars.every(v=>
      v.mixed?v.opts.every(equalSides):v.members.every(([,p,a])=>p===a))){
      const indices=choices.vars.flatMap(v=>v.mixed?[v.index]:v.members.map(([i])=>i));
      if(!allowDrop||indices.every(i=>allowDrop.has(i))){
        if(onCollapsed&&indices.length)onCollapsed(indices.map(i=>splits[i].id));
        if(onDropped&&indices.length)onDropped(new Set(indices));
        choices={fixed:choices.fixed,vars:[]};
      }
    }
    const [sourcePrice,appliedPrice]=tradePrices(original,record);
    let possible;
    if(choices.vars.length&&!basis){
      const sameAllowed=allowEqual&&qty===applied;
      const checkpoint=exhaustiveSplitChoices(choices.vars)?searchCheckpoint(splits,choices.vars):null;
      const segments=checkpoint&&{
        ...checkpoint,
        start:[0,1].map(side=>buildSplitPath(splits,choices.fixed,side,paths,0,checkpoint.index)),
        end:[0,1].map(side=>buildSplitPath(splits,choices.fixed,side,paths,checkpoint.index)),
      };
      if(segments){
        const quantity=splitRangeCheck(splits,choices,paths,segments,qty,applied,6,paths.quantity);
        const directQty=directRatioCheck(segments,qty,applied,6);
        const qtyCheck=quantity?(state,selection)=>quantity(state,selection)||directQty(state,selection):directQty;
        const hasPrice=sourcePrice!==null&&appliedPrice!==null;
        const price=hasPrice?splitRangeCheck(splits,choices,paths,segments,sourcePrice,appliedPrice,4,paths.price):null;
        const directPrice=hasPrice?directRatioCheck(segments,sourcePrice,appliedPrice,4):null;
        const priceCheck=!hasPrice?null:price?(state,selection)=>price(state,selection)||directPrice(state,selection):directPrice;
        const pairCheck=priceCheck?(state,selection)=>qtyCheck(state,selection)&&priceCheck(state,selection):qtyCheck;
        if(sameAllowed){
          const samePath=sameUnitCheck(segments);
          possible=(state,selection)=>samePath(state,selection)||pairCheck(state,selection);
        }else possible=pairCheck;
      }
    }
    const matches=new Map();
    const check=(pPath,aPath,state)=>{
      if(basis){
        return editedQty(basis,basisInfo,qty,appliedSplits(splits,state,0),aPath,paths)===applied&&
          (sourcePrice===null||appliedPrice===null||
            (sameUnit(pPath,aPath)&&(priceCorrection||sourcePrice===appliedPrice))||
            witnessMatch(sourcePrice,appliedPrice,pPath,aPath,4,paths.price));
      }
      if(pPath===aPath)return allowEqual&&qty===applied&&
        (priceCorrection||sourcePrice===null||appliedPrice===null||sourcePrice===appliedPrice);
      if(sameUnit(pPath,aPath)&&allowEqual&&qty===applied&&
        (priceCorrection||sourcePrice===null||appliedPrice===null||sourcePrice===appliedPrice))return true;
      if(!matches.has(pPath))matches.set(pPath,new Map());
      const byAssets=matches.get(pPath);
      if(!byAssets.has(aPath)){
        byAssets.set(aPath,witnessMatch(qty,applied,pPath,aPath,6,paths.quantity)&&
          (sourcePrice===null||appliedPrice===null||witnessMatch(sourcePrice,appliedPrice,pPath,aPath,4,paths.price)));
      }
      return byAssets.get(aPath);
    };
    return enumerateAssignments(splits,choices,paths,check,accept,possible,stopIfNonExhaustive);
  }
  const groupTicker=(pair,row)=>linkTicker(row.ticker||assetTradeTicker(allocItemById(pair.assets?.allocation,row.targetId)));
  function groupPaths(sequence,{empty,prepend}){
    const byCode=new Map();
    for(let i=sequence.length-1;i>=0;i--){
      const split=sequence[i],code=linkTicker(split.ticker);
      byCode.set(code,prepend(byCode.get(code)||empty,split));
    }
    return code=>byCode.get(code)||empty;
  }
  function groupRowHasQuantity(row,reflected){
    const qty=finite(row.qty);
    // 플래너만 0주로 반올림된 옛 행은 실제 감액이 남아 있으면 역상 검증에 포함한다.
    return qty!==null&&(qty>0||qty===0&&(reflected?.qty!=null||finite(reflected?.shares)<0||finite(reflected?.amount)<0));
  }
  function groupTradeRows(pair,execution,record){
    const reflected=new Map((record.items||[]).map(row=>[row.id,row]));
    return (execution.rows||[]).filter(row=>groupRowHasQuantity(row,reflected.get(row.targetId)))
      .map(row=>({id:row.targetId,code:groupTicker(pair,row),qty:finite(row.qty),applied:reflected.get(row.targetId)?.qty}));
  }
  function groupQtyRange(qty,p,a,paths){
    if(p===a)return {lo:qty,hi:qty};
    const source=pathBounds(qty,p,6,paths.quantity),direct=sameUnit(p,a)?qty:null;
    if(!source){
      const value=direct??directUnitValue(qty,p,a,6);
      return value===null?null:{lo:value,hi:value};
    }
    const [lo,hi]=source.map(value=>forwardValue(value,a,6));
    return {
      lo:direct===null?lo:Math.min(lo,direct),hi:direct===null?hi:Math.max(hi,direct),
      a,source,direct,fixed:lo===hi?lo:undefined,
    };
  }
  const groupTotalTolerance=1e-8;
  function groupAssetQuantities(pair,execution,record,pPath,aPath,paths){
    const quantities=new Map(),ranges=[];
    let planner=0,low=0,high=0,allReachable=true;
    for(const {id,code,qty,applied} of groupTradeRows(pair,execution,record)){
      planner+=qty;
      // 호출부에서 검증한 명시 수량은 확정값이다. 옛 기록의 실제 shares는 역상 범위에 넣지 않는다.
      const stated=finite(applied),range=stated===null?groupQtyRange(qty,pPath(code),aPath(code),paths):{lo:stated,hi:stated};
      if(!range){allReachable=false;continue;}
      low+=range.lo;high+=range.hi;
      if(range.lo===range.hi)quantities.set(id,range.lo);
      else ranges.push({id,...range});
    }
    const qty=plus(execution.qty),applied=plus(record.qty);
    if(!allReachable||qty===null||applied===null)return quantities;
    const target=applied-(qty-planner);
    // 실제 도달하는 합계가 이미 확인됐으므로 다른 행의 상하한을 빼고 6자리 수량이 하나일 때만 복원한다.
    for(const {id,lo,hi} of ranges){
      const floor=round(Math.max(lo,target-(high-hi)-groupTotalTolerance),6);
      const ceil=round(Math.min(hi,target-(low-lo)+groupTotalTolerance),6);
      if(floor===ceil)quantities.set(id,floor);
    }
    return quantities;
  }
  function groupSplitCheck(pair,execution,record,qty,applied,splits,fixed,paths,allowEqual){
    const stated=(record.items||[]).filter(row=>row.qty!=null);
    const rows=groupTradeRows(pair,execution,record).map(row=>({...row,applied:row.applied==null?undefined:finite(row.applied)}));
    const matched=rows.filter(row=>row.applied!==undefined);
    if(stated.length!==new Set(stated.map(row=>row.id)).size||matched.length!==stated.length||
      new Set(matched.map(row=>row.id)).size!==matched.length)return ()=>false;
    const codes=new Set(rows.map(row=>row.code).filter(Boolean));
    const pGroup=buildGroupPaths(splits,fixed,0,paths,codes),aGroup=buildGroupPaths(splits,fixed,1,paths,codes);
    // 총계가 비어 있어도 명시한 행은 현재 분할 경로에서 각각 성립해야 한다.
    const checkTotal=qty!==null&&applied!==null;
    const targetQty=checkTotal?applied-(qty-rows.reduce((sum,row)=>sum+row.qty,0)):0;
    let remaining=splitSearchLimit;
    return (_p,_a,state)=>{
      if(!rows.length)return false;
      if(remaining--<=0)return undefined;
      const pPath=pGroup(state),aPath=aGroup(state);
      if(rows.every(({code})=>pPath(code)===aPath(code)))return (!checkTotal||allowEqual)&&
        rows.every(row=>row.applied===undefined||row.applied===row.qty);
      const ranges=[];
      let target=targetQty;
      for(const {code,qty,applied:logical} of rows){
        const p=pPath(code),a=aPath(code);
        if(logical!==undefined){
          if(logical===null||logical<0||!(sameUnit(p,a)&&logical===qty||witnessMatch(qty,logical,p,a,6,paths.quantity)))return false;
          target-=logical;continue;
        }
        if(!checkTotal)continue;
        const range=groupQtyRange(qty,p,a,paths);
        if(!range)return false;
        if(range.lo===range.hi)target-=range.lo;
        else ranges.push(range);
      }
      if(!checkTotal)return true;
      const matched=groupSumMatches(ranges,target,()=>remaining-->0,paths.quantity);
      return remaining<0?undefined:matched;
    };
  }
  // 양끝은 가지치기에만 쓴다. 남은 합계에 들어오는 실제 자산 수량을 차례로 찾아 마지막 행까지 확인한다.
  function groupSumMatches(rows,target,spend,qtyCache){
    const tolerance=groupTotalTolerance;
    rows.sort((a,b)=>Number(a.fixed===undefined)-Number(b.fixed===undefined)||Number(!a.a.next)-Number(!b.a.next)||(a.hi-a.lo)-(b.hi-b.lo));
    const low=Array(rows.length+1).fill(0),high=low.slice();
    for(let i=rows.length-1;i>=0;i--){
      low[i]=rows[i].lo+low[i+1];
      high[i]=rows[i].hi+high[i+1];
    }
    function search(i,wanted){
      if(i===rows.length)return Math.abs(wanted)<=tolerance;
      const {lo,hi,a,source,direct,fixed}=rows[i];
      const floor=Math.max(lo,wanted-high[i+1]-tolerance);
      const ceil=Math.min(hi,wanted-low[i+1]+tolerance);
      if(!(floor<=ceil))return false;
      if(direct!==null&&direct>=floor&&direct<=ceil&&spend()&&search(i+1,wanted-direct))return true;
      if(fixed!==undefined)return fixed>=floor&&fixed<=ceil&&spend()&&search(i+1,wanted-fixed);
      const steps=[];
      for(let s=a;s.next;s=s.next)steps.push(s);
      let next=floor;
      while(next<=ceil&&spend()){
        const pt=round(next,6);
        let bounds;
        if(qtyCache&&a.next&&pt===round(ceil,6))bounds=pt>=next&&pt<=ceil?pathBounds(pt,a,6,qtyCache):null;
        else{
          bounds=[next,ceil];
          for(let j=steps.length-1;j>=0&&bounds;j--)bounds=invertStep(bounds,steps[j],6);
        }
        if(!intersects(source,bounds))return false;
        const value=forwardValue(Math.max(source[0],bounds[0]),a,6);
        if(search(i+1,wanted-value))return true;
        // 반올림 경계에서 +1e-6을 더하면 오차가 겹쳐 바로 다음 출력값을 건너뛸 수 있다.
        const [below,above]=crossing(x=>forwardValue(x,a,6)>value,Math.max(source[0],bounds[0]));
        if(!Number.isFinite(above)||above>Math.min(source[1],bounds[1])||above<=below)return false;
        next=forwardValue(above,a,6);
        if(!(next>value))return false;
      }
      return false;
    }
    return search(0,target);
  }
  function tradeSplits(pair,record){
    const at=Date.parse(record.at);
    return (pair.planner?.splitLog||[]).filter(split=>split&&!split.dismissed&&!(Date.parse(split.appliedAt)<at));
  }
  function relevantSplits(pair,original,record,extraRows){
    const execution=original.kind==="sell"?original.value[1]?.execution:null;
    const reflected=execution?.group?new Map((record.items||[]).map(row=>[row.id,row])):null;
    const tickers=execution?.group
      ?new Set([...(execution.rows||[]),...(extraRows||[])].filter(row=>groupRowHasQuantity(row,reflected.get(row.targetId)))
        .map(row=>groupTicker(pair,row)).filter(Boolean))
      :new Set([execution?groupTicker(pair,execution):linkTicker(original.ticker)].filter(Boolean));
    return tradeSplits(pair,record).filter(split=>tickers.has(linkTicker(split.ticker)));
  }
  // 옛 splitLog(plannerTrades·assetsTrades 없음)는 동기화 기준(base)·원격(remote)의 실제 체결 상태와 대조해
  // 이미 적용·제외가 확정된 이력을 고정하고, 같은 이력에서 더 적은 분할로 되돌아가는 구형 탭 혼입을 막는다.
  const assignmentKey=(state,wildcards)=>state.map(([p,a],i)=>wildcards?.has(i)?"*":Number(p)+2*Number(a)).join("");
  function inferLegacyEvidence(context,key,recordAt,targetSplits,paths){
    const locks=new Map(),constraints=[];
    let remoteSameSplits=null,remoteWildcards=null;
    const hasLegacy=targetSplits.some(s=>!Array.isArray(s.plannerTrades)||!Array.isArray(s.assetsTrades));
    if(!hasLegacy||!context)return {locks,remoteSameSplits,remoteWildcards,constraints};
    const targetIds=targetSplits.map(s=>s.id);
    for(const [name,snap] of [["base",context.base],["remote",context.remote]]){
      if(!snap?.planner||!snap?.assets)continue;
      const sRec=trades(snap)[key],sOrig=sRec&&target(snap.planner,key);
      if(!sOrig||sRec.at!==recordAt)continue;
      const sAmt=executionAmounts(sOrig),sQty=plus(sAmt?.qty),sApplied=plus(sRec.qty);
      if(!hasTradeQuantity(sOrig,sRec,sQty,sApplied))continue;
      const sSplits=relevantSplits(snap,sOrig,sRec);
      if(!sSplits.length)continue;
      const sameIds=name==="remote"&&sSplits.length===targetIds.length&&sSplits.every((s,i)=>s.id===targetIds[i]);
      const remoteMatches=sameIds?new Set():null;
      let common=null,allowPriceEdit=false,dropped=new Set();
      const collect=state=>{
        if(remoteMatches)remoteMatches.add(assignmentKey(state,dropped));
        if(!common)common=state.map((choice,i)=>dropped.has(i)?null:choice);
        else for(let i=0;i<state.length;i++){
          const first=common[i];
          if(first&&(state[i][0]!==first[0]||state[i][1]!==first[1]))common[i]=null;
        }
        return false;
      };
      const onDropped=set=>{dropped=set;};
      let result=searchSplitPair(snap,sOrig,sRec,sQty,sApplied,sSplits,key,locks,paths,true,collect,{collapseCommon:true,onDropped,stopIfNonExhaustive:true});
      const [sPrice,sAppliedPrice]=tradePrices(sOrig,sRec);
      if(!common&&sQty===sApplied&&sPrice!==null&&sAppliedPrice!==null&&sPrice!==sAppliedPrice){
        allowPriceEdit=true;dropped=new Set();
        result=searchSplitPair(snap,sOrig,sRec,sQty,sApplied,sSplits,key,locks,paths,true,collect,{priceCorrection:true,collapseCommon:true,onDropped,stopIfNonExhaustive:true});
      }
      if(result===undefined){
        if(!common)return {locks,remoteSameSplits,remoteWildcards,constraints,unresolved:true};
        // 제한 전에 찾은 일부 결과만으로는 ID를 고정할 수 없다. 현재 후보를 기준에도 대입한다.
        const inherited=new Map(locks),options=allowPriceEdit?{priceCorrection:true}:{};
        constraints.push(required=>searchSplitPair(snap,sOrig,sRec,sQty,sApplied,sSplits,key,inherited,paths,true,()=>true,{...options,required})===true);
        continue;
      }
      if(common){
        common.forEach((choice,i)=>{if(choice)locks.set(sSplits[i].id,choice);});
        if(remoteMatches){remoteSameSplits=remoteMatches;remoteWildcards=dropped.size?dropped:null;}
      }
    }
    return {locks,remoteSameSplits,remoteWildcards,constraints};
  }
  function splitExplainsTrade(pair,key,original,record,qty,applied,context,priceOnly){
    const splits=relevantSplits(pair,original,record);
    const execution=original.kind==="sell"?original.value[1]?.execution:null;
    if(!splits.length&&!execution?.group&&!record.splitBasis)return priceOnly;
    const paths=splitPaths();
    const {locks,remoteSameSplits,remoteWildcards,constraints,unresolved}=inferLegacyEvidence(context,key,record.at,splits,paths);
    return !unresolved&&searchSplitPair(pair,original,record,qty,applied,splits,key,locks,paths,priceOnly,state=>{
      if(remoteSameSplits&&!remoteSameSplits.has(assignmentKey(state,remoteWildcards)))return false;
      if(!constraints.length)return true;
      const required=new Map(splits.map(({id},i)=>[id,state[i]]));
      return constraints.every(matches=>matches(required));
    },{priceCorrection:priceOnly,collapseCommon:!constraints.length,allowDrop:remoteSameSplits?remoteWildcards||new Set():null});
  }
  // 기존 체결의 양쪽 경로로 새 입력을 자산 단위에 옮긴다. 누적 분할 단위가 같으면 그대로 쓰고,
  // 플래너 반올림의 실제 역상이 없으면 현재 단위 비율의 직접 환산을 시도한다.
  function convertEdit(value,p,a,digits,paths){
    if(plus(value)===null||sameUnit(p,a))return value;
    const cache=digits===6?paths.quantity:paths.price;
    const bounds=pathBounds(value,p,digits,cache);
    if(!bounds)return directUnitValue(value,p,a,digits);
    let near=value;
    for(let step=p;step.next;step=step.next)near/=splitRatio(step,digits);
    near=Math.min(bounds[1],Math.max(bounds[0],near));
    const rounded=round(near,digits);
    if(rounded>=bounds[0]&&rounded<=bounds[1])near=rounded;
    const converted=forwardValue(near,a,digits);
    return plus(converted);
  }
  function editPaths(pair,key,convert,{extraRows,project=false}={}){
    const record=trades(pair)[key],original=record&&target(pair.planner,key);
    if(!original)return undefined;
    const qty=plus(executionAmounts(original)?.qty),applied=plus(record.qty);
    const splits=relevantSplits(pair,original,record,extraRows);
    const group=original.kind==="sell"&&original.value[1]?.execution?.group;
    if((!splits.length&&!(project&&group)&&!record.splitBasis)||!hasTradeQuantity(original,record,qty,applied))return undefined;
    const paths=splitPaths();
    const unscoped=splits.filter(s=>!Array.isArray(s.plannerTrades)||!Array.isArray(s.assetsTrades));
    const ambiguous=unscoped.length>0;
    if(project&&ambiguous&&!group&&!record.splitBasis&&splits.length*2**unscoped.length>128){
      // 긴 옛 이력은 확정된 뒷부분만으로 역상 부재를 확인할 때 후속 환산을 찾는다.
      // 미리보기는 체결마다 실행된다. 불분명한 과거 입력에는 단계별 반올림을 유지한다.
      const suffix=splits.slice(splits.lastIndexOf(unscoped.at(-1))+1)
        .filter(s=>s.planner&&s.plannerTrades.includes(key));
      const p=splitPath(suffix,paths),[price,appliedPrice]=tradePrices(original,record);
      if(pathBounds(qty,p,6,paths.quantity)&&
        (price===null||appliedPrice===null||pathBounds(price,p,4,paths.price)))return undefined;
    }
    let result,conflict=false,collapsedIds=[],omitted=[];
    const basisInfo=record.splitBasis?parseSplitBasis(record.splitBasis,splits):null;
    const serialized=value=>{
      if(!project&&!group&&value&&typeof value==="object")return JSON.stringify([value.qty,value.price]);
      return JSON.stringify(value?.rows?[...value.rows]:value);
    };
    const found=searchSplitPair(pair,original,record,qty,applied,splits,key,null,paths,qty===applied,(state,p,a)=>{
      let candidate=convert(p,a,paths,original,record,appliedSplits(splits,state,0),basisInfo,omitted);
      if(!project&&!group&&candidate?.splitBasis&&collapsedIds.length&&candidate.splitBasis!==record.splitBasis){
        const req=new Set(candidate.splitBasis.planner),opt=new Set([...(candidate.splitBasis.optional||[]),...collapsedIds]);
        const optional=splits.filter(s=>opt.has(s.id)&&!req.has(s.id)).map(s=>s.id);
        candidate={...candidate,splitBasis:{...candidate.splitBasis,...(optional.length?{optional}:{})}};
      }
      if(!ambiguous){result=candidate;return true;}
      if(project&&(!candidate||(!candidate.rows&&candidate.qty==null&&candidate.price==null))){
        // 단계별 반올림으로 설명되는 후보가 하나라도 있으면 그 경우와 다른 환산을 쓰지 않는다.
        result=candidate;
        return true;
      }
      if(result!==undefined&&serialized(result)!==serialized(candidate)){conflict=true;return true;}
      if(!project&&!group&&result&&candidate&&JSON.stringify(result.splitBasis)!==JSON.stringify(candidate.splitBasis)){
        const merged=mergeSplitBasis(result.splitBasis,candidate.splitBasis,splits);
        if(merged===null){conflict=true;return true;}
        result={...result,splitBasis:merged};
      }
      if(result===undefined)result=candidate;
      return false;
    },{priceCorrection:true,collapseCommon:true,extraRows,onCollapsed:ids=>{collapsedIds=ids;},
      onDropped:indices=>{omitted=[...indices].map(i=>splits[i]);}});
    if(!project)return conflict||found===undefined?null:result??null;
    // 범위 배열이 없어도 모든 증거가 같은 결과를 내면 후속 분할에 쓸 수 있다.
    if(group&&(conflict||found===undefined))return result!==undefined?{ambiguous:true}:null;
    if(conflict||found===undefined)return undefined;
    return result??null;
  }
  // 체결 뒤 자산 쪽 누적 분할 단위의 분모가 1이 아니면 처음 정수였던 반영도 소수 격자로 옮겨졌다.
  // 이 근거는 현재 반영량·보유량이 정수로 돌아와도 남으므로 소수점 정정 단위를 유지한다(플래너만 분할된 자산은 정수 계약 유지).
  // 후보 경로가 여럿이면 모든 후보의 자산 단위가 소수 격자일 때만 근거로 쓴다.
  function fractionalAssetUnit(path,optional){
    const [num,den]=pathUnit(path);
    if(den===1n)return false;
    const ratios=optional.map(({from,to})=>reduceRatio(BigInt(to),BigInt(from)));
    const numerators=Array(ratios.length+1);
    numerators[ratios.length]=1n;
    for(let i=ratios.length-1;i>=0;i--)numerators[i]=numerators[i+1]*ratios[i][0];
    // 남은 후보를 모두 고려해도 분모를 약분할 수 없으면 소수 단위다.
    if(numerators[0]%den!==0n)return true;
    if(ratios.length>16)return false; // 옛 적용 여부를 제한 안에서 확인할 수 없으면 소수 단위의 근거로 삼지 않는다.
    function integerCandidate(i,n,d){
      if(d===1n)return true;
      if(numerators[i]%d!==0n)return false;
      const [mult,div]=ratios[i];
      const [nextNum,nextDen]=reduceRatio(n*mult,d*div);
      return integerCandidate(i+1,n,d)||integerCandidate(i+1,nextNum,nextDen);
    }
    return !integerCandidate(0,num,den);
  }
  // 미리보기가 shares·exact를 바꿀 때 사용한 코드 표기를 따른다.
  const reflectedTicker=(alloc,row)=>planTicker(row.ticker)||planTicker(assetTradeTicker(allocItemById(alloc,row.id)));
  const noSplitAlias=(splits,code)=>splits.every(s=>linkTicker(s.ticker)!==linkTicker(code)||planTicker(s.ticker)===code);
  function reflectedShareIds(pair,key,record,units,splits){
    const alloc=pair.assets?.allocation;
    const ids=new Set(),paths=splitPaths();
    const assetSplits=Number.isFinite(Date.parse(record.at))?splits.filter(s=>s.assets):[];
    for(const row of record.items||[]){
      if(finite(row?.shares)===null)continue;
      const code=reflectedTicker(alloc,row);
      if(!code)continue;
      if(!units.has(code)){
        // 출처 밖 종목과 분할매수는 양쪽 qty·price로 적용 여부를 역산할 수 없다.
        // 명시 적용만 근거로 삼고, 적용 범위를 모르는 옛 이력으로 정수 단위가 될 수 있는지도 본다.
        const matches=assetSplits.filter(s=>planTicker(s.ticker)===code);
        const applied=matches.filter(s=>Array.isArray(s.assetsTrades)&&s.assetsTrades.includes(key));
        const optional=matches.filter(s=>!Array.isArray(s.assetsTrades));
        units.set(code,fractionalAssetUnit(splitPath(applied,paths),optional));
      }
      if(units.get(code))ids.add(row.id);
    }
    return ids;
  }
  function tradeEditInAssets(pair,key,trade){
    const record=trades(pair)[key];
    if(!record)return trade;
    const purchase=key.startsWith("buy:"); // 분할매수의 출처와 반영 기록은 이미 같은 문서·수량 단위에 있다.
    const original=purchase?null:target(pair.planner,key);
    if(!purchase&&!original)return trade;
    let fractional=null;
    const converted=purchase?trade:editPaths(pair,key,(p,a,paths,original,record,plannerSteps,_basis,omitted)=>{
      fractional=fractional!==false&&fractionalAssetUnit(a,omitted);
      const previousQty=plus(executionAmounts(original)?.qty),[previousPrice,appliedPrice]=tradePrices(original,record);
      const changedQty=plus(trade.qty)!==null&&trade.qty!==previousQty;
      const splitBasis=changedQty&&(p.next||a.next)?{qty:trade.qty,planner:plannerSteps.map(s=>s.id)}:record.splitBasis;
      const qty=changedQty?directUnitValue(trade.qty,p,a,6,{currentEdit:true})
        :plus(trade.qty)===null?trade.qty:plus(record.qty);
      const price=sameUnit(p,a)?trade.price:trade.price===previousPrice&&appliedPrice!==null?appliedPrice:convertEdit(trade.price,p,a,4,paths);
      if(plus(trade.qty)!==null&&qty===null||plus(trade.price)!==null&&price===null)return null;
      return {...trade,qty,price,splitBasis};
    });
    if(converted===null)return null;
    const units=new Map(),splits=tradeSplits(pair,record);
    if(fractional!==null){
      const execution=original.kind==="sell"?original.value[1]?.execution:null;
      const source=execution
        ?planTicker(execution.ticker)||planTicker(assetTradeTicker(allocItemById(pair.assets?.allocation,execution.targetId)))
        :planTicker(original.ticker);
      if(noSplitAlias(splits,source))units.set(source,fractional);
    }
    const fractionalShareIds=reflectedShareIds(pair,key,record,units,splits);
    return fractionalShareIds.size?{...(converted??trade),fractionalShareIds}:converted??trade;
  }
  function groupEditInAssets(pair,key,rows){
    const fractional=new Map();
    const converted=editPaths(pair,key,(pSeq,aSeq,paths,original,record,_steps,_basis,omitted)=>{
      const pPath=groupPaths(pSeq,paths),aPath=groupPaths(aSeq,paths);
      for(const row of rows){
        const code=groupTicker(pair,row);
        fractional.set(row.targetId,fractional.get(row.targetId)!==false&&fractionalAssetUnit(aPath(code),omitted.filter(s=>linkTicker(s.ticker)===code)));
      }
      const execution=original.value[1].execution;
      const previous=new Map(execution.rows.map(row=>[row.targetId,row.qty]));
      const quantities=groupAssetQuantities(pair,execution,record,pPath,aPath,paths);
      const reflected=new Map((record.items||[]).map(row=>[row.id,Math.abs(row.qty??row.shares)]));
      const out=[];
      for(const row of rows){
        const code=groupTicker(pair,row),p=pPath(code),a=aPath(code),old=plus(reflected.get(row.targetId));
        let qty=convertEdit(row.qty,p,a,6,paths);
        if(row.qty===previous.get(row.targetId)){
          qty=quantities.get(row.targetId)??(!sameUnit(p,a)&&old!==null&&witnessMatch(row.qty,old,p,a,6,paths.quantity)?old:qty);
        }
        if(plus(row.qty)!==null&&qty===null)return null;
        out.push({...row,qty});
      }
      return out;
    },{extraRows:rows});
    if(converted===undefined)return rows;
    if(!converted)return null;
    const record=trades(pair)[key],alloc=pair.assets?.allocation,splits=tradeSplits(pair,record);
    const reflected=new Map((record.items||[]).map(row=>[row.id,row]));
    let scoped;
    return converted.map(row=>{
      const saved=reflected.get(row.targetId),code=planTicker(row.ticker)||reflectedTicker(alloc,{id:row.targetId});
      const same=(!saved||reflectedTicker(alloc,saved)===code)&&noSplitAlias(splits,code);
      const fractionalSplit=same?fractional.get(row.targetId)
        :(scoped??=reflectedShareIds(pair,key,record,new Map(),splits)).has(row.targetId);
      return fractionalSplit?{...row,fractionalSplit:true}:row;
    });
  }
  // 입력 때 남긴 정정 근거 또는 확인 가능한 역상 부재를 후속 분할에 사용한다.
  // 증거가 모자란 옛 이력은 splitPreview에서 원래의 단계별 반올림을 적용한다.
  function splitEditedAmounts(pair,key,step){
    if(!plannerTradeKey(key))return null;
    return editPaths(pair,key,(p,a,paths,original,record,plannerSteps,basisInfo)=>{
      const code=linkTicker(step.ticker);
      const adjusted=(value,applied,p,a,digits,cache)=>{
        if(p===a||pathBounds(value,p,digits,cache))return null;
        const before=directUnitValue(value,p,a,digits);
        return before!==null&&(applied===null||applied===before)
          ?{before,after:directUnitValue(value,p,a,digits,{next:step})}:null;
      };
      const execution=original.kind==="sell"?original.value[1]?.execution:null;
      if(execution?.group){
        const planner=groupPaths(p,paths),assets=groupPaths(a,paths),rows=new Map();
        const quantities=groupAssetQuantities(pair,execution,record,planner,assets,paths);
        for(const row of execution.rows||[]){
          if(!quantities.has(row.targetId)||groupTicker(pair,row)!==code)continue;
          const before=quantities.get(row.targetId);
          const converted=adjusted(finite(row.qty),before,planner(code),assets(code),6,paths.quantity);
          rows.set(row.targetId,converted??{before,after:round(before*(step.to/step.from),6)});
        }
        return {rows};
      }
      const ticker=execution?groupTicker(pair,execution):linkTicker(original.ticker);
      if(code!==ticker)return null;
      const qty=plus(executionAmounts(original)?.qty),[price,appliedPrice]=tradePrices(original,record);
      const after=record.splitBasis?editedQty(record.splitBasis,basisInfo,qty,plannerSteps,a,paths,step)
        :adjusted(qty,plus(record.qty),p,a,6,paths.quantity)?.after;
      return {qty:after,
        price:price===null||appliedPrice===null?undefined:adjusted(price,appliedPrice,p,a,4,paths.price)?.after};
    },{project:true});
  }
  // 취소 후 잔존 반영과 구형 탭 경쟁의 서로 다른 체결을 게시 전에 감지한다.
  function assertTradePaired(pair,key,context){
    const record=trades(pair)[key], original=record&&target(pair.planner,key);
    if(!original)return;
    if(original.kind==="sell"?!original.value.some(Boolean):original.value===null){
      throw Error("취소된 체결의 계좌 반영이 남아 동기화를 보류했습니다. 이전 화면을 닫고 체결과 자산 기록을 확인해 주세요.");
    }
    // 반영의 체결 입력값만 비교한다. 계좌의 items 증감은 환산·반올림·보유량 한도로 달라질 수 있다.
    const amounts=executionAmounts(original), qty=plus(amounts?.qty), applied=plus(record.qty);
    const value=plus(amounts?.value), appliedValue=plus(record.value);
    const [price,appliedPrice]=tradePrices(original,record);
    const priceOnly=qty===applied;
    // 같은 수량·같은 가격이어도 누적 분할 단위가 다르면 단위가 맞는 수량·가격이어야 한다. 같은 최종 단위의 가격 정정은 허용한다.
    const valueMismatch=value!==null&&appliedValue!==null&&value!==appliedValue;
    if(valueMismatch||hasTradeQuantity(original,record,qty,applied)&&
      !splitExplainsTrade(pair,key,original,record,qty,applied,context,priceOnly)){
      const field=priceOnly&&!valueMismatch&&price!==null&&appliedPrice!==null&&price!==appliedPrice?"가격의 분할 단위가":"수량 또는 금액이";
      throw Error(`체결과 계좌 반영에 기록한 ${field} 달라 동기화를 보류했습니다. 이전 화면을 닫고 체결과 자산 기록을 확인해 주세요.`);
    }
  }
  function assertPaired(pair,context){
    for(const key of keys(pair))assertTradePaired(pair,key,context);
  }
  async function assertPairedForSync(pair,context,verify){
    if(typeof MessageChannel!=="function")return assertPaired(pair,context);
    const list=keys(pair);
    let started=performance.now();
    for(const [i,key] of list.entries()){
      assertTradePaired(pair,key,context);
      if(i+1===list.length||performance.now()-started<16)continue;
      // 체결 중간에 화면과 입력 처리가 이어지도록 한 작업을 양보한다. 재개 전에 저장 세대를 확인한다.
      await new Promise(resolve=>{
        const {port1,port2}=new MessageChannel();
        port1.onmessage=()=>{port1.close();port2.close();resolve();};
        port2.postMessage(null);
      });
      verify();
      started=performance.now();
    }
  }
  // 자산 원장이 없는 옛 체결도 회차·계좌의 출처다. 현재 보유에 없는지 판정은 기준과 양쪽 자산으로 한다.
  function saleExecutionOrigins(...pairs){
    const byId=new Map();
    for(const pair of pairs)for(const plan of pair?.planner?.plans||[]){
      if(typeof plan?.id!=="string"||!plan.id)continue;
      for(const [slot,fill] of Object.entries(plan.fills||{})){
        if(!/^\d+$/.test(slot)||!Number.isSafeInteger(Number(slot)))continue;
        const execution=fill?.execution;
        for(const row of execution?.group?(execution.rows||[]):execution?[execution]:[]){
          if(typeof row?.targetId!=="string"||!row.targetId)continue;
          if(!byId.has(row.targetId))byId.set(row.targetId,new Set());
          byId.get(row.targetId).add(`sell:${plan.id}:${slot}`);
        }
      }
    }
    return byId;
  }
  // 삭제 계좌의 원본·반영은 기기별 한 쌍이다. 달라진 쌍은 같은 출처의 실제 분할을 재생해 증명한다.
  // 이력은 적용 후보만 알려 준다. 기록에 적힌 수량이나 출처를 근거로 계산하지 않는다.
  function detachedSaleTransition(base,local,remote){
    const same=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
    const cached=[new Map(),new Map()], sides=[local,remote];
    function replay(key,side,id,after){
      const old=trades(base)[key], first=target(base?.planner,key);
      const recordedAt=old?Date.parse(old.at):-Infinity;
      if(!key.startsWith("sell:")||!first?.value[1]||old&&!Number.isFinite(recordedAt)||
        typeof splitPreview!=="function"||typeof applySplit!=="function")return false;
      const previous=base.planner.splitLog||[], latest=side?.planner?.splitLog||[];
      if(latest.length<=previous.length||!previous.every((step,i)=>same(step,latest[i])))return false;
      const log=latest.slice(previous.length), ids=new Set(previous.map(step=>step.id));
      for(const step of log){
        if(!step?.id||ids.has(step.id)||!Number.isFinite(Date.parse(step.appliedAt)))return false;
        ids.add(step.id);
      }
      const grouped=first.value[1].execution?.group===true;
      const current=grouped?target(side.planner,key):null, currentExecution=current?.value[1]?.execution;
      const liveIds=new Set((side.assets?.allocation?.groups||[]).flatMap(group=>(group.items||[]).map(item=>item.id)));
      const eligibleIds=new Set((grouped?(first.value[1].execution.rows||[]):[]).map(row=>row.targetId).filter(id=>liveIds.has(id)));
      const laterReceipt=trades(side)[key];
      const previews=new Map();
      function explainsLiveScope(pair,step,document,replayed){
        if(!eligibleIds.size||currentExecution?.group!==true)return false;
        if(!previews.has(step.id)){
          const allocation={...side.assets?.allocation,trades:laterReceipt?{[key]:laterReceipt}:{}};
          previews.set(step.id,splitPreview({plans:[current.owner],splitLog:latest},{allocation},step));
        }
        const executionRows=currentExecution.rows||[], receiptRows=laterReceipt?.items||[];
        const priorReceipt=trades(pair)[key];
        const replayRows=target(pair.planner,key)?.value[1]?.execution?.rows||[], priorItems=priorReceipt?.items||[];
        const changesOf=(shown,doc)=>shown.items.filter(item=>item.document===doc).flatMap(item=>
          item.trades.filter(trade=>trade.key===key).flatMap(trade=>trade.changes));
        const latestPreview=previews.get(step.id);
        const rows=document==="planner"?executionRows:receiptRows, oldRows=document==="planner"?replayRows:priorItems;
        const field=document==="planner"?"targetId":"id", rowField=document==="planner"?"rows":"items";
        const changes=changesOf(latestPreview,document);
        const edited=row=>{
          const id=row?.[field];
          if(!eligibleIds.has(id)||rows.filter(other=>other[field]===id).length!==1)return false;
          const prior=oldRows.filter(other=>other[field]===id);
          return prior.length<2&&!same(prior[0],row);
        };
        if(changes.some(({path})=>path.at(-3)===rowField&&edited(rows[path.at(-2)])))return true;
        if(document!=="assets")return false;
        // 생존 계좌의 중간 편집 순서는 두 스냅샷에 없다. 증명하는 것은 금액이 아니라 분할 적용 범위다.
        // 동일한 회차의 계좌 ID와 실제 분할 미리보기의 기록된 종목을 사용한다. 현재 연결 종목을 역적용하지 않는다.
        const withoutReceipt=new Set(executionRows.filter(row=>{
          const id=row.targetId;
          return eligibleIds.has(id)&&row.qty===0&&
            executionRows.filter(r=>r.targetId===id).length===1&&replayRows.filter(r=>r.targetId===id).length===1&&
            !receiptRows.some(item=>item.id===id);
        }).map(row=>row.targetId));
        const affectedRows=(preview,source)=>changesOf(preview,"planner")
          .filter(({path})=>path.at(-3)==="rows").map(({path})=>source[path.at(-2)]).filter(Boolean);
        const historical=affectedRows(replayed,replayRows), latestRows=affectedRows(latestPreview,executionRows);
        const canFill=row=>row.plannedQty>0||row.qty>0;
        if([...historical,...latestRows].some(row=>withoutReceipt.has(row.targetId)&&canFill(row)))return true;

        // 옛 총계에는 원장 행이 없는 삭제 계좌의 원본도 들어갈 수 있다. 같은 단위의 삭제 원본과
        // 실제 반영 가능했던 생존 계좌가 함께 있을 때만 허용하며, 계좌별 재생 투영은 그대로 확인한다.
        if(old?.qty>0)return false;
        const omittedArchived=historical.some(row=>row.qty>0&&!liveIds.has(row.targetId)&&
          !receiptRows.some(item=>item.id===row.targetId)&&!priorItems.some(item=>item.id===row.targetId));
        const reverted=[...replayRows,...executionRows].some(row=>withoutReceipt.has(row.targetId)&&canFill(row));
        return omittedArchived&&
          (laterReceipt?.qty>0&&(rows.some(edited)||reverted)&&changes.some(({path})=>path.length===4&&path.at(-1)==="qty")||
           !laterReceipt&&reverted);
      }
      const initial={planner:{plans:[first.owner],splitLog:previous},assets:{allocation:{...base.assets?.allocation,trades:old?{[key]:old}:{}}}};
      let budget=512;
      const choices=(enabled,keys,step)=>!enabled||step.dismissed||Date.parse(step.appliedAt)<recordedAt?[false]:
        Array.isArray(keys)?[keys.includes(key)]:[true,false];
      function visit(pair,index){
        if(index===log.length)return same(projection(pair,key,id),after);
        if(--budget<0)return false; // 이력이 불완전하면 제한 안에서 확인된 경로만 인정한다.
        const step=log[index], next=pair=>visit(pair,index+1);
        const planner=choices(step.planner,step.plannerTrades,step), assets=choices(step.assets,step.assetsTrades,step);
        let shown;
        for(const p of planner)for(const a of assets){
          const logStep={...step,plannerTrades:p?[key]:[],assetsTrades:a?[key]:[]};
          const withLog=doc=>({...doc,splitLog:[...pair.planner.splitLog,logStep]});
          if(!p&&!a){
            if(next({...pair,planner:withLog(pair.planner)}))return true;
            continue;
          }
          try{
            shown??=splitPreview(pair.planner,pair.assets,step);
            const skip=Object.fromEntries(shown.items.flatMap(item=>item.trades.filter(t=>t.key!==key).map(t=>[t.key,false])));
            const applied=applySplit(pair.planner,pair.assets,shown,{groups:{plans:p,allocation:false,trades:a},trades:skip});
            // 회차 전체를 선택했어도 기준 재생에는 없는 생존 계좌의 변경이 실제 미리보기에 있어야 예외를 인정한다.
            // 미선택 쪽 쓰기와 삭제 계좌 투영은 별도 제한이며, 이 근거의 값은 기준 재생에 섞지 않는다.
            const matchesScope=(selected,changed,document)=>selected===changed||
              (selected&&!changed&&explainsLiveScope(pair,step,document,shown));
            if(!matchesScope(p,applied.plannerTrades.includes(key),"planner")||
              !matchesScope(a,applied.assetsTrades.includes(key),"assets"))continue;
            if(next({planner:withLog(applied.plannerData),assets:applied.assetsDoc}))return true;
          }catch{/* 실제 적용이 성립한 경로만 남긴다. */}
        }
        return false;
      }
      return visit(initial,0);
    }

    function archivedSource(pair,key,id){
      const source=target(pair?.planner,key), fill=source?.value[1], execution=fill?.execution;
      if(!fill)return null;
      // 직접 매도는 계좌별 execution이 없는 옛 형식이므로 기준 ETF와 회차 체결을 함께 비교한다.
      if(!execution)return ["direct",source.ticker,source.value];
      const rows=execution.group?(execution.rows||[]).filter(row=>row.targetId===id):
        execution.targetId===id?[execution]:[];
      return rows.length?[execution.group?"group":"single",rows]:null;
    }
    function projection(pair,key,id){
      const record=trades(pair)[key], original=archivedSource(pair,key,id);
      const rows=(record?.items||[]).filter(row=>row.id===id);
      if(rows.length>1||!original&&!rows.length)return null;
      return [rows.length?record.at??null:null,original?.[0]==="direct"?record??null:rows[0]??null,original];
    }
    const check=(side,key,id,sameReceipt,hadReceipt)=>{
      const current=sides[side], paired=!!base?.planner&&!!current?.planner;
      const beforeSource=archivedSource(base,key,id);
      if(base?.planner&&!hadReceipt&&(!beforeSource||beforeSource[0]==="direct"))return null;
      const recorded=trades(current)[key];
      // 분할매도 계획 자체를 지운 쪽은 원본 없이 같은 반영만 남긴다(overlap.select와 같은 판단).
      if(sameReceipt&&(!paired||same(beforeSource,archivedSource(current,key,id))||!target(current.planner,key)))return "kept";
      if(!recorded&&(!paired||!target(current.planner,key)?.value.some(Boolean)))return "cancelled";
      if(!paired)return null;
      const before=projection(base,key,id), after=projection(current,key,id);
      if(!before||!after||!same(before[0],after[0]))return null;
      const cache=cached[side], entry=JSON.stringify([key,id]);
      if(!cache.has(entry))cache.set(entry,replay(key,current,id,after));
      return cache.get(entry)?"split":null;
    };
    return {check,origins:saleExecutionOrigins(base,local,remote)};
  }
  function overlap(local,remote,base){
    const unitsKeys=new Set(keys(local,remote,base)), pairs=[local,remote,base];
    if(pairs.every(pair=>pair?.assets?.allocation)){
      const present=new Set(pairs.flatMap(pair=>(pair.assets.allocation.groups||[]).flatMap(group=>(group.items||[]).map(item=>item.id))));
      for(const [id,origins] of saleExecutionOrigins(...pairs))if(!present.has(id))for(const key of origins)unitsKeys.add(key);
    }
    const units=[...unitsKeys].map(key=>{
      const [l,r,b]=[local,remote,base].map(pair=>{
        const original=target(pair?.planner,key),record=trades(pair)[key];
        return {original,record,value:[original?.ticker??null,original?.value??null,record??null]};
      });
      const same=recordsSync.same, conflict=!same(l.value,r.value)&&!same(l.value,b.value)&&!same(r.value,b.value);
      return {key,l,r,b,conflict};
    });
    return {changed:units.some(({l,r})=>!recordsSync.same(l.value,r.value)),
      conflicts:units.filter(unit=>unit.conflict).map(({key})=>[key.startsWith("sell:")?"plans":"rebuy",key]),
      select(planner,side){
        const choices=new Map();
        for(const {key,l,r,b,conflict} of units){
          if(recordsSync.same(l.value,r.value)&&recordsSync.same(l.value,b.value))continue;
          const selected=conflict?(side==="local"?l:r):recordsSync.same(l.value,b.value)?r:l;
          const dest=target(planner,key);
          if(!key.startsWith("sell:")){
            const ref=dest?.owner??l.original?.owner??r.original?.owner??b.original?.owner;
            const findOwner=doc=>{
              if(!ref)return null;
              const matches=owners(doc,"rebuy").filter(x=>(x.id||(!Array.isArray(doc?.rebuy?.items)?"legacy-0":undefined))===ref.id&&x.ticker===ref.ticker);
              return matches.length===1?matches[0]:null;
            };
            const dst=dest?.owner??findOwner(planner);
            const localOwner=l.original?.owner??findOwner(local?.planner),remoteOwner=r.original?.owner??findOwner(remote?.planner);
            // 같은 키여도 다른 계획의 손절·재매수 반영을 되살리지 않는다. 선택한 계획에서 빠진 옛 단계도 같이 제외한다.
            if(dst&&localOwner&&remoteOwner&&localOwner.stopEpoch!==remoteOwner.stopEpoch){
              const winner=dst.stopEpoch===localOwner.stopEpoch?l:dst.stopEpoch===remoteOwner.stopEpoch?r:null;
              if(!winner)throw Error("재매수 계획과 계좌 반영의 세대를 함께 확인할 수 없어 동기화를 보류했습니다.");
              if(winner.record&&(!dest||!winner.original||dest.ticker!==winner.original.ticker))throw Error("재매수 계획의 계좌 반영 대상을 찾을 수 없어 동기화를 보류했습니다.");
              choices.set(key,winner.record);continue;
            }
          }
          // 계획을 지우면 체결 원본은 없어지고 이미 반영한 계좌 기록만 남는다(기기 저장의 assertPaired도 허용).
          // 병합 결과에도 그 계획이 없으면 원본 없이 반영 기록을 유지하고, 다른 쪽 수정으로 계획이 남았으면 남긴 쪽의 원본·반영을 함께 쓴다.
          if(selected.record&&!selected.original){
            if(!dest){choices.set(key,selected.record);continue;}
            const kept=[l,r].find(side=>side!==selected&&side.original&&side.original.ticker===dest.ticker);
            if(kept){apply(dest,kept.original);choices.set(key,kept.record);continue;}
          }
          if(selected.record&&(!selected.original||!dest||selected.original.ticker!==dest.ticker))throw Error("체결 원본과 계좌 반영을 함께 선택할 수 없어 동기화를 보류했습니다.");
          apply(dest,selected.original);choices.set(key,selected.record);
        }
        return choices;
      }};
  }
  return {overlap,assertPaired,assertPairedForSync,tradeEditInAssets,groupEditInAssets,splitEditedAmounts,detachedSaleTransition};
})();
