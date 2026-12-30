import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../subscriptions.js', import.meta.url), 'utf8');
const prefsKey = 'plantkit:news:prefs:v1';
const subsKey = 'plantkit:news:subs:v1';
const profileKey = 'plantkit:profile:v1';
const papersKey = 'plantkit:papers:v1';
const readKey = 'plantkit:read:v1';
const focusKey = 'plantkit:focus:v1';
const preferenceEvent = 'plantkit:news:preferences';
const orcid = '0000-0002-9894-1735';
const fellow = {kind: 'lab', name: '徐曙彤课题组', aliases: ['徐曙彤', 'Shutong Xu'], institution: '华农', orcid};
const affiliation = 'College of Life Science and Technology, Huazhong Agricultural University, Wuhan';
const scholar = {name: 'Shutong Xu', institution: affiliation, orcid};
const plain = value => JSON.parse(JSON.stringify(value));

test('own lab normalizes identity, persists settings and reads version-one backups', () => {
  const {S, stored} = load();
  assert.deepEqual(plain(S.ownLab()), {enabled: true, name: '徐曙彤课题组', pi: '徐曙彤',
    aliases: 'Shutong Xu', school: '华中农业大学', orcid, separateFromDaily: true, maxDailyAgeDays: 14});
  assert(S.matchOwnLab([scholar]));
  assert(S.matchOwnLab({record: {lab: true}}));
  assert(!S.matchOwnLab([{name: 'Shutong Xu'}], affiliation));
  assert.equal(S.setOwnLab({orcid: '0000-0002-9894-1736'}), false);
  assert.equal(stored.size, 0);
  assert(S.setOwnLab({name: '新课题组', pi: '李明', aliases: 'Ming Li', school: '南京农业大学',
    orcid: 'https://orcid.org/0000-0002-1825-0097', separateFromDaily: false, maxDailyAgeDays: 21}));
  assert.equal(S.preferences().school, '南京农业大学');
  assert.equal(S.ownLab().orcid, '0000-0002-1825-0097');
  assert(S.matchOwnLab([{name: 'Ming Li', institution: '南京农业大学'}]));
  assert(!S.matchOwnLab({record: {lab: true}}));
  assert.deepEqual(plain(load(Object.fromEntries(stored)).S.ownLab()), plain(S.ownLab()));
  const restored = load().S;
  restored.importConfiguration(S.exportConfiguration());
  assert.deepEqual(plain(restored.ownLab()), plain(S.ownLab()));
  const old = JSON.parse(S.exportConfiguration());
  delete old.prefs.ownLab;
  restored.importConfiguration(JSON.stringify(old));
  assert.deepEqual(plain(restored.ownLab()), plain(load().S.ownLab()));
  assert.equal(restored.preferences().school, '南京农业大学');
  assert(S.setOwnLab({enabled: false}));
  assert(!S.matchOwnLab([{name: 'Ming Li', institution: '南京农业大学'}]));
});

function load(initial = {}, {blockedKey} = {}) {
  const stored = new Map(Object.entries(initial));
  const events = [];
  const writes = [];
  const listeners = new Map();
  const localStorage = {
    getItem: key => stored.get(key) ?? null,
    setItem(key, value) {
      if (key === blockedKey) throw new Error('storage write blocked');
      writes.push(key);
      stored.set(key, value);
    },
    removeItem(key) {
      writes.push(key);
      stored.delete(key);
    }
  };
  const environment = {
    localStorage, Event, dispatchEvent: event => events.push(event.type),
    window: {addEventListener: (name, listener) => listeners.set(name, listener)},
    document: {querySelector: () => null}
  };
  runInNewContext(source, environment, {filename: 'subscriptions.js'});
  return {S: environment.PlantSubscriptions, stored, localStorage, events, writes, listeners};
}

test('ORCID Mod 11-2 verifies check digits and accepts an ORCID URL', () => {
  const {S} = load();
  for (const value of [orcid, '0000-0002-1694-233X', 'https://orcid.org/0000-0002-1694-233x/', ' http://ORCID.org/' + orcid + ' ']) {
    assert.equal(S.validOrcid(value), true, value);
  }
  for (const value of ['0000-0002-9894-1736', '0000-0002-1694-2330', '0000-0002-X694-233X',
    '000000021694233X', 'https://example.com/' + orcid, null]) {
    assert.equal(S.validOrcid(value), false, String(value));
  }
});

test('ORCID supersedes name and institution across records and career moves', () => {
  const {S} = load();
  const noId = {...scholar, orcid: ''};
  const moved = {...scholar, name: 'S. Xu', institution: 'John Innes Centre', orcid: 'https://orcid.org/' + orcid};
  assert.equal(S.matchEntity(fellow, [noId, moved]), 'ORCID 核验');
  assert.equal(S.matchEntity(fellow, [moved, scholar]), 'ORCID 与机构核验');
  assert.equal(S.matchEntity({...fellow, orcid: 'https://orcid.org/' + orcid}, [scholar]), 'ORCID 与机构核验');
  assert.equal(S.matchEntity({...fellow, orcid: '0000-0002-9894-1736'}, [{...scholar, orcid: '0000-0002-9894-1736'}]), '');
  for (const conflicting of ['0000-0002-1825-0097', '0000-0002-9894-1736']) {
    const namesake = {...scholar, orcid: conflicting};
    assert.equal(S.matchEntity(fellow, [namesake]), '');
    assert.equal(S.inspectIdentityMatch(fellow, [namesake], 'Shutong Xu at Huazhong Agricultural University').status, 'none');
  }
});

test('names and institutions must match on the same record in the absence of a usable ORCID pair', () => {
  const {S} = load();
  const noId = {...scholar, orcid: ''};
  assert.equal(S.matchEntity(fellow, [noId]), '姓名与机构匹配');
  assert.equal(S.matchEntity(fellow, [{name: '徐曙彤', institution: '湖北武汉，华农生命科学技术学院'}]), '姓名与机构匹配');
  assert.equal(S.matchEntity({kind: 'person', name: 'Cyril Zipfel', institution: 'University of Zurich'},
    [{name: 'cyril zipfel', institution: 'UZH'}]), '姓名与机构匹配');
  assert.equal(S.matchEntity({kind: 'institution', name: 'CEMPS'},
    [{institution: 'CAS Center for Excellence in Molecular Plant Sciences, Shanghai'}]), '机构匹配');
  assert.equal(S.matchEntity({kind: 'institution', name: 'IGDB'},
    [{institution: '中国科学院遗传与发育生物学研究所'}]), '机构匹配');
  assert.equal(S.matchEntity({kind: 'institution', name: '华中农业大学生命科学技术学院'},
    [{institution: affiliation}]), '机构匹配');
  assert.equal(S.matchEntity({kind: 'institution', name: '华中农业大学生命科学技术学院'},
    [{institution: 'Huazhong Agricultural University'}]), '');
  assert.equal(S.matchEntity({kind: 'institution', name: 'JIC'}, [{institution: 'SJIC'}]), '');
  assert.equal(S.matchEntity({kind: 'institution', name: '华中农业大学'}, [{institution: '南京华农大学'}]), '');

  const warning = {confirmed: false, status: 'ambiguous', label: '同名待核实（需核对机构/ORCID）'};
  for (const institution of ['John Innes Centre', '']) {
    const records = [{...noId, institution}, {name: 'Another Author', institution: affiliation}];
    assert.deepEqual(plain(S.inspectIdentityMatch(fellow, records)), warning);
    assert.equal(S.matchEntity(fellow, records), '');
  }
  assert.deepEqual(plain(S.inspectIdentityMatch(fellow, [], 'Shutong Xu spoke at Huazhong Agricultural University')), warning);
  assert.equal(S.inspectIdentityMatch(fellow, [], 'Researcher Shutong Xue').status, 'none');
});

test('synonym groups connect legume, plant peptide, structural and institutional names', () => {
  const {S} = load();
  for (const [term, text] of [
    ['CTNIP', 'SCREW1 peptide in Arabidopsis'], ['SCREW', 'CTNIP2 in Arabidopsis'],
    ['HSL3', 'NUT receptor in plants'], ['NUT', 'the HSL3 receptor'],
    ['SERK3', 'ELG receptor kinase'], ['AT4G33430', 'BAK1 binds MIK2'], ['SPINDLY', 'SPY glycosyltransferase'],
    ['SPY', 'AT3G11540'], ['MIK2', 'LRR-KISS'], ['AT4G08850', 'MIK2'],
    ['FERONIA', 'Arabidopsis FER and RALF'], ['FER', 'AT3G51550'],
    ['NFR1', 'LYK3 activation'], ['LYK3', 'NFR1-mediated signaling'],
    ['NFR5', 'NFP'], ['SYMRK', 'DMI2'], ['DMI2', 'SYMRK'], ['CCaMK', 'DMI3'],
    ['华农', 'Huazhong Agricultural University'], ['HZAU', '华中农业大学'],
    ['IGDB', 'Institute of Genetics and Developmental Biology'], ['UZH', '苏黎世大学'], ['JIC', 'John Innes Centre'],
    ['CEMPS', 'SIPPE'], ['SIPPE', '中国科学院分子植物科学卓越创新中心']
  ]) {
    assert.equal(S.matches(text, term), true, term + ' ↔ ' + text);
  }
});

test('ambiguous symbols require boundaries, uppercase and scientific context', () => {
  const {S} = load();
  for (const [term, text] of [
    ['CTNIP', 'titanium bone screw'], ['CTNIP', 'titanium BONE SCREW in Arabidopsis experiments'],
    ['CTNIP', 'titanium bone SCREW'], ['CTNIP', 'a SCREW in a factory plant'],
    ['CTNIP', 'a screw clamps the Arabidopsis sample'], ['CTNIP', 'Arabidopsis SCREWDRIVER'],
    ['CTNIP', 'a therapeutic peptide coating around a SCREW implant'],
    ['CTNIP', 'Arabidopsis SCREW1X'], ['HSL3', 'walnut and tree nut'],
    ['HSL3', 'TREE NUT responses in plant biology'], ['HSL3', 'a locking NUT near a plant receptor'],
    ['HSL3', 'Arabidopsis NUTRIENT'], ['SPINDLY', 'the SPY camera in plant biology'],
    ['SPINDLY', 'SPY captured footage'], ['FERONIA', 'fer receptor kinase'],
    ['FERONIA', 'FER introduces a peptide in a mammalian assay'],
    ['FERONIA', 'FERmentation in plant cells'], ['SERK3', 'ELG used as a commercial abbreviation']
  ]) {
    assert.equal(S.matches(text, term), false, term + ' / ' + text);
  }
});

test('custom synonym groups connect transitively and removing a group restores the original matches', () => {
  const {S, stored, events, listeners} = load();
  S.setPreferences({customAliases: [['CTNIP', '免疫信号小肽'], ['免疫信号小肽', 'immune messenger']]});
  assert.equal(S.matches('Arabidopsis SCREW3 peptide', 'immune messenger'), true);
  assert.equal(S.matches('Plant immunity uses a titanium bone screw', 'immune messenger'), false);
  assert.equal(S.matches('immune messenger', 'CTNIP'), true);
  assert.equal(S.aliases.some(group => group.includes('immune messenger')), true);
  assert.equal(JSON.parse(stored.get(prefsKey)).customAliases.length, 2);
  assert.equal(load(Object.fromEntries(stored)).S.matches('Arabidopsis SCREW peptide', 'immune messenger'), true);
  S.setPreferences({customAliases: [S.preferences().customAliases[0]]});
  assert.equal(S.matches('Arabidopsis SCREW3 peptide', 'immune messenger'), false);
  assert.equal(S.matches('Arabidopsis SCREW3 peptide', '免疫信号小肽'), true);

  stored.set(prefsKey, '{"customAliases":[["symbiotic signaling","根瘤共生信号"]]}');
  listeners.get('storage')({key: prefsKey});
  assert.equal(S.matches('novel symbiotic signaling', '根瘤共生信号'), true);
  assert.deepEqual(events, [preferenceEvent, preferenceEvent, preferenceEvent]);
});

test('five kinds of following can be added, matched, reloaded and removed', () => {
  const {S, stored, events} = load({[subsKey]: '[]'});
  const choices = [
    {kind: 'person', name: 'Cyril Zipfel', institution: 'University of Zurich'},
    fellow,
    {kind: 'institution', name: 'John Innes Centre'},
    {kind: 'direction', name: '根瘤共生'},
    {kind: 'keyword', name: 'CTNIP'}
  ];
  assert.deepEqual(Object.keys(S.roles), choices.map(entity => entity.kind));
  for (const entity of choices) {
    assert.equal(S.addFollow(entity), true);
    assert.equal(S.addFollow(entity), false);
  }
  assert.deepEqual(Array.from(S.following(), entity => entity.kind), choices.map(entity => entity.kind));
  assert.deepEqual(plain(load(Object.fromEntries(stored)).S.following()), plain(S.following()));
  assert.equal(S.matchEntity(choices[3], [], {text: 'Nodulation in Medicago', directions: ['根瘤共生']}), '方向匹配');
  assert.equal(S.matchEntity(choices[3], [], 'Nodulation in Medicago'), '方向匹配');
  assert.equal(S.matchEntity(choices[4], [], 'SCREW2 peptide in Arabidopsis'), '关键词匹配');
  assert.equal(S.matchEntity(choices[4], [], 'titanium bone screw'), '');
  assert.equal(S.addFollow({kind: 'unknown', name: 'Invalid kind'}), false);
  assert.equal(S.addFollow({kind: 'person', name: 'Invalid ORCID', orcid: '0000-0002-9894-1736'}), false);
  for (const entity of choices) {
    assert.equal(S.removeFollow(S.entityKey(entity)), true);
    assert.equal(S.removeFollow(S.entityKey(entity)), false);
  }
  assert.deepEqual(plain(S.following()), []);
  assert.deepEqual(JSON.parse(stored.get(subsKey)), []);
  assert.equal(events.length, choices.length * 2);
  assert(events.every(event => event === preferenceEvent));
  assert.deepEqual(new Set(Array.from(S.recommendations, entity => entity.kind)), new Set(Object.keys(S.roles)));
});

test('legacy preference and following keys retain defaults and normalize weights', () => {
  const {S, writes} = load({
    [prefsKey]: '{"school":"自定义学校","journals":["The Plant Cell"],"weights":[100,50,50,0,0]}',
    [subsKey]: '[{"kind":"lab","name":"徐曙彤课题组","orcid":"https://orcid.org/' + orcid + '","institution":"华农"}]'
  });
  const defaults = [.35, .20, .20, .15, .10];
  assert.equal(S.preferences().school, '自定义学校');
  assert.equal(S.preferences().customAliases.length, 0);
  assert.equal(S.following()[0].orcid, orcid);
  assert.deepEqual(plain(S.normalizedWeights([0, 0, 0, 0, 0])), defaults);
  assert.deepEqual(plain(S.normalizedWeights(S.preferences().weights)), [.5, .25, .25, 0, 0]);
  assert.deepEqual(plain(S.normalizedWeights([300, 100])), [.75, .25]);
  assert.deepEqual(plain(load().S.normalizedWeights(load().S.preferences().weights)), defaults);
  assert.equal(S.journalKey('Nat. Plants'), S.journalKey('Nature Plants'));
  assert.equal(S.journalKey('Plant Cell : an additional source label'), S.journalKey('The Plant Cell'));
  assert.deepEqual(writes, []);
});

test('local interest signals count distinct literature records and preserve all existing storage bytes', () => {
  const protectedStorage = {
    [profileKey]: ` { "version": 1, "seeds": [
      {"title":"SCREW recognition in Arabidopsis", "abstractText":"The SCREW peptide is recognized by HSL3.",
       "doi":"10.1000/seed","journal":"Nat Plants","keywords":["peptide perception"]}
      ],"feedback":{
        "10.1000/like":{"state":"like","title":"SYMRK in root nodule symbiosis", "doi":"10.1000/like",
          "journal":"Plant Cell","area":0,"tokens":["symrk","nodulation"]},
        "dismissed":{"state":"dismiss","title":"Other plant topic","journal":"Unwanted journal","tokens":["unwanted"]},
        "later":{"state":"later","journal":"Also unwanted"}
      }}\n`,
    [papersKey]: `[
      {"doi":"10.1000/seed","title":"SCREW recognition in Arabidopsis","journalTitle":"Nature Plants","tags":["plant immunity"]},
      {"doi":"10.1000/saved","title":"CTNIP peptides shape immunity","journalTitle":"Nature Plants","tags":["peptide perception"]}
    ]\n`,
    [readKey]: `[{"title":"SYMRK and DMI2 in nodulation.","pmid":"12345678","journalTitle":"Plant Cell"}]\n`,
    [focusKey]: ' [0, 2] \n'
  };
  const {S, stored, localStorage, writes} = load(protectedStorage);
  const signals = plain(S.deriveLocalSignals(localStorage));
  assert.deepEqual(plain(S.deriveLocalSignals()), signals);
  assert.deepEqual(signals.journals, [{label: 'Nature Plants', count: 2}, {label: 'The Plant Cell', count: 2}]);
  assert(signals.directions.some(entry => entry.label === '根瘤共生' && entry.count === 2));
  assert(signals.directions.some(entry => entry.label === '植物小肽与受体' && entry.count === 2));
  assert(signals.keywords.some(entry => entry.label === 'SCREW' && entry.count === 2));
  assert(signals.keywords.some(entry => entry.label === 'peptide perception' && entry.count === 2));
  assert(signals.keywords.some(entry => entry.label === 'SYMRK' && entry.count === 2));
  assert(!signals.keywords.some(entry => entry.label === 'unwanted'));
  assert.deepEqual(writes, []);
  S.setPreferences({journals: [signals.journals[0].label], keywords: [signals.keywords[0].label], directions: ['根瘤共生']});
  assert.deepEqual(writes, [prefsKey]);
  for (const [key, original] of Object.entries(protectedStorage)) assert.equal(stored.get(key), original, key);
  assert.deepEqual(plain(S.deriveLocalSignals({getItem() { throw new Error('blocked'); }})),
    {journals: [], directions: [], keywords: []});
});

test('a paper found under different labels across local stores contributes once per signal', () => {
  const {S} = load({
    [profileKey]: JSON.stringify({
      seeds: [{doi: '10.1000/one', title: 'Symbiotic nitrogen fixation', journal: 'Plant Cell'}],
      feedback: {one: {state: 'like', doi: '10.1000/one', title: 'Symbiotic nitrogen fixation', journal: 'Plant Cell'}}
    }),
    [papersKey]: JSON.stringify([{pmid: '23456789', title: 'Nitrogen fixation in legumes', journalTitle: 'The Plant Cell'}]),
    [readKey]: JSON.stringify([{doi: '10.1000/one', pmid: '23456789', title: 'Nitrogen fixation in legumes'}])
  });
  const {journals, directions} = plain(S.deriveLocalSignals());
  assert.deepEqual(journals, [{label: 'The Plant Cell', count: 1}]);
  assert.deepEqual(directions, [{label: '生物固氮', count: 1}]);
});

test('configuration JSON safely round-trips settings and following while rejecting malformed backups', () => {
  const {S} = load();
  S.setPreferences({school: '实验学校', weights: [0, 10, 30, 5, 20], customAliases: [['NFR1', '根瘤因子受体']]});
  S.addFollow({kind: 'keyword', name: 'SCREW'});
  const backup = S.exportConfiguration();
  const {S: restored, stored, events, writes} = load({[profileKey]: ' {"seeds":[]} '});
  restored.importConfiguration('\uFEFF' + backup);
  assert.deepEqual(plain(restored.preferences()), plain(S.preferences()));
  assert.deepEqual(plain(restored.following()), plain(S.following()));
  assert.equal(restored.matches('LYK3', '根瘤因子受体'), true);
  assert.deepEqual(events, [preferenceEvent]);
  assert.deepEqual(writes, [prefsKey, subsKey]);
  assert.equal(stored.get(profileKey), ' {"seeds":[]} ');
  const previous = [...stored];

  const invalidEdits = [
    data => { data.type = 'PlantKit.profile'; },
    data => { data.version = 2; },
    data => { data.prefs.weights = [0, 10]; },
    data => { data.prefs.weights[0] = 101; },
    data => { data.prefs.journals = [1]; },
    data => { data.prefs.directions = ['未知方向']; },
    data => { data.prefs.customAliases = [['NFR1', 'nfr1']]; },
    data => { data.following[0].orcid = '0000-0002-9894-1736'; },
    data => { data.following[0].kind = '__proto__'; }
  ];
  assert.throws(() => restored.importConfiguration('{'));
  for (const edit of invalidEdits) {
    const invalid = JSON.parse(backup);
    edit(invalid);
    assert.throws(() => restored.importConfiguration(JSON.stringify(invalid)));
  }
  assert.deepEqual([...stored], previous);
  assert.deepEqual(events, [preferenceEvent]);
});

test('an incomplete import restores the prior stored preferences and keeps in-memory state', () => {
  const initial = ' {"school":"自定义学校"} ';
  const {S, stored, events} = load({[prefsKey]: initial, [subsKey]: '[]'}, {blockedKey: subsKey});
  const backup = load().S.exportConfiguration();
  assert.throws(() => S.importConfiguration(backup), /浏览器未允许导入关注对象/);
  assert.equal(stored.get(prefsKey), initial);
  assert.equal(stored.get(subsKey), '[]');
  assert.equal(S.preferences().school, '自定义学校');
  S.setOwnLab({school: '华中农业大学', maxDailyAgeDays: 21});
  assert.equal(S.preferences().school, '自定义学校');
  assert.equal(S.ownLab().maxDailyAgeDays, 21);
  assert.deepEqual(plain(S.following()), []);
  assert.deepEqual(events, [preferenceEvent]);
});
