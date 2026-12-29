/** Which part of the Digital Personal Data Protection Act, 2023 each screen helps with, and what stays with the company. Not legal advice. */
export type DutyStatus = "built" | "partly" | "yours";
export interface Duty {
  section: string;
  duty: string;
  status: DutyStatus;
  where: { label: string; path: string }[];
  does: string;
  yours: string;
}

export const STATUS_LABEL: Record<DutyStatus, string> = { built: "Built", partly: "Partly built", yours: "Your own step" };

export const DUTIES: Duty[] = [
  { section: "Section 5", duty: "Tell people what you collect and why", status: "built",
    where: [{ label: "Privacy notice", path: "/dpdp/notice" }],
    does: "Drafts a notice from your scans, keeps versions, and publishes it.",
    yours: "Read the draft, correct it and publish it." },
  { section: "Section 6", duty: "Ask for consent, and let people withdraw it as easily", status: "built",
    where: [{ label: "Banner", path: "/banner" }, { label: "Consent records", path: "/consent" }, { label: "QR consent", path: "/consent-qr" }],
    does: "Records every choice with a signed receipt, and a withdrawal is recorded the same way.",
    yours: "Make sure each purpose you ask about is one you really need." },
  { section: "Section 6", duty: "Work with registered Consent Managers", status: "built",
    where: [{ label: "Consent Managers", path: "/dpdp/consent-managers" }],
    does: "Accepts signed consent events from Consent Managers and sends test messages to check the link.",
    yours: "Agree the setup with each Consent Manager you use." },
  { section: "Section 8(1) and (2)", duty: "Stay responsible for the companies that process data for you", status: "partly",
    where: [{ label: "Vendors", path: "/vendors" }, { label: "Vendor risk", path: "/vendor-risk" }],
    does: "Keeps a record of each vendor, what data they get, their risk, and agreement dates.",
    yours: "Sign the written contract with each vendor." },
  { section: "Section 8(3)", duty: "Keep personal data accurate", status: "yours",
    where: [{ label: "Privacy requests", path: "/privacy" }],
    does: "Handles correction requests when people send them.",
    yours: "Keep the data in your own systems accurate and complete." },
  { section: "Section 8(5)", duty: "Protect data with reasonable security", status: "partly",
    where: [{ label: "Activity log", path: "/audit" }, { label: "Roles", path: "/roles" }, { label: "Access and domains", path: "/access" }],
    does: "Controls who can see what here, keeps a tamper-evident activity log, and records your own checks.",
    yours: "Secure your own databases, servers and staff devices." },
  { section: "Section 8(6)", duty: "Report a data breach to the Board and to affected people", status: "partly",
    where: [{ label: "Data breaches", path: "/breaches" }, { label: "Breach alerts", path: "/breach-alerts" }],
    does: "Tracks each incident, its response steps and deadlines, and prepares the reports and notices.",
    yours: "File the report with the Data Protection Board yourself. ANTIMORA does not file it for you." },
  { section: "Section 8(7)", duty: "Erase data when its purpose ends or consent is withdrawn", status: "partly",
    where: [{ label: "Keep and delete data", path: "/dpdp/retention" }, { label: "Customer systems", path: "/data-connections" }],
    does: "Holds your retention rules and finds and erases a person's data in the systems you connect.",
    yours: "Connect every system that holds personal data, and delete from the ones you have not connected." },
  { section: "Section 8(9)", duty: "Publish contact details for questions about personal data", status: "partly",
    where: [{ label: "Privacy notice", path: "/dpdp/notice" }],
    does: "The notice has a place for your contact details.",
    yours: "Name the person or role and enter working contact details." },
  { section: "Sections 8(10) and 13", duty: "Have a grievance process and answer complaints", status: "built",
    where: [{ label: "Grievances", path: "/privacy/grievances" }],
    does: "Logs each complaint, tracks its deadline and keeps the reply.",
    yours: "Have someone answer within the deadline." },
  { section: "Section 9", duty: "Get a parent's or guardian's consent for children's data", status: "partly",
    where: [{ label: "Parental consent", path: "/dpdp/guardians" }],
    does: "Sends the request to the guardian and records the answer.",
    yours: "Decide how you check that the guardian is really the parent, and do not track or target children with ads." },
  { section: "Section 10", duty: "Extra duties of a Significant Data Fiduciary", status: "yours",
    where: [{ label: "Assessments and evidence", path: "/compliance/manage" }, { label: "Audit report", path: "/audit-pack" }],
    does: "Holds assessments, evidence and audit reports you can show.",
    yours: "Appoint the India-based Data Protection Officer and the independent auditor, and run the impact assessments, if the government names you one." },
  { section: "Sections 11 and 12", duty: "Let people see, correct and erase their data", status: "built",
    where: [{ label: "Privacy requests", path: "/privacy" }, { label: "Find a person", path: "/person-report" }],
    does: "Receives each request, confirms who is asking, tracks the deadline and keeps the answer.",
    yours: "Make the decision on each request." },
  { section: "Section 14", duty: "Let people nominate someone to act for them", status: "partly",
    where: [{ label: "Privacy notice", path: "/dpdp/notice" }, { label: "Privacy requests", path: "/privacy" }],
    does: "The notice tells people they have this right, and a nomination can arrive as a request.",
    yours: "There is no nomination form yet, so you must check the nominee's authority by hand." },
  { section: "Section 16", duty: "Know where data goes outside India", status: "yours",
    where: [{ label: "Vendors", path: "/vendors" }],
    does: "Each vendor record has a country.",
    yours: "Check each transfer against the government's current list of restricted countries." },
];

export function dutyCounts(list: readonly Duty[] = DUTIES): Record<DutyStatus, number> {
  const c: Record<DutyStatus, number> = { built: 0, partly: 0, yours: 0 };
  for (const d of list) c[d.status]++;
  return c;
}
