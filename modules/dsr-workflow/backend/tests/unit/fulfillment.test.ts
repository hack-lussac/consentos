import { describe, expect, it } from 'vitest';
import { assertReadyForReview, assertReviewerIndependent, buildChecklist, CHECKLIST_TEMPLATES, validateException } from '../../src/modules/privacy/dsr-workflow/domain/fulfillment';
import { DSR_REQUEST_TYPES } from '../../src/modules/privacy/dsr-workflow/domain/types';

describe('fulfillment', () => {
  it('has a checklist for all 7 request types', () => {
    for (const t of DSR_REQUEST_TYPES) expect(CHECKLIST_TEMPLATES[t].length).toBeGreaterThan(2);
  });
  it('erasure requires separate deletion confirmation', () => {
    expect(buildChecklist('ERASURE').find((i) => i.key === 'deletion_confirmed')?.required).toBe(true);
  });
  it('blocks completion while required items are outstanding', () => {
    const items = buildChecklist('ACCESS');
    expect(() => assertReadyForReview(items)).toThrow(/incomplete/);
    items.forEach((i) => (i.done = true));
    expect(() => assertReadyForReview(items)).not.toThrow();
  });
  it('optional items do not block', () => {
    const items = buildChecklist('RECTIFICATION').map((i) => ({ ...i, done: i.required }));
    expect(() => assertReadyForReview(items)).not.toThrow();
  });
  it('reviewer must differ from preparer', () => {
    expect(() => assertReviewerIndependent('u1', 'u1', true)).toThrow();
    expect(() => assertReviewerIndependent('u2', 'u1', true)).not.toThrow();
  });
  it('exceptions need a legal basis and explanation', () => {
    expect(() => validateException({ systemName: 'Billing' })).toThrow(/legalBasis/);
    expect(validateException({ systemName: 'Billing', legalBasis: 'Tax retention law', details: 'Invoices retained for statutory period' }).systemName).toBe('Billing');
  });
});
