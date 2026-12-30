import {parseAnnouncements} from '../parse.mjs';
import {reportedDay} from '../normalize.mjs';

const vsb = /^\/info\/\d+\/\d+\.htm$/;
const cas = /\/\d{6}\/t\d{8}_\d+\.s?html$/;
const cspb = /^\/news\/\d+\.html$/;
const plant = /植物|育种|作物|水稻|小麦|玉米|大豆|根瘤|共生|固氮|种质|花粉|果蔬|园艺|种子|叶绿体|光合|农业微生物|拟南芥/;

function listing(url, path, {status = '机构新闻', category = '同行动态', filter = () => true,
  base, dateBefore, dateFromPath} = {}) {
  return {url, parse(response) {
    const result = parseAnnouncements(response.text, base || response.url, {path, dateBefore, dateFromPath});
    const items = result.items.filter(row => filter(row.title)).map(row => ({...row, status, category}));
    return {...result, items};
  }};
}

function domestic(id, name, url, endpoints, institution = name) {
  return {id, name, url, group: 'domestic', priority: 4, institution, endpoints};
}

const notices = {status: '科研通知', category: '学术机会'};
const cspbNews = 'https://www.cspb.org.cn/newsmore/10.html';
const cspbNotices = 'https://www.cspb.org.cn/newsmore/11.html';
const cspbBase = 'https://www.cspb.org.cn/';
const cemps = ({today}) => 'https://cemps.cas.cn/kyjz/kyjz' + today.slice(0, 4) + '/';
const cempsDate = path => {
  const match = path.match(/\/t(\d{4})(\d{2})(\d{2})_/);
  return match ? reportedDay(match.slice(1).join('-')) : '';
};
const nsfc = 'https://www.nsfc.gov.cn/p1/3381/2822/tzsm1.html';
const nsfcGuides = 'https://www.nsfc.gov.cn/p1/3381/2824/zntg.html';

export const domesticSources = [
  domestic('hzau', '华中农业大学', 'https://news.hzau.edu.cn/kxyj.htm', [
    listing('https://news.hzau.edu.cn/kxyj.htm', vsb, {filter: title => plant.test(title)})
  ]),
  domestic('hzau-life', '华中农业大学生命科学技术学院', 'https://lst.hzau.edu.cn/lst/xsbg.htm', [
    listing('https://lst.hzau.edu.cn/lst/xsbg.htm', vsb, {...notices, dateBefore: true}),
    listing('https://lst.hzau.edu.cn/kxyj/xsqy.htm', vsb)
  ], '华中农业大学'),
  domestic('cspb', '中国植物生理与植物分子生物学学会', cspbBase, [
    listing(cspbNews, cspb, {base: cspbBase, status: '学会公告'}),
    listing(cspbNotices, cspb, {...notices, base: cspbBase})
  ]),
  domestic('botany-cn', '中国植物学会', 'https://www.botany.org.cn/xwzx/tzgg/', [
    listing('https://www.botany.org.cn/xwzx/tzgg/', cas, notices)
  ]),
  domestic('cemps', '中国科学院分子植物科学卓越创新中心', 'https://cemps.cas.cn/kyjz/', [
    listing(cemps, cas, {dateBefore: true, dateFromPath: cempsDate})
  ]),
  domestic('genetics-cas', '中国科学院遗传与发育生物学研究所', 'https://genetics.cas.cn/dtxw/kyjz/', [
    listing('https://genetics.cas.cn/dtxw/kyjz/', cas, {filter: title => plant.test(title)})
  ]),
  domestic('nsfc', '国家自然科学基金委员会', nsfc, [
    listing(nsfc, /^\/p1\/3381\/2822\/\d+\.html$/, notices),
    listing(nsfcGuides, /^\/p1\/3381\/2824\/\d+\.html$/, notices)
  ])
];
