(() => {
  const beijing='Asia/Shanghai', dayMs=86400000;
  const types=['校内学术讲座','国内外学术会议','会议摘要投稿截止','博士生专项资助','奖学金申请','海外交流机会','科研岗位招聘'];
  const filters=[['all','全部'],['week','本周'],['month','本月'],['saved','已收藏']];
  const formatters=new Map();
  function dayAt(time,zone=beijing){
    if(!formatters.has(zone))formatters.set(zone,new Intl.DateTimeFormat('en-CA',{
      timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'
    }));
    const {year,month,day}=Object.fromEntries(formatters.get(zone).formatToParts(time).map(p=>[p.type,p.value]));
    return year+'-'+month+'-'+day;
  }
  const ordinal=date=>Date.parse(date+'T00:00:00Z')/dayMs;
  const shiftDay=(date,days)=>new Date((ordinal(date)+days)*dayMs).toISOString().slice(0,10);
  const isDeadline=event=>event.kind==='deadline';
  const endOf=event=>event.end||event.start;
  const displayDay=(event,value=event.start)=>event.precision==='day'?value:dayAt(Date.parse(value));
  function expired(event,now=Date.now()){
    return event.precision==='instant'?now>=Date.parse(endOf(event)):
      dayAt(now,event.zone)>endOf(event);
  }
  function countdown(event,now=Date.now()){
    const deadline=isDeadline(event);
    if(expired(event,now))return deadline?'已截止':'已结束';
    const today=dayAt(now,event.precision==='day'?event.zone:beijing);
    const days=ordinal(displayDay(event,deadline?endOf(event):event.start))-ordinal(today);
    if(days<0||days===0&&!deadline&&event.precision==='instant'&&now>=Date.parse(event.start))return '进行中';
    if(days===0)return deadline?'今日截止':'今日开始';
    return '剩 '+days+' 天';
  }
  function upcoming(events,filter='all',saved=()=>false,now=Date.now()){
    const today=dayAt(now);
    const monday=shiftDay(today,-((new Date(ordinal(today)*dayMs).getUTCDay()+6)%7));
    const sunday=shiftDay(monday,6);
    const monthStart=today.slice(0,7)+'-01';
    const monthEnd=new Date((ordinal(monthStart)+32)*dayMs).toISOString().slice(0,7)+'-01';
    return events.filter(event=>{
      if(expired(event,now))return false;
      if(filter==='saved')return saved(event.id);
      const start=displayDay(event),end=displayDay(event,endOf(event));
      if(filter==='week')return start<=sunday&&end>=monday;
      if(filter==='month')return start<monthEnd&&end>=monthStart;
      return true;
    }).sort((a,b)=>displayDay(a).localeCompare(displayDay(b))||
      a.start.localeCompare(b.start)||a.id.localeCompare(b.id));
  }
  const text=value=>String(value??'').replaceAll('\\','\\\\').replace(/\r\n?|\n/g,'\\n').replace(/([,;])/g,'\\$1');
  const encoder=new TextEncoder();
  function fold(line){
    let result='',bytes=0;
    for(const char of line){
      const length=encoder.encode(char).length;
      if(bytes+length>75){result+='\r\n ';bytes=1;}
      result+=char;bytes+=length;
    }
    return result;
  }
  const utc=value=>new Date(value).toISOString().replace(/[-:]|\.\d{3}/g,'');
  const date=value=>value.replaceAll('-','');
  function ics(event,now=Date.now()){
    const day=event.precision==='day';
    const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//PlantKit//Academic Calendar//ZH','CALSCALE:GREGORIAN',
      'BEGIN:VEVENT','UID:'+encodeURIComponent(event.id)+'@plantkit',
      'DTSTAMP:'+utc(now),
      day?'DTSTART;VALUE=DATE:'+date(event.start):'DTSTART:'+utc(event.start)];
    if(day)lines.push('DTEND;VALUE=DATE:'+date(shiftDay(endOf(event),1)));
    else if(event.end)lines.push('DTEND:'+utc(event.end));
    lines.push('SUMMARY:'+text(event.title),'DESCRIPTION:'+text([event.type,event.source,event.zone,event.summary].filter(Boolean).join('\n')),
      'URL:'+event.url,'END:VEVENT','END:VCALENDAR');
    return lines.map(fold).join('\r\n')+'\r\n';
  }
  function timeLabel(event,value){
    if(event.precision==='day')return value;
    const format=zone=>new Intl.DateTimeFormat('zh-CN',{
      timeZone:zone,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
    }).format(Date.parse(value));
    const local=format(event.zone);
    return event.zone===beijing?local:local+'（北京时间 '+format(beijing)+'）';
  }
  function period(event){
    return timeLabel(event,event.start)+(event.end&&event.end!==event.start?' 至 '+timeLabel(event,event.end):'');
  }
  globalThis.PlantCalendar={types,filters,dayAt,displayDay,expired,countdown,upcoming,fold,ics,period};
})();
