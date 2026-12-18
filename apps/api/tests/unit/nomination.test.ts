import { describe, it, expect } from 'vitest';
import { DSR_REQUEST_TYPES } from '../../src/modules/privacy/dsr-workflow/domain/types.js';
import { CHECKLIST_TEMPLATES, buildChecklist } from '../../src/modules/privacy/dsr-workflow/domain/fulfillment.js';

describe('nomination requests (DPDP s.14)', () => {
  it('is a supported workflow type', () => expect(DSR_REQUEST_TYPES).toContain('NOMINATION'));
  it('has a checklist with required steps', () => {
    expect(CHECKLIST_TEMPLATES.NOMINATION.some((i) => i.required)).toBe(true);
    expect(buildChecklist('NOMINATION').every((i) => i.done === false)).toBe(true);
  });
  it('every supported type has a checklist', () => {
    for (const t of DSR_REQUEST_TYPES) expect(CHECKLIST_TEMPLATES[t].length).toBeGreaterThan(0);
  });
});
