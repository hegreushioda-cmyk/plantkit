import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../calendar.js';
import {publicUrl, validDate} from '../pipeline/news/validate.mjs';

const C=globalThis.PlantCalendar;
const time=Date.parse;
const deadline={id:'cal:deadline',kind:'deadline',precision:'day',start:'2027-01-08',zone:'America/Denver',
  type:'会议摘要投稿截止',title:'Plant Biology 摘要',url:'https://plantbiology.aspb.org/submit-a-proposal-or-abstract/'};
const lecture={id:'cal:lecture',kind:'event',precision:'instant',start:'2027-01-20T15:30:00-05:00',end:'2027-01-20T16:30:00-05:00',
  zone:'America/Indiana/Indianapolis',type:'校内学术讲座',title:'研究讲座',url:'https://ag.purdue.edu/department/btny/seminars.html'};
const oxford={id:'cal:oxford-funding',kind:'deadline',precision:'instant',start:'2027-01-06T12:00:00Z',
  zone:'Europe/London',type:'奖学金申请',title:'牛津生物学 DPhil 奖学金',url:'https://www.ox.ac.uk/admissions/graduate/courses/dphil-biology'};

test('date-only deadlines remain valid through their host-local calendar day',()=>{
  assert.equal(C.dayAt(time('2027-01-08T16:00:00Z')),'2027-01-09');
  assert.equal(C.countdown(deadline,time('2027-01-08T16:00:00Z')),'今日截止');
  assert.equal(C.countdown(deadline,time('2027-01-07T15:00:00Z')),'剩 1 天');
  assert.equal(C.countdown(deadline,time('2027-01-09T07:00:00Z')),'已截止');
  assert.equal(C.displayDay(deadline),'2027-01-08');
});

test('overnight time zone conversion and distinct event end',()=>{
  assert.equal(C.displayDay(lecture),'2027-01-21');
  assert.match(C.period(lecture),/15:30.*北京时间.*04:30/);
  assert.equal(C.countdown(lecture,time('2027-01-20T20:45:00Z')),'进行中');
  assert.equal(C.countdown(lecture,time('2027-01-20T21:30:00Z')),'已结束');
  const event={...deadline,kind:'event',start:'2027-01-08',end:'2027-01-10'};
  assert(!C.expired(event,time('2027-01-09T07:00:00Z')));
  assert(C.expired(event,time('2027-01-11T07:00:00Z')));
});

test('Oxford scholarship expires at midday in the UK and exports the exact UTC instant',()=>{
  const before=time('2027-01-06T11:59:00Z'), after=time('2027-01-06T12:01:00Z');
  assert.equal(C.expired(oxford,before),false);
  assert.equal(C.countdown(oxford,before),'今日截止');
  assert.equal(C.expired(oxford,time(oxford.start)),true);
  assert.equal(C.expired(oxford,after),true);
  assert.equal(C.countdown(oxford,after),'已截止');
  assert.deepEqual(C.upcoming([oxford],'saved',()=>true,after),[]);
  assert.match(C.period(oxford),/12:00.*北京时间.*20:00/);
  assert.match(C.ics(oxford,before),/\r\nDTSTART:20270106T120000Z\r\n/);
  assert.equal(C.countdown({...oxford,start:'2027-01-05T12:00:00Z',end:oxford.start},before),'今日截止');
});

test('week, month and bookmarked views omit expired events',()=>{
  const now=time('2027-01-04T03:30:00Z');
  const past={...deadline,id:'past',start:'2026-12-31'},future={...deadline,id:'next',start:'2027-02-01'};
  const events=[lecture,past,future,deadline];
  assert.deepEqual(C.upcoming(events,'all',()=>true,now).map(event=>event.id),['cal:deadline','cal:lecture','next']);
  assert.deepEqual(C.upcoming(events,'week',()=>true,now).map(event=>event.id),['cal:deadline']);
  assert.deepEqual(C.upcoming(events,'month',()=>true,now).map(event=>event.id),['cal:deadline','cal:lecture']);
  assert.deepEqual(C.upcoming(events,'saved',id=>id==='cal:lecture'||id==='past',now).map(event=>event.id),['cal:lecture']);
});

test('RFC 5545 calendar exports escape punctuation and fold UTF-8 at 75 octets',()=>{
  const event={...deadline,end:'2027-01-09',title:'植物🔬科研'.repeat(19)+', 世界;研究\\路径\r\n下一行'};
  const ics=C.ics(event,time('2027-01-01T00:00:01Z'));
  const lines=ics.split('\r\n');
  assert.equal(lines.at(-1),'');
  assert(lines.every(line=>Buffer.byteLength(line,'utf8')<=75));
  assert(lines.some(line=>line.startsWith(' ')));
  const unfolded=ics.replaceAll('\r\n ','');
  assert(unfolded.includes('UID:cal%3Adeadline@plantkit\r\n'));
  assert(unfolded.includes('DTSTAMP:20270101T000001Z\r\n'));
  assert(unfolded.includes('DTSTART;VALUE=DATE:20270108\r\nDTEND;VALUE=DATE:20270110\r\n'));
  assert(unfolded.includes('\\, 世界\\;研究\\\\路径\\n下一行'));
  const timed=C.ics(lecture,time('2027-01-01T00:00:00Z'));
  assert(timed.includes('DTSTART:20270120T203000Z\r\nDTEND:20270120T213000Z\r\n'));
});

test('fixed fixtures cover the seven opportunity types and their calendar lifecycle',()=>{
  const now=time('2027-01-04T00:00:00Z');
  const event={...deadline,kind:'event',id:'cal:conference',type:'国内外学术会议',title:'植物学会议',start:'2027-01-07',end:'2027-01-09'};
  const events=[lecture,event,deadline,oxford,
    {...deadline,id:'cal:phd',type:'博士生专项资助',title:'博士生资助',start:'2027-02-08'},
    {...deadline,id:'cal:exchange',type:'海外交流机会',title:'交流申请',start:'2027-03-08'},
    {...deadline,id:'cal:job',type:'科研岗位招聘',title:'招聘申请',start:'2027-01-09'}];
  assert.equal(C.types.length,7);
  assert.deepEqual(new Set(events.map(item=>item.type)),new Set(C.types));
  assert.equal(C.upcoming(events,'all',undefined,now).length,7);
  assert.deepEqual(C.upcoming(events,'week',undefined,now).map(item=>item.id),[oxford.id,event.id,deadline.id,'cal:job']);
  assert.equal(C.upcoming(events,'month',undefined,now).length,5);
  assert.deepEqual(C.upcoming(events,'saved',id=>id===lecture.id,now),[lecture]);
  for(const item of events){
    assert.match(C.countdown(item,now),/^剩 \d+ 天$/);
    assert.match(C.ics(item,now),new RegExp('DESCRIPTION:'+item.type));
  }
  assert.deepEqual(C.upcoming(events,'all',undefined,time('2027-04-01T00:00:00Z')),[]);
});

test('the production snapshot contains only valid opportunities as of collection',()=>{
  const snapshot=JSON.parse(readFileSync(new URL('../data/news-snapshot.json',import.meta.url),'utf8'));
  const {events}=snapshot;
  const checkedAt=(snapshot.sources||[]).map(source=>source.checkedAt).filter(validDate).sort().at(-1);
  const now=checkedAt?time(checkedAt):time(snapshot.checked+'T00:00:00+08:00');
  assert(Array.isArray(events));
  assert(Number.isFinite(now));
  const seen=new Set();
  for(const event of events){
    assert(event.id?.trim()&&!seen.has(event.id));
    seen.add(event.id);
    assert(event.title?.trim());
    assert(event.source?.trim());
    assert(C.types.includes(event.type));
    assert(['deadline','event'].includes(event.kind));
    assert(['day','instant'].includes(event.precision));
    assert.equal(publicUrl(event.url)?.protocol,'https:');
    assert.doesNotThrow(()=>new Intl.DateTimeFormat('en',{timeZone:event.zone}));
    assert(event.zone);
    for(const date of [event.start,event.end??event.start]){
      assert(validDate(date));
      assert.equal(date.length===10,event.precision==='day');
    }
    assert(time(event.end??event.start)>=time(event.start));
    assert.equal(C.expired(event,now),false,event.id);
  }
});
