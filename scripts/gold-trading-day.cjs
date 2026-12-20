// GLDM(NYSE Arca) 정규장 기준 최근 마감 거래일. 오후 요청 생략과 지연 진단에 사용한다.
// NYSE Group 현물 정규장 공식 일정(2026-12-20 확인, 2025~2028년):
// https://www.nyse.com/trade/hours-calendars
// https://ir.theice.com/press/news-details/2024/NYSE-Group-Announces-2025-2026-and-2027-Holiday-and-Early-Closings-Calendar/default.aspx
// https://ir.theice.com/press/news-details/2025/NYSE-Group-Announces-2026-2027-and-2028-Holiday-and-Early-Closings-Calendar/
// https://ir.theice.com/press/news-details/2024/The-New-York-Stock-Exchange-Will-Close-Markets-on-January-9-to-Honor-the-Passing-of-Former-President-Jimmy-Carter-on-National-Day-of-Mourning/default.aspx
// 새 연도 공표 또는 임시휴장 때 공식 NYSE 일정과 월말 재사용 범위를 대조해 아래 두 목록과 경계 테스트를 갱신한다.
const {zoned}=require('./month-close.cjs');
const {nasdaqMonthEnd}=require('./nasdaq-month-end.cjs');

// 미국 현물시장 공통 월말 휴장(2027년 5월)은 nasdaqMonthEnd에 있으므로 중복 표기하지 않는다.
const CLOSED={
  2025:new Set(['01-01','01-09','01-20','02-17','04-18','05-26','06-19','07-04','09-01','11-27','12-25']),
  2026:new Set(['01-01','01-19','02-16','04-03','05-25','06-19','07-03','09-07','11-26','12-25']),
  2027:new Set(['01-01','01-18','02-15','03-26','06-18','07-05','09-06','11-25','12-24']),
  // 1월 1일이 토요일이라 2027년 12월 31일은 대체휴장이 아니다.
  2028:new Set(['01-17','02-21','04-14','05-29','06-19','07-04','09-04','11-23','12-25'])
};
const EARLY={
  2025:new Set(['07-03','11-28','12-24']),
  2026:new Set(['11-27','12-24']),
  2027:new Set(['11-26']),
  2028:new Set(['07-03','11-24'])
};
// 기본은 실제 마감. 당일 종가 채택 시각을 지정하면 그보다 이른 당일은 제외한다.
function expectedCloseDate(now, minimumHour=0){
  const {date,hour}=zoned(now,'America/New_York');
  for(let day=new Date(`${date}T00:00:00Z`);;day.setUTCDate(day.getUTCDate()-1)){
    const y=day.getUTCFullYear(), m=day.getUTCMonth()+1, weekday=day.getUTCDay();
    if(!Object.hasOwn(CLOSED,y))return null;
    if(weekday===0||weekday===6)continue;
    const d=day.toISOString().slice(0,10), md=d.slice(5);
    if(CLOSED[y].has(md)||(y<=2027&&d>nasdaqMonthEnd(y,m)))continue;
    if(d<date||hour>=Math.max(minimumHour,EARLY[y].has(md)?13:16))return d;
  }
}
module.exports={expectedCloseDate};
