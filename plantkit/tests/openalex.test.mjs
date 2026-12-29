import test from 'node:test';
import assert from 'node:assert/strict';
import {getOpenAlex} from '../pipeline/openalex.mjs';
import {collectOpenAlexCitations} from '../pipeline/sources/citation.mjs';
import {backfillAbstractsOpenAlex} from '../pipeline/sources/preprints.mjs';

const D = globalThis.PlantDiscovery;
const dates = {start: '2026-12-01', end: '2026-12-29'};
const url = 'https://api.openalex.org/works?per_page=1';
const marker = 'plantkit-test-only';

function useKey(t, value = marker) {
  const previous = process.env.OPENALEX_API_KEY;
  process.env.OPENALEX_API_KEY = value;
  t.after(() => {
    if (previous === undefined) delete process.env.OPENALEX_API_KEY;
    else process.env.OPENALEX_API_KEY = previous;
  });
}

test('CI authenticates search, citations and both backfills only to OpenAlex', async t => {
  useKey(t);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const target = new URL(input);
    requests.push({target, auth: new Headers(init.headers).get('authorization'), redirect: init.redirect});
    return Response.json({results: [], meta: {count: 0}, resultList: {result: []}});
  });
  const snapshot = await D.collect({...dates, profile: 'ci', ids: ['oa'], full: true, getOpenAlex});
  assert.equal(snapshot.states.oa.state, 'ok');
  const citations = await collectOpenAlexCitations(dates);
  assert.equal(citations.state, 'ok');
  const rows = [{doi: '10.1038/example'}];
  const stats = await D.backfill(rows, undefined, getOpenAlex);
  assert.equal(stats.failed, 0);
  await backfillAbstractsOpenAlex(rows);
  const oa = requests.filter(r => r.target.hostname === 'api.openalex.org');
  assert.equal(oa.length, 5);
  assert.equal(requests.length, 6);
  for (const {target, auth, redirect} of requests) {
    assert(!target.href.includes(marker) && !target.searchParams.has('api_key'));
    if (target.hostname === 'api.openalex.org') {
      assert.equal(auth, 'Bearer ' + marker);
      assert.equal(redirect, 'error');
    } else {
      assert.equal(target.hostname, 'www.ebi.ac.uk');
      assert.equal(auth, null);
    }
  }
  assert(!JSON.stringify({snapshot, citations, stats, rows}).includes(marker));
});

test('browser requests and CI without a key stay anonymous', async t => {
  useKey(t);
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({results: [], meta: {count: 0}}));
  await D.collect({...dates, profile: 'browser', ids: ['oa']});
  process.env.OPENALEX_API_KEY = '  ';
  await getOpenAlex(url);
  assert.equal(calls.mock.callCount(), 2);
  for (const {arguments: [input, init]} of calls.mock.calls) {
    assert(!new Headers(init.headers).has('authorization'));
    assert(!new URL(input).searchParams.has('api_key'));
  }
});

test('rejects unsafe destinations before sending any credentials', async t => {
  useKey(t);
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  for (const endpoint of ['http://api.openalex.org/works', 'https://api.openalex.org.evil.test/works',
    'https://api.openalex.org@evil.test/works', 'https://api.openalex.org/api-keys', url + '&api_key=x']) {
    await assert.rejects(getOpenAlex(endpoint), /Unexpected OpenAlex endpoint/);
  }
  assert.equal(calls.mock.callCount(), 0);
});

test('daily and long 429 limits skip retries without disclosing response contents', async t => {
  useKey(t);
  const warnings = t.mock.method(console, 'warn', () => {});
  const replies = [
    Response.json({reason: 'daily_budget', message: marker}, {status: 429}),
    Response.json({reason: marker}, {status: 429, headers: {'Retry-After': '60'}}),
    Response.json({message: marker}, {status: 403}),
  ];
  const calls = t.mock.method(globalThis, 'fetch', async () => replies.shift());
  for (const status of [429, 429, 403]) {
    await assert.rejects(getOpenAlex(url), {message: 'HTTP ' + status});
  }
  assert.equal(calls.mock.callCount(), 3);
  assert.deepEqual(warnings.mock.calls.map(c => c.arguments), [
    ['OpenAlex HTTP 429:', 'daily_budget'], ['OpenAlex HTTP 429:', 'unknown'],
  ]);
});
