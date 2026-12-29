// Zero-dependency Europe PMC JATS fullTextXML fetcher & structured extractor.
// Designed for Node 20+ (PlantKit v6 pipeline / AI full-text digest upgrade).

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', minus: '−', times: '×', plusmn: '±',
  le: '≤', ge: '≥', deg: '°', micro: 'µ', mu: 'μ', alpha: 'α',
  beta: 'β', gamma: 'γ', delta: 'δ', epsiv: 'ε', lambda: 'λ',
  omega: 'ω', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”'
};

export function decodeEntities(str) {
  return String(str || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-zA-Z]+);/g, (m, k) => NAMED_ENTITIES[k] ?? m);
}

export function stripTags(xml) {
  return decodeEntities(
    String(xml || '')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(?:sup|sub|italic|bold|underline|monospace|xref|ext-link|sc|roman|sans-serif)\b[^>]*>/gi, '')
      .replace(/<\/(?:sup|sub|italic|bold|underline|monospace|xref|ext-link|sc|roman|sans-serif)>/gi, '')
      .replace(/<\/?(?:p|title|sec|br|tr|td|th|list-item|label)\b[^>]*>/gi, ' ')
      .replace(/<[^>]+>/g, '')
  ).replace(/\s+/g, ' ').trim();
}

function tagInner(xml, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = String(xml || '').match(re);
  return m ? m[1] : '';
}

function allTags(xml, tag) {
  const out = [];
  const re = new RegExp(`<${tag}(?:\\s([^>]*))?>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  let m;
  while ((m = re.exec(String(xml || ''))) !== null) {
    out.push({ attrs: m[1] || '', inner: m[2] });
  }
  return out;
}

function attr(attrs, name) {
  const m = String(attrs || '').match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'));
  return m ? m[1] : '';
}

function parseTopSections(bodyXml) {
  const sections = [];
  const tokenRe = /<sec(?:\s[^>]*)?>|<\/sec>/gi;
  let depth = 0;
  let startIdx = -1;
  let m;
  while ((m = tokenRe.exec(bodyXml)) !== null) {
    if (m[0][1] !== '/') {
      if (depth === 0) startIdx = m.index;
      depth++;
    } else {
      depth--;
      if (depth === 0 && startIdx >= 0) {
        const block = bodyXml.slice(startIdx, m.index + m[0].length);
        const openEnd = block.indexOf('>') + 1;
        const attrs = block.slice(4, openEnd - 1);
        const inner = block.slice(openEnd, block.length - 6);
        const title = stripTags(tagInner(inner, 'title'));
        const prose = stripTags(
          inner
            .replace(/<title(?:\s[^>]*)?>[\s\S]*?<\/title>/i, '')
            .replace(/<fig(?:\s[^>]*)?>[\s\S]*?<\/fig>/gi, '')
            .replace(/<table-wrap(?:\s[^>]*)?>[\s\S]*?<\/table-wrap>/gi, '')
            .replace(/<supplementary-material(?:\s[^>]*)?>[\s\S]*?<\/supplementary-material>/gi, '')
        );
        const subTitles = [];
        const subRe = /<sec(?:\s[^>]*)?>\s*<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/gi;
        let sm;
        while ((sm = subRe.exec(inner)) !== null) {
          const st = stripTags(sm[1]);
          if (st) subTitles.push(st);
        }
        sections.push({
          secType: attr(attrs, 'sec-type') || '',
          title: title || 'Untitled',
          subTitles,
          chars: prose.length,
          text: prose
        });
        startIdx = -1;
      }
    }
  }
  return sections;
}

function classifySection(sec) {
  const key = `${sec.secType} ${sec.title}`.toLowerCase();
  if (/intro|background/.test(key)) return 'introduction';
  if (/result|finding/.test(key)) return 'results';
  if (/discuss/.test(key)) return 'discussion';
  if (/method|material|experimental|procedure|star.?methods/.test(key)) return 'methods';
  if (/conclu|summary/.test(key)) return 'conclusion';
  if (/data.?avail|code.?avail/.test(key)) return 'data_availability';
  if (/acknow|fund|conflict|competing|author.?contrib|ref/.test(key)) return 'meta';
  return 'other';
}

function buildDigestPayload({ title, abstractText, sections, figures }, maxBodyChars = 14000) {
  const byRole = role => sections.filter(s => s.role === role);
  const parts = [];
  if (abstractText) parts.push(`## Abstract\n${abstractText}`);
  const hasResults = byRole('results').length > 0;
  const pickBudget = hasResults
    ? [['results', 6500], ['discussion', 3500], ['conclusion', 1500], ['introduction', 1000], ['methods', 1500]]
    : [['other', 7500], ['discussion', 3500], ['conclusion', 1500], ['introduction', 1500]];
  let used = 0;
  for (const [role, budget] of pickBudget) {
    const list = byRole(role);
    if (!list.length) continue;
    const joined = list.map(s => `### ${s.title}\n${s.text}`).join('\n\n');
    const take = Math.min(budget, maxBodyChars - used);
    if (take <= 200) break;
    const clipped = joined.length > take ? joined.slice(0, take) + ' [...]' : joined;
    parts.push(clipped);
    used += clipped.length;
  }
  if (figures.length) {
    const figs = figures.slice(0, 12).map(f => `- **${f.label}**: ${f.caption.slice(0, 450)}`).join('\n');
    parts.push(`## Figure Legends (${figures.length} total)\n${figs}`);
  }
  return { title, chars: parts.join('\n\n').length, text: parts.join('\n\n') };
}

export function parseJatsFullText(xml, pmcid = '') {
  const article = String(xml || '');
  const title = stripTags(tagInner(tagInner(article, 'title-group'), 'article-title'));
  const abstractXml = tagInner(article, 'abstract');
  const abstractText = stripTags(abstractXml);

  const bodyXml = tagInner(article, 'body');
  const hasBody = bodyXml.length > 0;
  const sections = hasBody ? parseTopSections(bodyXml).map(s => ({ ...s, role: classifySection(s) })) : [];

  const figTags = allTags(article, 'fig');
  const figures = figTags.map((f, idx) => {
    const id = attr(f.attrs, 'id') || `fig-${idx + 1}`;
    const figType = attr(f.attrs, 'fig-type') || '';
    const label = stripTags(tagInner(f.inner, 'label')) || `Figure ${idx + 1}`;
    const captionXml = tagInner(f.inner, 'caption');
    const captionTitle = stripTags(tagInner(captionXml, 'title'));
    const captionBody = stripTags(captionXml.replace(/<title(?:\s[^>]*)?>[\s\S]*?<\/title>/i, ''));
    const fullCaption = captionTitle && captionBody ? `${captionTitle} ${captionBody}` : (captionTitle || captionBody);
    return {
      id,
      figType,
      label,
      title: captionTitle,
      caption: fullCaption,
      chars: fullCaption.length
    };
  }).filter(f => f.label || f.caption);

  const tables = allTags(article, 'table-wrap').map((t, idx) => ({
    id: attr(t.attrs, 'id') || `tab-${idx + 1}`,
    label: stripTags(tagInner(t.inner, 'label')) || `Table ${idx + 1}`,
    caption: stripTags(tagInner(t.inner, 'caption')).slice(0, 300)
  }));

  const pdbMatches = new Set();
  const pdbRe = /\bPDB(?:\s*(?:ID|code|entry|accession|codes?|entries))?[\s:：#]*([1-9][A-Z0-9]{3})\b/gi;
  let pm;
  while ((pm = pdbRe.exec(article)) !== null) {
    const code = pm[1].toUpperCase();
    // Skip calendar years like "PDB 2025" that happen to match 4 digits.
    if (!/^(?:19|20)\d{2}$/.test(code)) pdbMatches.add(code);
  }

  const dataAvail = sections.filter(s => s.role === 'data_availability').map(s => s.text).join(' ').slice(0, 600);

  return {
    pmcid,
    hasBody,
    xmlBytes: Buffer.byteLength(article, 'utf8'),
    title,
    abstractChars: abstractText.length,
    abstractText,
    sectionCount: sections.length,
    sectionSummary: sections.map(s => ({ role: s.role, title: s.title, subCount: s.subTitles.length, chars: s.chars })),
    bodyChars: sections.reduce((sum, s) => sum + s.chars, 0),
    figureCount: figures.length,
    figures,
    tableCount: tables.length,
    tables,
    pdbIdsInText: [...pdbMatches].slice(0, 20),
    dataAvailability: dataAvail,
    digestInput: buildDigestPayload({ title, abstractText, sections, figures })
  };
}

export async function fetchPmcFullText(pmcid, { timeoutMs = 15000, retries = 1 } = {}) {
  const id = String(pmcid || '').trim().toUpperCase();
  if (!/^PMC\d+$/.test(id)) throw new Error(`Invalid PMCID: ${pmcid}`);
  const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/${id}/fullTextXML`;
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const t0 = Date.now();
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: 'application/xml, text/xml' },
        referrerPolicy: 'no-referrer'
      });
      const latencyMs = Date.now() - t0;
      if (!res.ok) {
        if (res.status < 500 && res.status !== 429 && res.status !== 408) {
          return { pmcid: id, ok: false, status: res.status, latencyMs };
        }
        lastErr = `HTTP ${res.status}`;
      } else {
        const xml = await res.text();
        if (!/<article[\s>]/i.test(xml)) {
          return { pmcid: id, ok: false, status: res.status, latencyMs, error: 'Not JATS <article> XML' };
        }
        return { ok: true, status: res.status, latencyMs, attempt: attempt + 1, ...parseJatsFullText(xml, id) };
      }
    } catch (e) {
      lastErr = e.message;
    }
    if (attempt < retries) await new Promise(r => setTimeout(r, 1000 * 2 ** attempt));
  }
  return { pmcid: id, ok: false, error: lastErr || 'Fetch failed' };
}
