// 분할매수 완료 화면의 가격 차트. 선택한 단위·형식·범위는 화면 상태다.
const purchaseChartView = (()=>{
  const {periods,averages,positive,movingAverages,averagePrice,fitRange,zoomRange,basisDate}=purchaseChartData;
  const unitLabels={daily:["일","일"],weekly:["주","주"],monthly:["월","개월"]};
  const modes={candle:"캔들",line:"라인"};
  const height=168,top=20,bottom=height-20;
  const won=new Intl.NumberFormat("ko-KR",{maximumFractionDigits:2});
  const dollars=new Intl.NumberFormat("ko-KR",{maximumFractionDigits:2,minimumFractionDigits:2});
  const compact=new Intl.NumberFormat("ko-KR",{notation:"compact",maximumFractionDigits:1});
  const scientific=new Intl.NumberFormat("ko-KR",{notation:"scientific",maximumFractionDigits:2});
  const labelNumber=(value,format,limit)=>value<.01||value>=1e12?scientific.format(value):value>=limit?compact.format(value):format.format(value);

  function markup(history){
    const units=Object.entries(unitLabels).map(([unit,[label]])=>{
      const available=Array.isArray(history[unit]);
      return `<button type="button" data-chart-unit="${unit}" aria-label="${label}봉" aria-pressed="false"${available?"":` disabled title="${history[unit]}"`}>${label}</button>`;
    }).join("");
    const choices=Object.entries(modes).map(([mode,label])=>`<button type="button" data-chart-mode="${mode}" aria-pressed="false">${label}</button>`).join("");
    return `<section class="card purchase-price-chart" data-purchase-price-chart aria-label="가격 차트">
      <div class="price-chart-controls"><div class="price-chart-units" role="group" aria-label="봉 단위">${units}</div>
        <div class="price-chart-menu" data-chart-menu-wrap><button type="button" data-chart-menu aria-expanded="false" aria-controls="purchaseChartModes"><span data-chart-mode-name></span> <span aria-hidden="true">▾</span></button>
          <div class="price-chart-options" id="purchaseChartModes" data-chart-options hidden>${choices}</div></div></div>
      <div class="price-chart-meta"><div class="price-chart-legend" data-chart-legend></div><time class="price-chart-basis" data-chart-basis></time></div>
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
    const ref=Array.isArray(history.daily)?history.daily:history[unit];
    const last=ref.at(-1),current=quote.close;
    const nextDay=ref===history.daily&&quote.asOf>last[0];
    const previous=(nextDay?last:ref.at(-2))[4];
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

  function ticksOf(low,high,divisions){
    if(low===high)return [low];
    const span=high-low,interval=span/divisions;
    // 가격에 비해 간격이 너무 작으면 큰 배수를 세는 대신 양 끝에서 범위를 나눈다.
    if(interval<=high*Number.EPSILON)return Array.from({length:divisions+1},(_,i)=>i===0?high:low+span*((divisions-i)/divisions));
    const magnitude=10**Math.floor(Math.log10(interval));
    if(!magnitude)return [high,low];
    const step=magnitude*([1,2,2.5,5,10].find(n=>n>=interval/magnitude)??10);
    const first=Math.ceil(low/step);
    const ticks=Array.from({length:divisions+1},(_,i)=>(first+i)*step).filter(n=>n>=low&&n<=high);
    return ticks.length>1?ticks.reverse():[high,low];
  }

  function priceAxis({low,high,y},width,markY,priceText,markerPrice){
    const labelsOf=(ticks,format=priceText)=>{
      const shown=new Set();
      let lastY=-Infinity;
      return ticks.flatMap(value=>{
        const pos=y(value),text=format(value);
        // 15px 눈금끼리의 거리와 21px 현재가까지의 거리를 각각 확보한다.
        if(pos-lastY<15||(markY!==null&&Math.abs(pos-markY)<18)||shown.has(text))return [];
        shown.add(text);
        lastY=pos;
        return [{value,pos,text}];
      });
    };
    let ticks=ticksOf(low,high,4),labels=labelsOf(ticks),axisPrice=priceText;
    if(labels.length<2){
      // 눈금 후보를 늘린 뒤에도 실제 좌표 간격을 확인한다.
      ticks=ticksOf(low,high,8);
      labels=labelsOf(ticks);
    }
    const markerText=markerPrice===undefined?null:priceText(markerPrice);
    const ambiguous=labels.some(({value,text})=>value!==markerPrice&&text===markerText);
    if(labels.length<2||ambiguous){
      // 반올림으로 눈금이 부족하거나 현재가와 다른 값이 같은 글자가 되면 정밀도를 높인다.
      const places=Math.min(17,Math.max(3,Math.ceil(Math.log10(high)-Math.log10((high-low)/8))+1));
      const format=new Intl.NumberFormat("ko-KR",{notation:low<.01||high>=1e7?"scientific":"standard",maximumSignificantDigits:places});
      axisPrice=value=>priceText(value,format);
      labels=labelsOf(ticks,axisPrice);
    }
    const markup=labels.map(({pos,text})=>`<span class="price-chart-tick" style="top:${pos.toFixed(2)}px">${text}</span>`).join("");
    const grid=[...new Set(ticks.map(value=>y(value).toFixed(2)))].map(pos=>`M0 ${pos}H${width}`).join("");
    return {labels:markup,axisPrice,grid};
  }

  function plotOf(bars,mas,range,mode,width,average){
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
    const marks=mode==="candle"?candleMarks(visible,x,y,step):(()=>{
      const line=pathOf(visible.map(bar=>bar[4]),x,y);
      return `<defs><linearGradient id="purchasePriceFill" x1="0" x2="0" y1="0" y2="1" gradientUnits="objectBoundingBox"><stop offset="0"/><stop offset="1" stop-opacity="0"/></linearGradient></defs><path class="price-chart-fill" d="${line}V${bottom}H${x(0).toFixed(2)}Z"/><path class="price-chart-close" d="${line}"/>`;
    })();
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
    plot.onpointermove=e=>{if(e.pointerType==="mouse")move([e],e);};
    plot.onlostpointercapture=e=>{if(e.pointerType==="mouse")end();};
    return end;
  }

  function mount(card,{history,quote,quoteSeparate,currency,sum,mixed,fx,state},bind,startInteraction){
    const find=name=>card.querySelector(`[data-chart-${name}]`);
    const plot=find("plot"),svg=find("marks"),axis=find("axis"),graph=find("graph"),dates=find("dates");
    const avg=find("average"),avgName=find("average-name"),stamp=find("basis"),legend=find("legend"),quoteNote=find("quote-note");
    const menuButton=find("menu"),menu=find("menu-wrap"),options=find("options"),modeName=find("mode-name");
    const unitButtons=[...card.querySelectorAll("[data-chart-unit]")],modeButtons=[...card.querySelectorAll("[data-chart-mode]")];
    const money=currency==="USD"?dollars:won;
    const priceText=(value,format)=>`${currency==="USD"?"$":""}${format?format.format(value):labelNumber(value,money,1e7)}`;
    let bars,mas,average,marker,range;
    const openMenu=open=>{state.menuOpen=open;options.hidden=!open;menuButton.setAttribute("aria-expanded",String(open));};
    const dismiss=()=>openMenu(false);
    const cancelGesture=bindPlot(plot,()=>range,compute=>{
      const next=compute(bars.length);
      if(next.start===range.start&&next.count===range.count)return;
      state.ranges[state.unit]=range={...next,total:bars.length};
      draw();
    },startInteraction);
    function draw(){
      const width=plot.clientWidth;
      if(!(width>0))return;
      const drawing=plotOf(bars,mas,range,state.mode,width,average);
      svg.setAttribute("viewBox",`0 0 ${width} ${height}`);
      const outside=marker?marker.current>drawing.rangeHigh?"above":marker.current<drawing.rangeLow?"below":"":"";
      const markY=marker?outside==="above"?0:outside==="below"?height:drawing.y(marker.current):null;
      const {labels,grid,axisPrice}=priceAxis(drawing,width,markY,priceText,outside?undefined:marker?.current);
      svg.innerHTML=`<path class="price-chart-grid" d="${grid}"/>${drawing.svg}`;
      const markerText=marker?(outside?priceText:axisPrice)(marker.current):"",side=outside==="above"?"범위 위":outside==="below"?"범위 아래":"";
      axis.innerHTML=labels+(marker?`<b class="price-chart-current ${marker.tone}${outside?` ${outside}`:""}" style="top:${markY.toFixed(2)}px" aria-label="현재가 ${markerText}${side?` · ${side}`:""}">${outside?`<span aria-hidden="true">${outside==="above"?"↑":"↓"}</span>`:""}${markerText}</b>`:"");
      const quoteDate=quote?.asOf, separate=quoteSeparate||quoteDate!==stamp.dateTime;
      quoteNote.textContent=!marker?"현재가 정보없음":separate?`현재가 ${quoteDate} 기준 · 봉과 갱신 시점 다름`:"";
      quoteNote.hidden=!quoteNote.textContent;
      const currentName=marker?`현재가 ${markerText}${side?` · ${side}`:""}`:"현재가 정보없음";
      graph.setAttribute("aria-label",`${unitLabels[state.unit][0]}봉 ${modes[state.mode]} 차트 · ${currentName} · ${avgName.textContent}`);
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
      avgName.textContent=average===null?"평단 정보없음":`${mixed?"환산":"계좌"} 평단 ${labelNumber(avgWon,won,1e10)}원`;
      const saved=state.ranges[unit];
      // 범위의 오른쪽이 최신 봉이면 시세가 추가되어도 최신 봉을 계속 보인다.
      const count=saved?.count??periods[unit],start=!saved||saved.start+saved.count===saved.total?bars.length-count:saved.start;
      const next=fitRange(bars.length,start,count);
      state.ranges[unit]=range={...next,total:bars.length};
      const date=basisDate(history,unit),old=priceOld({asOf:date})||(!quoteSeparate&&quote?.asOf===date&&quote.stale===true);
      stamp.dateTime=date;
      stamp.textContent=`${date} 기준`;
      stamp.classList.toggle("old",old);
      legend.innerHTML=averages.map(n=>`<span class="ma${n}" title="${n}${unitLabels[unit][1]} 종가 단순이동평균">MA${n}</span>`).join("");
      for(const button of unitButtons)button.setAttribute("aria-pressed",String(button.dataset.chartUnit===unit));
      cancelGesture();
      setMode(state.mode);
    }
    function setMode(mode){
      state.mode=mode;
      modeName.textContent=modes[mode];
      menuButton.setAttribute("aria-label",`차트 형식 · ${modes[mode]}`);
      for(const button of modeButtons)button.setAttribute("aria-pressed",String(button.dataset.chartMode===mode));
      draw();
    }
    // 체결가 입력을 마치며 카드가 다시 그려졌으면 새 카드의 같은 단추로 동작을 이어 간다.
    const bindControl=(button,selector,action)=>bind(button,()=>{
      if(card.isConnected)action();
      else{
        const live=card.ownerDocument.querySelector(`[data-purchase-price-chart] ${selector}`);
        live?.focus({preventScroll:true});live?.click();
      }
    });
    bindControl(menuButton,"[data-chart-menu]",()=>openMenu(options.hidden));
    for(const button of unitButtons){const unit=button.dataset.chartUnit;
      bindControl(button,`[data-chart-unit="${unit}"]`,()=>{dismiss();setUnit(unit);});}
    for(const button of modeButtons){const mode=button.dataset.chartMode;
      bindControl(button,`[data-chart-mode="${mode}"]`,()=>{setMode(mode);dismiss();menuButton.focus({preventScroll:true});});}
    menu.onfocusout=e=>{if(e.relatedTarget&&!menu.contains(e.relatedTarget))dismiss();};
    menu.onkeydown=e=>{if(e.key==="Escape"&&!options.hidden){dismiss();menuButton.focus({preventScroll:true});}};
    const dismissOutside=e=>{if(!menu.contains(e.target))dismiss();};
    card.ownerDocument.addEventListener("pointerdown",dismissOutside);
    setUnit(state.unit);
    openMenu(state.menuOpen===true);
    const observer=new ResizeObserver(draw);
    observer.observe(plot);
    return ()=>{observer.disconnect();card.ownerDocument.removeEventListener("pointerdown",dismissOutside);};
  }

  return {markup,mount};
})();
