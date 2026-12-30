import {canonicalUrl, plain, reportedDay} from '../normalize.mjs';
import {attribute} from '../parse.mjs';

const software = {
  alphafold3: {name: 'AlphaFold 3', mark: 'alphafold', manual: 'alphafold', use: '复跑已有复合体预测前，核对输入 JSON、模型版本和数据库版本。'},
  alphafold: {name: 'AlphaFold 2', mark: 'alphafold', manual: 'alphafold', use: '对比新旧预测时记录模型权重、数据库版本和运行参数。'},
  pymol: {name: 'PyMOL', mark: 'pymol', manual: 'pymol', use: '升级后用已有会话和出图脚本验证插件、文件读取和图像输出。'},
  chimerax: {name: 'ChimeraX', mark: 'chimerax', use: '复用结构和密度图工作流前，用一组既有坐标与密度图检查显示和导出。'},
  molstar: {name: 'Mol*', mark: 'molstar', use: '嵌入结构查看器的站点可用现有 mmCIF 和密度图验证解析、渲染和交互。'},
  zotero: {name: 'Zotero', mark: 'zotero', use: '切换版本前检查现有文库、引用处理和文字处理器插件。'}
};
const impacts = [
  [/\b(?:python|qt|plugin|dependencies|dependency)\b/i, '使用自定义插件或批处理任务时，升级前检查运行环境与依赖兼容性。'],
  [/\b(?:mmcif|binarycif|pdbx|density|volume|render)\b/i, '用实验室现有结构与密度图复核导入、显示及出图结果。'],
  [/\b(?:bibliograph|citations?|cite|word processor)\b/i, '投稿或共享文档前，可用已有文库复核引文和参考文献输出。'],
  [/\b(?:msa|weights?|templates?|json|database)\b/i, '重跑预测时记录输入、模板或数据库版本，便于追溯新旧结果。']
];

function toolUpdate(tool, version, date, url, summary) {
  const impact = impacts.find(([pattern]) => pattern.test(summary))?.[1] || tool.use;
  return {kind: 'tool', title: tool.name + ' ' + version, date, url, summary, impact, version,
    tool: tool.name, mark: tool.mark, manual: tool.manual};
}

function releaseHighlights(markdown) {
  const sentences = String(markdown || '').split(/\r?\n/).map(line =>
    plain(line.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/^\s*(?:[*+-]|\d+[.)])\s*/, '').replace(/[\x60*]/g, ''), 155))
    .filter(line => line && !/^(?:#|https?:|full changelog|compare changes|see (?:the )?release notes\b)/i.test(line));
  return sentences.slice(0, 3).join(' · ');
}

export function parseGithubReleases(response, tool) {
  const rows = JSON.parse(response.text);
  if (!Array.isArray(rows)) throw new Error('Unrecognized GitHub releases response');
  const stable = rows.filter(row => !row.draft && !row.prerelease);
  const items = stable.flatMap(row => {
    const date = reportedDay(row.published_at), version = plain(row.tag_name, 45).replace(/^v(?=\d)/i, '');
    const url = canonicalUrl(row.html_url);
    if (!date || !version || !url || new URL(url).hostname !== 'github.com') return [];
    const summary = releaseHighlights(row.body) || plain(row.name, 150) || '官方发布页提供该版本的下载及变更记录。';
    return [{...toolUpdate(tool, version, date, url, summary), publishedAt: row.published_at}];
  });
  return {items, examined: rows.length, dropped: stable.length - items.length};
}

function project(id, repo, official) {
  const tool = software[id];
  return {id, name: tool.name, url: 'https://github.com/' + repo + '/releases', group: 'software', priority: 5,
    endpoints: [{
      url: 'https://api.github.com/repos/' + repo + '/releases?per_page=12',
      accept: 'application/vnd.github+json',
      parse: response => parseGithubReleases(response, tool)
    }, ...(official ? [official] : [])]};
}

function parseZotero(response) {
  const sections = [...response.text.matchAll(/<h2\b([^>]*)>([\s\S]*?)<\/h2>([\s\S]*?)(?=<h2\b|<\/main|$)/gi)];
  const items = sections.flatMap(([, attrs, heading, body]) => {
    const match = plain(heading).match(/^Changes in (\d+(?:\.\d+)+) \(([^)]+)\)/i);
    const fragment = attribute(attrs, 'id');
    const date = match && reportedDay(match[2]);
    if (!date || !fragment) return [];
    const summary = [...body.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].slice(0, 3)
      .map(([, line]) => plain(line, 115)).join(' · ');
    return [toolUpdate(software.zotero, match[1], date, response.url + '#' + fragment, summary)];
  });
  if (!items.length) throw new Error('Zotero changelog has no dated releases');
  return {items, examined: items.length};
}

async function parsePymol(response, {request, start}) {
  const match = plain(response.text, 15000).match(/Version (\d+(?:\.\d+)+)\s*[–—-]\s*Updated ([A-Za-z]+ \d{1,2})(?:st|nd|rd|th)?, (\d{4})(?: \(([^)]+)\))?/i);
  if (!match) throw new Error('PyMOL download page has no dated release');
  const date = reportedDay(match[2] + ', ' + match[3]);
  const detail = [...response.text.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)]
    .find(link => /\/release-notes\//i.test(attribute(link[0], 'href')));
  const url = detail ? canonicalUrl(attribute(detail[0], 'href'), response.url) : response.url;
  const summary = [match[4] ? '官方安装包使用 ' + plain(match[4]) + '。' : '官方发布页提供该版本安装包。'];
  let error;
  if (date >= start && url && url !== response.url && new URL(url).hostname === new URL(response.url).hostname) {
    try {
      const notes = await request(url);
      const bullets = [...notes.text.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map(([, line]) => plain(line, 130));
      const highlights = bullets.filter(line => /AlphaFold plugin|pLDDT|extended PDB|BinaryCIF|Qt 6/i.test(line)).slice(0, 3);
      if (!highlights.length) throw new Error('No matched release highlights');
      summary.push(...highlights);
    } catch { error = 'PyMOL 已核对版本，更新日志未完整取得'; }
  }
  return {items: [toolUpdate(software.pymol, match[1], date, url, summary.join(' · '))],
    examined: 1, partial: !!error, error};
}

async function chimeraReleaseDetails(item, request) {
  const month = item.date.slice(0, 7).replace('-', '/');
  const archive = await request('https://mail.cgl.ucsf.edu/mailman/archives/list/chimerax-users@cgl.ucsf.edu/' + month + '/');
  const threads = [...archive.text.matchAll(/<a\b([^>]*\bclass="thread-title"[^>]*)>([\s\S]*?)<\/a>([\s\S]*?)(?=<a\b[^>]*\bclass="thread-title"|$)/gi)];
  const thread = threads.find(([, , title]) => plain(title).toLowerCase() === ('ChimeraX ' + item.version + ' release').toLowerCase());
  const url = thread && canonicalUrl(attribute(thread[1], 'href'), archive.url);
  const post = thread?.[3].match(/<span\b[^>]*\bclass="expander collapsed"[^>]*>([\s\S]*?)<\/span>/i)?.[1];
  const changes = post?.match(/Updates since [^\r\n]+\r?\n([\s\S]*?)(?=For details|$)/i)?.[1];
  const lines = changes?.split(/\r?\n/).map(line => plain(line.replace(/^\s*-\s+/, ''), 125)).filter(Boolean);
  if (!url || new URL(url).hostname !== 'mail.cgl.ucsf.edu' || !lines?.length) throw new Error('Release details unavailable');
  const relevant = lines.filter(line => /predict|align|CIF|trajectory|density map/i.test(line));
  return toolUpdate(software.chimerax, item.version, item.date, url, (relevant.length ? relevant : lines).slice(0, 3).join(' · '));
}

async function parseChimeraX(response, {start, request}) {
  const entries = [...response.text.matchAll(/<p\b[^>]*\bclass=["']newsDate["'][^>]*>([\s\S]*?)<\/p>\s*<p\b[^>]*>([\s\S]*?)<\/p>/gi)];
  const items = entries.flatMap(([, time, announcement]) => {
    const text = plain(announcement, 360);
    const version = text.match(/\bChimeraX (\d+(?:\.\d+)+) production release\b/i)?.[1];
    const date = reportedDay(time);
    if (!date || !version) return [];
    return [toolUpdate(software.chimerax, version, date, new URL('download.html#release', response.url).href, text)];
  });
  if (!items.length) throw new Error('ChimeraX news has no dated production releases');
  let error;
  for (const [i, item] of items.entries()) {
    if (item.date < start) continue;
    try { items[i] = await chimeraReleaseDetails(item, request); }
    catch { error = 'ChimeraX 已核对版本，更新要点未完整取得'; }
  }
  return {items, examined: entries.length, partial: !!error, error};
}

export const softwareSources = [
  project('alphafold3', 'google-deepmind/alphafold3'),
  project('alphafold', 'google-deepmind/alphafold'),
  project('pymol', 'schrodinger/pymol-open-source', {url: 'https://pymol.org/', parse: parsePymol}),
  {id: 'chimerax', name: 'ChimeraX', url: 'https://www.rbvi.ucsf.edu/chimerax/', group: 'software',
    priority: 5, endpoints: [{url: 'https://www.rbvi.ucsf.edu/chimerax/', parse: parseChimeraX}]},
  project('molstar', 'molstar/molstar'),
  project('zotero', 'zotero/zotero', {url: 'https://www.zotero.org/support/changelog', parse: parseZotero})
];
