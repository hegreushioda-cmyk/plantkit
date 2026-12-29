import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const plantkitRoot = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const workflowPath = join(repoRoot, '.github', 'workflows', 'plantkit-daily.yml');
const setupGuidePath = join(plantkitRoot, 'GITHUB_PAGES_SETUP.md');

const workflowText = readFileSync(workflowPath, 'utf8');

function getBlockLines(text, startPattern) {
  const lines = text.split(/\r?\n/);
  const idx = lines.findIndex(line => startPattern.test(line));
  assert.notEqual(idx, -1, `Missing section matching ${startPattern}`);
  const baseIndent = lines[idx].match(/^(\s*)/)[1].length;
  const body = [];
  for (let i = idx + 1; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const indent = raw.match(/^(\s*)/)[1].length;
    if (indent <= baseIndent) break;
    body.push(raw);
  }
  return body;
}

test('workflow YAML syntax basics: no tabs, even indentation, valid top-level keys', () => {
  const lines = workflowText.split(/\r?\n/);
  const topKeys = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    assert(!line.startsWith('\t') && !/^\s*\t/.test(line), `Tab indentation on line ${i + 1}`);
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = line.match(/^(\s*)/)[1].length;
    assert.equal(indent % 2, 0, `Odd indentation (${indent}) on line ${i + 1}: ${line}`);
    if (indent === 0) {
      const m = line.match(/^([a-zA-Z0-9_-]+):/);
      assert(m, `Invalid top-level YAML line ${i + 1}: ${line}`);
      topKeys.push(m[1]);
    }
  }
  for (const key of ['name', 'on', 'permissions', 'concurrency', 'jobs']) {
    assert(topKeys.includes(key), `Missing top-level key: ${key}`);
  }
});

test('workflow triggers include off-peak daily cron and workflow_dispatch inputs', () => {
  const onBlock = getBlockLines(workflowText, /^on:\s*$/).join('\n');
  assert.match(onBlock, /schedule:/);
  assert.match(onBlock, /cron:\s*'30 22 \* \* \*'/);
  assert.match(onBlock, /workflow_dispatch:/);
  assert.match(onBlock, /days:[\s\S]*?default:\s*'30'/);
  assert.match(onBlock, /enable_fulltext:[\s\S]*?type:\s*boolean[\s\S]*?default:\s*false/);
  assert.match(onBlock, /digest_limit:[\s\S]*?default:\s*'40'/);
});

test('workflow enforces least-privilege permissions and safe concurrency', () => {
  const permsBlock = getBlockLines(workflowText, /^permissions:\s*$/).join('\n');
  assert.match(permsBlock, /contents:\s*read/);
  assert.match(permsBlock, /pages:\s*write/);
  assert.match(permsBlock, /id-token:\s*write/);
  assert(!/write-all|contents:\s*write|issues:\s*write|pull-requests:\s*write/.test(permsBlock));

  const concBlock = getBlockLines(workflowText, /^concurrency:\s*$/).join('\n');
  assert.match(concBlock, /group:\s*plantkit-public-daily/);
  assert.match(concBlock, /cancel-in-progress:\s*false/);
});

test('workflow uses official GitHub Pages build/deploy stack and creates .nojekyll', () => {
  const buildBlock = getBlockLines(workflowText, /^  build:\s*$/).join('\n');
  const deployBlock = getBlockLines(workflowText, /^  deploy:\s*$/).join('\n');

  for (const ref of [
    'actions/checkout@v4',
    'actions/setup-node@v4',
    'actions/cache@v4',
    'actions/configure-pages@v5',
    'actions/upload-pages-artifact@v3',
    'actions/upload-artifact@v4',
  ]) {
    assert(buildBlock.includes(ref), `build job missing ${ref}`);
  }
  assert.match(buildBlock, /node-version:\s*22/);
  assert.match(buildBlock, /path:\s*plantkit\/data/);
  assert.match(buildBlock, /restore-keys:\s*discovery-v2-/);
  assert.match(buildBlock, /touch dist\/\.nojekyll/);
  assert.match(buildBlock, /path:\s*plantkit\/dist(?:\s|$)/);
  assert.match(buildBlock, /name:\s*plantkit-public/);
  assert.match(buildBlock, /path:\s*plantkit\/dist\/index\.html/);

  assert.match(deployBlock, /needs:\s*build/);
  assert.match(deployBlock, /name:\s*github-pages/);
  assert.match(deployBlock, /url:\s*\$\{\{\s*steps\.deployment\.outputs\.page_url\s*\}\}/);
  assert(deployBlock.includes('actions/deploy-pages@v4'));
});

test('only the collection step receives the optional OpenAlex secret', () => {
  const assignment = 'OPENALEX_API_KEY: ${{ secrets.OPENALEX_API_KEY }}';
  const collect = getBlockLines(workflowText, /^      - name: Collect latest /).join('\n');
  assert(collect.includes(assignment));
  assert(!workflowText.replace(assignment, '').includes('OPENALEX_API_KEY'));
  assert.match(readFileSync(setupGuidePath, 'utf8'), /OPENALEX_API_KEY/);
});

test('workflow supports dual Mode A / Mode B safely with zero secret leakage', () => {
  // Exact assignments required by tests/discovery.test.mjs (each must appear exactly once).
  let scrubbed = workflowText;
  for (const [name, kind] of [['API_KEY', 'secrets'], ['MODEL', 'vars'], ['BASE_URL', 'vars']]) {
    const assignment = `OPENAI_${name}: \${{ ${kind}.OPENAI_${name} }}`;
    const first = workflowText.indexOf(assignment);
    assert(first !== -1, `Missing exact assignment: ${assignment}`);
    assert.equal(workflowText.indexOf(assignment, first + 1), -1, `Duplicate assignment: ${assignment}`);
    scrubbed = scrubbed.replace(assignment, '');
  }
  scrubbed = scrubbed.replaceAll('"$OPENAI_API_KEY"', '').replaceAll('"$OPENAI_MODEL"', '');
  assert(
    !/\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[a-z0-9]{30,}|github_pat_|BEGIN [A-Z ]*PRIVATE KEY|OPENAI_(?:API_KEY|BASE_URL)|Authorization:\s*Bearer|https?:\/\/[^/\s"<>]+\/v1\/chat\/completions/i.test(scrubbed),
    'Workflow must not contain hardcoded secrets or unexpected secret variable names'
  );

  // Inputs must be passed via env rather than raw interpolated inside shell run blocks.
  for (const line of workflowText.split(/\r?\n/)) {
    if (line.includes('${{ inputs.')) {
      assert.match(line, /^\s+INPUT_[A-Z_]+:\s*\$\{\{\s*inputs\.[a-z_]+\s*\}\}$/, `Unsafe direct input interpolation: ${line}`);
    }
  }

  // Never echo secret values.
  assert(!/echo[^\n]*(?:OPENAI_|secrets\.)/i.test(workflowText));

  // Dual-mode execution details.
  assert.match(workflowText, /PLANTKIT_ALLOW_PARTIAL_DIGESTS:\s*'1'/);
  assert.match(workflowText, /node pipeline\/analyze\.mjs --fulltext/);
  assert.match(workflowText, /DIGEST_LIMIT="\$LIMIT" node pipeline\/analyze\.mjs/);
  assert.match(workflowText, /::warning::Using previously validated digests/);
  assert.match(workflowText, /Mode A active/);
});

test('all scripts and CLI flags referenced in workflow exist and are supported', () => {
  const collectPath = join(plantkitRoot, 'pipeline', 'collect.mjs');
  const analyzePath = join(plantkitRoot, 'pipeline', 'analyze.mjs');
  const buildPath = join(plantkitRoot, 'build.mjs');

  assert(existsSync(collectPath), 'Missing pipeline/collect.mjs');
  assert(existsSync(analyzePath), 'Missing pipeline/analyze.mjs');
  assert(existsSync(buildPath), 'Missing build.mjs');

  const collectSrc = readFileSync(collectPath, 'utf8');
  assert.match(collectSrc, /get\('days'/);
  assert.match(collectSrc, /get\('profile'/);
  assert.match(collectSrc, /'ci'/);
  assert.match(workflowText, /node pipeline\/collect\.mjs --days "\$DAYS" --profile ci/);

  const analyzeSrc = readFileSync(analyzePath, 'utf8');
  assert.match(analyzeSrc, /includes\('--fulltext'\)/);
  assert.match(analyzeSrc, /process\.env\.DIGEST_LIMIT/);
  assert.match(analyzeSrc, /process\.env\.OPENAI_API_KEY/);
  assert.match(analyzeSrc, /process\.env\.OPENAI_BASE_URL/);
  assert.match(analyzeSrc, /process\.env\.OPENAI_MODEL/);

  const buildSrc = readFileSync(buildPath, 'utf8');
  assert.match(buildSrc, /writeFileSync\('dist\/index\.html'/);
  assert.match(workflowText, /node build\.mjs/);
});

test('GITHUB_PAGES_SETUP.md documents Pages setup, Mode A/B, and manual dispatch', () => {
  assert(existsSync(setupGuidePath), 'Missing GITHUB_PAGES_SETUP.md');
  const doc = readFileSync(setupGuidePath, 'utf8');
  assert.match(doc, /GitHub Actions/);
  assert.match(doc, /Mode A/);
  assert.match(doc, /Mode B/);
  assert.match(doc, /OPENAI_API_KEY/);
  assert.match(doc, /OPENAI_MODEL/);
  assert.match(doc, /OPENAI_BASE_URL/);
  assert.match(doc, /workflow_dispatch/);
  assert.match(doc, /enable_fulltext/);
  assert.match(doc, /digest_limit/);
  assert.match(doc, /PLANTKIT_ALLOW_PARTIAL_DIGESTS=1/);
});
