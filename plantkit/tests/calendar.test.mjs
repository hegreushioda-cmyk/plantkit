import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../calendar.js';

const C=globalThis.PlantCalendar;
const time=Date.parse;
const deadline={id:'cal:deadline',kind:'deadline',precision:'day',start:'2027-01-08',zone:'America/Denver',
  type:'会议摘要投稿截止',title:'Plant Biology 摘要',url:'https://plantbiology.aspb.org/submit-a-proposal-or-abstract/'};
const lecture={id:'cal:lecture',kind:'event',precision:'instant',start:'2027-01-20T15:30:00-05:00',end:'2027-01-20T16:30:00-05:00',
  zone:'America/Indiana/Indianapolis',title:'研究讲座',url:'https://ag.purdue.edu/department/btny/seminars.html'};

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

test('all seven opportunity types have dated public source records',()=>{
  const events=JSON.parse(readFileSync(new URL('../data/news-snapshot.json',import.meta.url),'utf8')).events;
  assert.deepEqual(new Set(events.map(event=>event.type)),new Set(C.types));
  for(const event of events){
    assert.equal(new URL(event.url).protocol,'https:');
    assert.doesNotThrow(()=>new Intl.DateTimeFormat('en',{timeZone:event.zone}));
    assert.match(C.displayDay(event),/^\d{4}-\d{2}-\d{2}$/);
    if(event.precision==='instant')assert.match(event.start,/(?:Z|[+-]\d\d:\d\d)$/);
  }
});
