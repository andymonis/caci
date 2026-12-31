import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The security reviews in the specs say which test covers each threat and each acceptance
// criterion. This keeps those references honest: every named test file must exist and still
// contain the test the review points at, so renaming or deleting a test breaks the build until
// the review is brought up to date. One block per spec.

const root = new URL('../../', import.meta.url);
const REFERENCE = /`((?:src|web|dev|deploy)\/[\w/.-]+\.(?:ts|mjs))` — "([^"]+)"/g;
const REFERENCE_ONCE = new RegExp(REFERENCE.source);

const SPECS = [
  { name: 'R-002', file: 'specs/R-002-user-accounts.md', minReferences: 45, minThreats: 14, criteria: 12, prefix: 'UA-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 8 },
  { name: 'R-003', file: 'specs/R-003-caci-controller.md', minReferences: 30, minThreats: 10, criteria: 10, prefix: 'CC-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 7 },
  { name: 'R-004', file: 'specs/R-004-circles.md', minReferences: 45, minThreats: 11, criteria: 12, prefix: 'CR-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 9 },
  { name: 'R-005', file: 'specs/R-005-web-app.md', minReferences: 35, minThreats: 9, criteria: 10, prefix: 'WA-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 8 },
  { name: 'R-006', file: 'specs/R-006-web-circles.md', minReferences: 60, minThreats: 9, criteria: 12, prefix: 'WC-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 8 },
  { name: 'R-007', file: 'specs/R-007-web-notes.md', minReferences: 55, minThreats: 8, criteria: 10, prefix: 'WN-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 8 },
  { name: 'R-008', file: 'specs/R-008-shared-brains.md', minReferences: 55, minThreats: 9, criteria: 10, prefix: 'WS-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 8 },
  { name: 'R-009', file: 'specs/R-009-shared-circle-brains.md', minReferences: 60, minThreats: 10, criteria: 14, prefix: 'SC-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 12 },
  { name: 'R-011', file: 'specs/R-011-status-updates.md', minReferences: 45, minThreats: 8, criteria: 12, prefix: 'ST-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 9 },
  { name: 'R-012', file: 'specs/R-012-controllable-llm.md', minReferences: 40, minThreats: 7, criteria: 12, prefix: 'CL-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 7 },
  { name: 'R-013', file: 'specs/R-013-brain-evaluation.md', minReferences: 40, minThreats: 6, criteria: 10, prefix: 'BE-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 9 },
  { name: 'R-014', file: 'specs/R-014-current-view-brain.md', minReferences: 40, minThreats: 7, criteria: 12, prefix: 'CV-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 9 },
  { name: 'R-015', file: 'specs/R-015-fact-level-brain.md', minReferences: 25, minThreats: 6, criteria: 12, prefix: 'FL-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 9 },
  { name: 'R-016', file: 'specs/R-016-user-app.md', minReferences: 60, minThreats: 11, criteria: 18, prefix: 'UP-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 11 },
  { name: 'R-017', file: 'specs/R-017-input-ledger-and-export.md', minReferences: 60, minThreats: 11, criteria: 16, prefix: 'LX-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 12 },
  { name: 'R-018', file: 'specs/R-018-focused-answers.md', minReferences: 25, minThreats: 5, criteria: 8, prefix: 'FA-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 9 },
  { name: 'R-023', file: 'specs/R-023-join-links.md', minReferences: 35, minThreats: 11, criteria: 18, prefix: 'JL-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 9 },
  { name: 'R-025', file: 'specs/R-025-verbs-and-resolution.md', minReferences: 36, minThreats: 8, criteria: 15, prefix: 'VR-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 9 },
  { name: 'R-024', file: 'specs/R-024-usage-metering.md', minReferences: 30, minThreats: 8, criteria: 12, prefix: 'UM-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 9 },
  { name: 'R-028', file: 'specs/R-028-dated-facts.md', minReferences: 25, minThreats: 8, criteria: 8, prefix: 'DF-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 8 },
  { name: 'R-030', file: 'specs/R-030-individual-visibility.md', minReferences: 45, minThreats: 11, criteria: 8, prefix: 'IV-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 9 },
  { name: 'R-029', file: 'specs/R-029-editions.md', minReferences: 40, minThreats: 10, criteria: 9, prefix: 'ED-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 9 },
  { name: 'R-027', file: 'specs/R-027-reliable-brain.md', minReferences: 25, minThreats: 9, criteria: 8, prefix: 'RB-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 8 },
  { name: 'R-022', file: 'specs/R-022-agent-access.md', minReferences: 30, minThreats: 10, criteria: 12, prefix: 'AG-AC-', criteriaHeading: '### Where each criterion is checked', minRisks: 11 },
] as const;

// R-031 is reviewed in its two halves, Y1 and Y2; its last criteria (the paid run, and `/summary`, which D30 puts off) are not tests
describe('the reviews of Y1 and Y2 in the R-031 spec', () => {
  const spec = readFileSync(new URL('specs/R-031-types.md', root), 'utf8');
  const references = [...spec.matchAll(REFERENCE)].map((m) => [m[1] as string, m[2] as string] as const);
  it('point at a good number of tests', () => {
    expect(references.length).toBeGreaterThanOrEqual(45);
  });
  it('the review of Y2 names every threat of the spec, each with a test', () => {
    const rows = (from: string, to: string): string[] => spec.slice(spec.indexOf(from), spec.indexOf(to)).split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Threat') && !/^\| (TY-|ID)/.test(l));
    const reviewed = new Map(rows('## Review of Y2', '## Residual risks').map((l) => [l.split(' | ')[0], l]));
    const threats = rows('## Threats and controls', '## Review of Y1').map((l) => l.split(' | ')[0] as string);
    expect(threats.length).toBeGreaterThanOrEqual(6);
    for (const t of threats) expect(reviewed.get(t) ?? '', t).toMatch(REFERENCE_ONCE);
  });
  it.each(['04', '05', '06', '07', '08', '10'])('TY-AC-%s is checked by a test', (id) => {
    expect(spec.slice(spec.indexOf('## Review of Y2')).split('\n').find((l) => l.startsWith(`| TY-AC-${id} |`)) ?? '').toMatch(REFERENCE_ONCE);
  });
  it.each(references)('%s still has a test called "%s"', (file, fragment) => {
    expect(readFileSync(new URL(file, root), 'utf8'), `${file} no longer has "${fragment}"`).toContain(fragment);
  });
});

for (const info of SPECS) {
  const spec = readFileSync(new URL(info.file, root), 'utf8');
  const references = [...spec.matchAll(REFERENCE)].map((m) => ({ file: m[1] as string, fragment: m[2] as string }));

  const rows = (heading: string): string[] => {
    const start = spec.indexOf(heading);
    expect(start, heading).toBeGreaterThanOrEqual(0);
    const next = spec.indexOf('\n## ', start + 3);
    const nextSub = spec.indexOf('\n### ', start + 3);
    const end = [next, nextSub].filter((n) => n > 0).sort((a, b) => a - b)[0] ?? spec.length;
    return spec
      .slice(start, end)
      .split('\n')
      .filter((line) => line.startsWith('| ') && !line.startsWith('| Threat') && !line.startsWith('| ID') && !line.startsWith('|---') && !line.startsWith('|--'));
  };

  describe(`the security review in the ${info.name} spec`, () => {
    it('points at a good number of tests', () => {
      expect(references.length).toBeGreaterThanOrEqual(info.minReferences);
    });

    it.each(references.map((r) => [r.file, r.fragment] as const))('%s still has a test called "%s"', (file, fragment) => {
      expect(existsSync(new URL(file, root)), `${file} does not exist`).toBe(true);
      expect(readFileSync(new URL(file, root), 'utf8'), `${file} no longer has "${fragment}"`).toContain(fragment);
    });

    it('every threat row names at least one covering test', () => {
      const threats = rows('## Threats and controls');
      expect(threats.length).toBeGreaterThanOrEqual(info.minThreats);
      for (const row of threats) expect([...row.matchAll(REFERENCE)].length, row.slice(0, 60)).toBeGreaterThanOrEqual(1);
    });

    it(`every acceptance criterion names at least one covering test, and all ${info.criteria} are there`, () => {
      const criteria = rows(info.criteriaHeading);
      expect(criteria.map((r) => r.split('|')[1]?.trim())).toEqual(Array.from({ length: info.criteria }, (_, i) => `${info.prefix}${String(i + 1).padStart(2, '0')}`));
      for (const row of criteria) expect([...row.matchAll(REFERENCE)].length, row.slice(0, 20)).toBeGreaterThanOrEqual(1);
    });

    it('lists its residual risks, so what is not covered is stated', () => {
      expect(spec).toContain('### Residual risks (not covered, with the reason)');
      expect(spec.match(/^\d+\. \*\*/gm)?.length).toBeGreaterThanOrEqual(info.minRisks);
    });
  });
}
