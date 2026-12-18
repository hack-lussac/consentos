import { DsrRequestType, Errors, FulfillmentStatus } from './types.js';

export interface ChecklistItem {
  key: string;
  label: string;
  required: boolean;
  done: boolean;
  doneById?: string | null;
  doneAt?: string | null;
  note?: string | null;
}

type Template = Array<Pick<ChecklistItem, 'key' | 'label' | 'required'>>;

const COMMON_END: Template = [
  { key: 'response_drafted', label: 'Draft the response to the data subject', required: true },
];

export const CHECKLIST_TEMPLATES: Record<DsrRequestType, Template> = {
  ACCESS: [
    { key: 'scope_confirmed', label: 'Confirm the scope of data requested', required: true },
    { key: 'data_compiled', label: 'Compile personal data from every system with results', required: true },
    { key: 'third_party_redacted', label: 'Redact other people’s data and privileged content', required: true },
    { key: 'processing_info', label: 'Include purposes, recipients, retention and sources', required: true },
    { key: 'export_prepared', label: 'Upload the access package as a subject deliverable', required: true },
    ...COMMON_END,
  ],
  DATA_PORTABILITY: [
    { key: 'scope_confirmed', label: 'Confirm data provided by the subject and in scope', required: true },
    { key: 'structured_export', label: 'Produce a structured, machine-readable export (e.g. JSON/CSV)', required: true },
    { key: 'third_party_redacted', label: 'Remove other people’s data', required: true },
    { key: 'export_prepared', label: 'Upload the export as a subject deliverable', required: true },
    ...COMMON_END,
  ],
  RECTIFICATION: [
    { key: 'correction_validated', label: 'Validate the requested correction', required: true },
    { key: 'systems_updated', label: 'Update the record in each affected system', required: true },
    { key: 'recipients_informed', label: 'Inform recipients of the correction where required', required: false },
    ...COMMON_END,
  ],
  ERASURE: [
    { key: 'exceptions_assessed', label: 'Assess retention obligations and legal exceptions', required: true },
    { key: 'deletion_executed', label: 'Execute deletion in each system with results', required: true },
    { key: 'backups_addressed', label: 'Record how backups and archives are handled', required: true },
    { key: 'processors_notified', label: 'Notify processors and recipients', required: false },
    { key: 'deletion_confirmed', label: 'Confirm deletion (separate confirmation step)', required: true },
    ...COMMON_END,
  ],
  RESTRICTION: [
    { key: 'restriction_scope', label: 'Define which processing is restricted', required: true },
    { key: 'restriction_applied', label: 'Apply the restriction flag in each affected system', required: true },
    { key: 'lift_conditions', label: 'Record conditions for lifting the restriction', required: false },
    ...COMMON_END,
  ],
  OBJECTION: [
    { key: 'grounds_recorded', label: 'Record the grounds of the objection', required: true },
    { key: 'balancing_assessed', label: 'Assess legitimate grounds versus the subject’s interests', required: true },
    { key: 'processing_stopped', label: 'Stop processing, or document compelling grounds to continue', required: true },
    ...COMMON_END,
  ],
  // DPDP Act section 14: a person may name someone to exercise their rights if they die or can no longer act for themselves.
  NOMINATION: [
    { key: 'nominee_recorded', label: 'Record the nominee’s name, relationship and contact details', required: true },
    { key: 'conditions_explained', label: 'Tell the person the nominee can act only on their death or incapacity (section 14)', required: true },
    { key: 'nomination_filed', label: 'File the nomination against the person’s records so it can be found later', required: true },
    ...COMMON_END,
  ],
  GRIEVANCE: [
    { key: 'complaint_logged', label: 'Log the complaint and acknowledge receipt', required: true },
    { key: 'investigated', label: 'Investigate and record findings', required: true },
    { key: 'remediation', label: 'Record remediation or the reason none is needed', required: true },
    { key: 'escalation_rights', label: 'Inform the subject of further escalation options', required: false },
    ...COMMON_END,
  ],
};

export function buildChecklist(type: DsrRequestType): ChecklistItem[] {
  return CHECKLIST_TEMPLATES[type].map((t) => ({ ...t, done: false, doneById: null, doneAt: null, note: null }));
}

export function outstandingRequired(items: ChecklistItem[]): ChecklistItem[] {
  return items.filter((i) => i.required && !i.done);
}

/** Items that can only be ticked by the dedicated, permissioned action. */
export const PROTECTED_ITEMS: ReadonlySet<string> = new Set(['deletion_confirmed', 'export_prepared']);

export const FULFILLMENT_TRANSITIONS: Record<FulfillmentStatus, readonly FulfillmentStatus[]> = {
  NOT_STARTED: ['IN_PROGRESS', 'EXCEPTION'],
  IN_PROGRESS: ['PENDING_REVIEW', 'EXCEPTION'],
  PENDING_REVIEW: ['VERIFIED', 'IN_PROGRESS'],
  VERIFIED: ['COMPLETED', 'IN_PROGRESS'],
  EXCEPTION: ['IN_PROGRESS', 'COMPLETED'],
  COMPLETED: [],
};

export function assertFulfillmentTransition(from: FulfillmentStatus, to: FulfillmentStatus) {
  if (!FULFILLMENT_TRANSITIONS[from].includes(to)) throw Errors.invalidTransition(from, to);
}

export function assertReadyForReview(items: ChecklistItem[]) {
  const missing = outstandingRequired(items);
  if (missing.length)
    throw Errors.validation('Required checklist items are incomplete', { missing: missing.map((m) => m.key) });
}

export function assertReviewerIndependent(reviewerId: string, preparedById: string | null, sodRequired: boolean) {
  if (sodRequired && preparedById && preparedById === reviewerId)
    throw Errors.separationOfDuties('The reviewer must be a different person from the preparer');
}

export interface ErasureException {
  systemName: string;
  legalBasis: string;
  details: string;
  retainedUntil?: string | null;
}

export function validateException(e: Partial<ErasureException>): ErasureException {
  if (!e.systemName?.trim()) throw Errors.validation('systemName is required');
  if (!e.legalBasis?.trim() || e.legalBasis.trim().length < 5) throw Errors.validation('legalBasis is required');
  if (!e.details?.trim() || e.details.trim().length < 10) throw Errors.validation('details must explain the exception');
  return {
    systemName: e.systemName.trim(),
    legalBasis: e.legalBasis.trim(),
    details: e.details.trim(),
    retainedUntil: e.retainedUntil ?? null,
  };
}
