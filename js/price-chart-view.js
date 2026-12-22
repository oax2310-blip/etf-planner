// 분할매수 완료 화면의 캔들 차트. 선택한 단위·범위는 화면 상태다.
const purchaseChartView = (()=>{
  const {periods,averages,positive,movingAverages,averagePrice,fitRange,zoomRange,periodEnd,barTiming}=purchaseChartData;
  const unitLabels={daily:["일","일"],weekly:["주","주"],monthly:["월","개월"]};
  const height=130,top=8,bottom=height-top;
  const won=new Intl.NumberFormat("ko-KR",{maximumFractionDigits:0});
  const wonScientific=new Intl.NumberFormat("ko-KR",{notation:"scientific",maximumFractionDigits:0});
  const dollars=new Intl.NumberFormat("ko-KR",{maximumFractionDigits:2,minimumFractionDigits:2});
  const compact=new Intl.NumberFormat("ko-KR",{notation:"compact",maximumFractionDigits:1});
  const scientific=new Intl.NumberFormat("ko-KR",{notation:"scientific",maximumFractionDigits:2});
  const wonText=value=>value>=1e12?wonScientific.format(value):won.format(value);
  const dollarNumber=value=>value<.01||value>=1e12?scientific.format(value):value>=1e7?compact.format(value):dollars.format(value);

  function markup(history){
    const units=Object.entries(unitLabels).map(([unit,[label]])=>{
      const available=Array.isArray(history[unit]);
      return `<button type="button" data-chart-unit="${unit}" aria-label="${label}봉" aria-pressed="false"${available?"":` disabled title="${history[unit]}"`}>${label}</button>`;
    }).join("");
    return `<section class="card purchase-price-chart" data-purchase-price-chart aria-label="가격 차트">
      <div class="price-chart-header">
        <div class="price-chart-units" role="group" aria-label="봉 단위">${units}</div>
        <div class="price-chart-legend" data-chart-legend></div>
      </div>
      <p class="price-chart-quote-note" data-chart-quote-note hidden></p>
      <div class="price-chart-graph" data-chart-graph role="img"><div class="price-chart-plot" data-chart-plot>
        <svg data-chart-marks aria-hidden="true"></svg>
        <div class="price-chart-average" data-chart-average><span data-chart-average-name></span><i aria-hidden="true"></i></div>
      </div><div class="price-chart-axis" data-chart-axis></div>
      <div class="price-chart-dates" data-chart-dates aria-hidden="true"></div></div>
    </section>`;
  }

  function chartPrice(quote,history,unit){
    if(!positive(quote?.close))return null;
    const refUnit=Array.isArray(history.daily)?"daily":unit,current=quote.close;
    const quoteEnd=periodEnd(quote.asOf,refUnit);
    const previous=quoteEnd?history[refUnit].findLast(([date])=>periodEnd(date,refUnit)<quoteEnd)?.[4]:undefined;
    return {current,tone:current>previous?"up":current<previous?"down":"flat"};
  }

  function pathOf(values,x,y){
    let path="",connected=false;
    values.forEach((value,i)=>{
      if(!positive(value)){connected=false;return;}
      path+=`${connected?"L":"M"}${x(i).toFixed(2)} ${y(value).toFixed(2)}`;
      connected=true;
    });
    return path;
  }

  function ticksOf(low,high,divisions,wholeWon){
    // 원화 눈금은 실제 범위 안의 정수 가격에만 놓는다.
    if(wholeWon){
      low=Math.ceil(low);
      high=Math.floor(high);
      if(low>high)return [];
    }
    if(low===high)return [low];
    const span=high-low,interval=span/divisions;
    // 가격에 비해 간격이 너무 작으면 큰 배수를 세는 대신 양 끝에서 범위를 나눈다.
    if(!wholeWon&&interval<=high*Number.EPSILON)return Array.from({length:divisions+1},(_,i)=>i===0?high:low+span*((divisions-i)/divisions));
    const magnitude=10**Math.floor(Math.log10(interval));
    if(!magnitude)return [high,low];
    const niceStep=magnitude*([1,2,2.5,5,10].find(n=>n>=interval/magnitude)??10);
    const step=wholeWon?Math.ceil(niceStep):niceStep;
    const first=Math.ceil(low/step);
    const ticks=Array.from({length:divisions+1},(_,i)=>(first+i)*step).filter(n=>n>=low&&n<=high);
    return ticks.length>1?ticks.reverse():[high,low];
  }

  function priceAxis({low,high,y},width,markY,priceText,markerPrice,wholeWon,outside){
    const markerText=markerPrice===undefined?null:priceText(markerPrice);
    const candidates=divisions=>ticksOf(low,high,divisions,wholeWon);
    const labelsOf=(ticks,format=priceText)=>{
      // 현재가의 표기 정밀도가 고정된 경우 같은 숫자로 보이는 눈금을 생략한다.
      const shown=new Set(wholeWon||outside?[markerText]:[]);
      let lastY=-Infinity;
      return ticks.flatMap(value=>{
        const pos=y(value),text=format(value);
        // 15px 눈금끼리는 15px, 현재가 박스까지는 여유를 포함해 18px 띄운다.
        if(pos-lastY<15||(markY!==null&&Math.abs(pos-markY)<18)||shown.has(text))return [];
        shown.add(text);
        lastY=pos;
        return [{value,pos,text}];
      });
    };
    let ticks=candidates(4),labels=labelsOf(ticks),axisPrice=priceText;
    if(labels.length<2){
      // 눈금 후보를 늘린 뒤에도 실제 좌표 간격을 확인한다.
      ticks=candidates(8);
      labels=labelsOf(ticks);
    }
    if(!wholeWon&&(labels.length<2||labels.some(({value,text})=>value!==markerPrice&&text===markerText))){
      // 달러는 반올림으로 눈금이 부족하거나 현재가와 다른 값이 같은 글자가 되면 정밀도를 높인다.
      const places=Math.min(17,Math.max(3,Math.ceil(Math.log10(high)-Math.log10((high-low)/8))+1));
      const format=new Intl.NumberFormat("ko-KR",{notation:low<.01||high>=1e7?"scientific":"standard",maximumSignificantDigits:places});
      axisPrice=value=>priceText(value,format);
      labels=labelsOf(ticks,axisPrice);
    }
    const markup=labels.map(({pos,text})=>`<span class="price-chart-tick" style="top:${pos.toFixed(2)}px">${text}</span>`).join("");
    // 범위 안에 표시할 정수 가격이 없을 때도 차트 위아래의 가이드는 남긴다.
    const grid=[...new Set((ticks.length?ticks:[high,low]).map(value=>y(value).toFixed(2)))].map(pos=>`M0 ${pos}H${width}`).join("");
    return {labels:markup,axisPrice,grid};
  }

  function plotOf(bars,mas,range,width,average){
    const end=range.start+range.count,visible=bars.slice(range.start,end);
    const lines=mas.map(values=>values.slice(range.start,end));
    const values=visible.flatMap(bar=>[bar[2],bar[3]]).concat(lines.flat()).filter(positive);
    if(positive(average))values.push(average);
    const min=Math.min(...values),max=Math.max(...values),flat=min===max;
    const rangeLow=flat?Math.max(Number.MIN_VALUE,min*.99):min,rangeHigh=flat?Math.min(Number.MAX_VALUE,max*1.01):max;
    const middle=rangeLow+(rangeHigh-rangeLow)/2;
    // 두 끝 사이에 표현할 수 있는 값이 없을 때만 표시 범위에 여유를 둔다.
    const pad=middle===rangeLow||middle===rangeHigh?2*Math.max(Number.MIN_VALUE,rangeHigh*Number.EPSILON):0;
    const low=Math.max(Number.MIN_VALUE,rangeLow-pad),high=Math.min(Number.MAX_VALUE,rangeHigh+pad),span=high-low;
    const y=value=>span?top+(bottom-top)*((high-Math.max(low,Math.min(high,value)))/span):height/2;
    const step=width/visible.length,x=i=>(i+.5)*step;
    const marks=candleMarks(visible,x,y,step);
    const historyLines=lines.map((line,i)=>`<path class="price-chart-ma ma${averages[i]}" d="${pathOf(line,x,y)}"/>`).join("");
    return {y,low,high,rangeLow,rangeHigh,visible,svg:marks+historyLines};
  }

  function candleMarks(bars,x,y,step){
    const shapes={up:{wick:"",body:""},down:{wick:"",body:""},flat:{wick:"",body:""}};
    const width=Math.max(.55,Math.min(10,step*.66)).toFixed(2);
    bars.forEach(([,open,high,low,close],i)=>{
      const center=x(i),top=Math.min(y(open),y(close)),height=Math.max(1,Math.abs(y(open)-y(close)));
      const shape=shapes[close>open?"up":close<open?"down":"flat"];
      shape.wick+=`M${center.toFixed(2)} ${y(high).toFixed(2)}V${y(low).toFixed(2)}`;
      shape.body+=`M${(center-width/2).toFixed(2)} ${top.toFixed(2)}h${width}v${height.toFixed(2)}h-${width}Z`;
    });
    return Object.entries(shapes).filter(([,shape])=>shape.body).map(([tone,shape])=>
      `<path class="price-chart-candle ${tone} wick" d="${shape.wick}"/><path class="price-chart-candle ${tone} body" d="${shape.body}"/>`).join("");
  }

  function bindPlot(plot,getRange,setRange,startInteraction){
    let gesture=null,finish=null,rejected=false;
    function end(){
      gesture=null;rejected=false;
      const release=finish;finish=null;release?.();
    }
    function allow(){
      if(!finish&&!rejected){finish=startInteraction();rejected=!finish;}
      return !rejected;
    }
    const midpoint=(a,b)=>(a.clientX+b.clientX)/2;
    const distance=(a,b)=>Math.max(1,Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY));
    const points=e=>[...e.targetTouches].slice(0,2);
    function begin([first,second]){
      if(!first){end();return;}
      const {left,width}=plot.getBoundingClientRect();
      gesture={range:getRange(),left,width:Math.max(width,1),x:first.clientX,y:first.clientY,axis:"",
        ...(second?{span:distance(first,second),mid:midpoint(first,second)}:{})};
    }
    function move([first,second],event){
      if(!first||!gesture)return;
      const {range,left,width,x,y,span,mid}=gesture;
      if(second&&span){
        if(event.cancelable)event.preventDefault();
        if(!allow())return;
        setRange(total=>zoomRange(total,range,distance(first,second)/span,(mid-left)/width,(midpoint(first,second)-left)/width));
        return;
      }
      if(span)return;
      const dx=first.clientX-x,dy=first.clientY-y;
      if(!gesture.axis&&Math.max(Math.abs(dx),Math.abs(dy))>=6)gesture.axis=Math.abs(dx)>Math.abs(dy)?"x":"y";
      if(gesture.axis!=="x")return;
      if(event.cancelable)event.preventDefault();
      if(!allow())return;
      setRange(total=>fitRange(total,range.start-dx/width*range.count,range.count));
    }
    plot.addEventListener("touchstart",e=>{
      const touches=points(e);
      if(touches.length===2&&e.cancelable)e.preventDefault();
      begin(touches);
    },{passive:false});
    plot.addEventListener("touchmove",e=>move(points(e),e),{passive:false});
    plot.addEventListener("touchend",e=>begin(points(e)));
    plot.addEventListener("touchcancel",end);
    plot.onpointerdown=e=>{if(e.pointerType==="mouse"&&e.button===0){e.preventDefault();plot.setPointerCapture(e.pointerId);begin([e]);}};
    plot.onpointermove=e=>{
      if(e.pointerType!=="mouse")return;
      if(e.buttons!==0){move([e],e);return;}
      // 다른 탭·창에서 떼면 떼는 신호가 오지 않는다. 버튼 없이 움직이면 끌기를 끝내고, 캡처도 놓아 다음 누르기가 차트로 가지 않게 한다.
      end();if(plot.hasPointerCapture(e.pointerId))plot.releasePointerCapture(e.pointerId);
    };
    plot.onlostpointercapture=e=>{if(e.pointerType==="mouse")end();};
    return end;
  }

  function mount(card,{history,quote,quoteSeparate,currency,sum,mixed,fx,state},bind,startInteraction){
    const find=name=>card.querySelector(`[data-chart-${name}]`);
    const plot=find("plot"),svg=find("marks"),axis=find("axis"),graph=find("graph"),dates=find("dates");
    const avg=find("average"),avgName=find("average-name"),legend=find("legend"),quoteNote=find("quote-note");
    const unitButtons=card.querySelectorAll("[data-chart-unit]");
    const wholeWon=currency!=="USD";
    const priceText=wholeWon?wonText:(value,format)=>`$${format?format.format(value):dollarNumber(value)}`;
    let bars,mas,average,marker,range;
    const cancelGesture=bindPlot(plot,()=>range,compute=>{
      const next=compute(bars.length);
      if(next.start===range.start&&next.count===range.count)return;
      state.ranges[state.unit]=range={...next,total:bars.length};
      draw();
    },startInteraction);
    function draw(){
      const width=plot.clientWidth;
      if(!(width>0))return;
      const drawing=plotOf(bars,mas,range,width,average);
      svg.setAttribute("viewBox",`0 0 ${width} ${height}`);
      const outside=marker?marker.current>drawing.rangeHigh?"above":marker.current<drawing.rangeLow?"below":"":"";
      const markY=marker?outside==="above"?top:outside==="below"?bottom:drawing.y(marker.current):null;
      const {labels,grid,axisPrice}=priceAxis(drawing,width,markY,priceText,marker?.current,wholeWon,outside);
      svg.innerHTML=`<path class="price-chart-grid" d="${grid}"/>${drawing.svg}`;
      const markerText=marker?(outside?priceText:axisPrice)(marker.current):"",side=outside==="above"?"범위 위":outside==="below"?"범위 아래":"";
      axis.innerHTML=labels+(marker?`<b class="price-chart-current ${marker.tone}${outside?` ${outside}`:""}" style="top:${markY.toFixed(2)}px" aria-label="현재가 ${markerText}${side?` · ${side}`:""}"><span class="price-chart-current-value">${markerText}</span>${outside?`<span class="price-chart-current-arrow" aria-hidden="true">${outside==="above"?"↑":"↓"}</span>`:""}</b>`:"");
      const currentName=marker?`현재가 ${markerText}${side?` · ${side}`:""}`:"현재가 정보없음";
      graph.setAttribute("aria-label",`${unitLabels[state.unit][0]}봉 캔들 차트 · ${currentName} · ${avgName.textContent}`);
      avg.classList.toggle("unavailable",average===null);
      avg.style.top=average===null?"":`${drawing.y(average).toFixed(2)}px`;
      const dateLabel=([date])=>state.unit==="monthly"?date.slice(2,7).replace("-","."):date.slice(5).replace("-",".");
      const shownDates=[drawing.visible[0],...(drawing.visible.length>3?[drawing.visible[Math.floor(drawing.visible.length/2)]]:[]),drawing.visible.at(-1)];
      dates.innerHTML=shownDates.map(bar=>`<span>${dateLabel(bar)}</span>`).join("");
    }
    function setUnit(unit){
      state.unit=unit;
      bars=history[unit];
      mas=movingAverages(bars);
      marker=chartPrice(quote,history,unit);
      const avgPrice=averagePrice(marker?.current,sum),avgWon=avgPrice*(currency==="USD"?fx:1);
      average=positive(avgWon)?avgPrice:null;
      avgName.textContent=average===null?"평단 정보없음":`${mixed?"":"계좌 "}평단 ${wonText(avgWon)}원`;
      const saved=state.ranges[unit];
      // 범위의 오른쪽이 최신 봉이면 시세가 추가되어도 최신 봉을 계속 보인다.
      const count=saved?.count??periods[unit],start=!saved||saved.start+saved.count===saved.total?bars.length-count:saved.start;
      const next=fitRange(bars.length,start,count);
      state.ranges[unit]=range={...next,total:bars.length};
      const {date:barDate,end}=barTiming(history,unit),quoteDate=quote?.asOf;
      const oldBar=priceOld({asOf:barDate??end});
      const lastBarDate=bars.at(-1)[0],barLabel=(barDate??lastBarDate).slice(5).replace("-",".");
      const warning=oldBar?`지난 봉 · ${barLabel} ${barDate?"기준":`${unitLabels[unit][0]}봉`}`:"";
      const reason=marker?(quote.stale===true?"조회 실패":priceOld(quote)?"지난 시세":""):"";
      const separate=marker&&(quoteSeparate||(barDate?quoteDate!==barDate:quoteDate<lastBarDate||quoteDate>end));
      const note=!marker?"현재가 정보없음":(reason||separate)?`현재가 ${quoteDate} 기준`:"";
      quoteNote.textContent=[warning,note,reason,separate&&"봉과 갱신 시점 다름"].filter(Boolean).join(" · ");
      quoteNote.classList.toggle("old",oldBar||!!reason);
      quoteNote.hidden=!quoteNote.textContent;
      legend.innerHTML=averages.map(n=>`<span class="ma${n}" title="${n}${unitLabels[unit][1]} 종가 단순이동평균">MA${n}</span>`).join("");
      for(const button of unitButtons)button.setAttribute("aria-pressed",String(button.dataset.chartUnit===unit));
      cancelGesture();
      draw();
    }
    // 체결가 입력을 마치며 카드가 다시 그려졌으면 새 카드의 같은 단추로 동작을 이어 간다.
    for(const button of unitButtons){
      const unit=button.dataset.chartUnit;
      bind(button,()=>{
        if(card.isConnected)setUnit(unit);
        else{
          const live=card.ownerDocument.querySelector(`[data-purchase-price-chart] [data-chart-unit="${unit}"]`);
          live?.focus({preventScroll:true});live?.click();
        }
      });
    }
    setUnit(state.unit);
    const observer=new ResizeObserver(draw);
    observer.observe(plot);
    return ()=>observer.disconnect();
  }

  return {markup,mount};
})();
