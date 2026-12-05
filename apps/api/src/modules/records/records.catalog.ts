/**
 * Ready-made content for Records & Risks: data-list templates by industry, DPIA screening and questions,
 * and plain-language labels. Operational aids, not legal advice.
 */

export type Basis = "CONSENT" | "CONTRACT" | "LEGAL_OBLIGATION" | "VITAL_INTERESTS" | "PUBLIC_TASK" | "LEGITIMATE_INTERESTS" | "OTHER";
export interface Flags { children?: boolean; sensitive?: boolean; largeScale?: boolean; profiling?: boolean; monitoring?: boolean; newTech?: boolean; crossBorder?: boolean; vulnerable?: boolean; combining?: boolean; decisions?: boolean }
export interface Vendor { name: string; role: "PROCESSOR" | "RECIPIENT"; country: string; contract: boolean }
export interface ActivityTemplate {
  key: string; name: string; purpose: string; lawfulBasis: Basis; dataSubjects: string[]; personalData: string[]; recipients: string[];
  retention: string; systems: string[]; flags?: Flags; securityMeasures?: string[];
}

export const INDUSTRIES: Record<string, { label: string; activities: ActivityTemplate[] }> = {
  ECOMMERCE: { label: "Online shop / e-commerce", activities: [
    { key: "orders", name: "Orders and delivery", purpose: "Take orders, deliver them and send order and delivery updates.", lawfulBasis: "CONTRACT", dataSubjects: ["Customers"], personalData: ["Name", "Email address", "Phone number", "Delivery address", "Order history"], recipients: ["Courier partners"], retention: "8 years after the order (tax and accounting records)", systems: ["Shop platform", "Order database"] },
    { key: "payments", name: "Payments and refunds", purpose: "Take payments, issue refunds and prevent payment fraud.", lawfulBasis: "CONTRACT", dataSubjects: ["Customers"], personalData: ["Name", "Payment card (last 4 digits) or UPI ID", "Transaction ID", "Billing address"], recipients: ["Payment gateway"], retention: "8 years (tax and accounting records)", systems: ["Payment gateway"], flags: { sensitive: true } },
    { key: "accounts", name: "Customer accounts", purpose: "Let customers sign in, save addresses and see past orders.", lawfulBasis: "CONTRACT", dataSubjects: ["Customers"], personalData: ["Name", "Email address", "Phone number", "Password (hashed)", "Saved addresses"], recipients: [], retention: "Until the account is closed; 3 years after the last login for large platforms (Third Schedule)", systems: ["Shop platform"] },
    { key: "support", name: "Customer support", purpose: "Answer questions, complaints and returns.", lawfulBasis: "CONTRACT", dataSubjects: ["Customers"], personalData: ["Name", "Email address", "Phone number", "Messages", "Order details"], recipients: ["Helpdesk provider"], retention: "2 years after the ticket is closed", systems: ["Helpdesk"] },
    { key: "marketing", name: "Marketing emails and SMS", purpose: "Send offers to people who signed up.", lawfulBasis: "CONSENT", dataSubjects: ["Subscribers"], personalData: ["Email address", "Phone number", "Name", "Purchase interests"], recipients: ["Email marketing provider"], retention: "Until the person unsubscribes, then 30 days", systems: ["Email marketing tool"] },
    { key: "analytics", name: "Website analytics", purpose: "Measure visits and improve the website.", lawfulBasis: "CONSENT", dataSubjects: ["Website visitors"], personalData: ["Device identifiers", "IP address (shortened)", "Pages visited"], recipients: ["Analytics provider"], retention: "14 months", systems: ["Analytics tool"] },
    { key: "ads", name: "Advertising and retargeting", purpose: "Show ads to people who visited the shop, and measure ad results.", lawfulBasis: "CONSENT", dataSubjects: ["Website visitors"], personalData: ["Device identifiers", "Advertising identifiers", "Pages and products viewed"], recipients: ["Ad networks"], retention: "Up to 13 months", systems: ["Ad platforms"], flags: { profiling: true, monitoring: true, crossBorder: true } },
  ] },
  EDTECH: { label: "Education / edtech", activities: [
    { key: "students", name: "Student accounts", purpose: "Create and run learning accounts for students.", lawfulBasis: "CONSENT", dataSubjects: ["Students (often children)", "Parents"], personalData: ["Name", "Age or class", "School", "Parent's email address", "Login details"], recipients: [], retention: "Until the account is closed, then 90 days", systems: ["Learning platform"], flags: { children: true, vulnerable: true } },
    { key: "progress", name: "Learning progress and reports", purpose: "Track lessons, scores and progress, and report to parents and teachers.", lawfulBasis: "CONSENT", dataSubjects: ["Students"], personalData: ["Scores", "Lesson history", "Teacher comments"], recipients: ["Schools that enrol the student"], retention: "While the student is enrolled, then 1 year", systems: ["Learning platform"], flags: { children: true, profiling: true } },
    { key: "proctoring", name: "Online exam supervision", purpose: "Supervise online tests to prevent cheating.", lawfulBasis: "CONSENT", dataSubjects: ["Students"], personalData: ["Webcam video", "Screen recordings", "Device information"], recipients: ["Proctoring provider"], retention: "30 days after results are final", systems: ["Proctoring tool"], flags: { children: true, monitoring: true, sensitive: true, newTech: true } },
    { key: "fees", name: "Fees and payments", purpose: "Collect course fees and issue receipts.", lawfulBasis: "CONTRACT", dataSubjects: ["Parents", "Students"], personalData: ["Name", "Payment details", "Invoices"], recipients: ["Payment gateway"], retention: "8 years (accounting records)", systems: ["Payment gateway"] },
  ] },
  FINTECH: { label: "Finance / lending / payments", activities: [
    { key: "kyc", name: "Customer verification (KYC)", purpose: "Verify identity as required by RBI KYC rules and prevent money laundering.", lawfulBasis: "LEGAL_OBLIGATION", dataSubjects: ["Customers"], personalData: ["Name", "Date of birth", "PAN", "Aadhaar (masked)", "Address", "Photo"], recipients: ["KYC verification provider", "Central KYC registry"], retention: "5 years after the relationship ends (PMLA)", systems: ["KYC system"], flags: { sensitive: true, largeScale: true } },
    { key: "credit", name: "Credit assessment", purpose: "Decide whether to lend and on what terms.", lawfulBasis: "CONTRACT", dataSubjects: ["Applicants"], personalData: ["Income", "Bank statements", "Credit score", "Employment details"], recipients: ["Credit bureaus"], retention: "8 years after the loan closes", systems: ["Loan management system"], flags: { sensitive: true, profiling: true, decisions: true } },
    { key: "collections", name: "Repayments and collections", purpose: "Collect repayments and contact customers who are late.", lawfulBasis: "CONTRACT", dataSubjects: ["Borrowers"], personalData: ["Name", "Phone number", "Repayment history"], recipients: ["Collection agencies"], retention: "8 years after the loan closes", systems: ["Loan management system"] },
    { key: "fraud", name: "Fraud monitoring", purpose: "Detect and stop fraudulent transactions.", lawfulBasis: "LEGAL_OBLIGATION", dataSubjects: ["Customers"], personalData: ["Transactions", "Device information", "Location"], recipients: [], retention: "5 years", systems: ["Fraud engine"], flags: { monitoring: true, profiling: true, largeScale: true, newTech: true } },
  ] },
  HEALTH: { label: "Health care", activities: [
    { key: "patients", name: "Patient records", purpose: "Provide diagnosis and treatment.", lawfulBasis: "CONTRACT", dataSubjects: ["Patients"], personalData: ["Name", "Age", "Medical history", "Prescriptions", "Test results"], recipients: ["Doctors", "Labs"], retention: "As required by medical record rules (at least 3 years)", systems: ["Hospital system"], flags: { sensitive: true, vulnerable: true } },
    { key: "appointments", name: "Appointments", purpose: "Book appointments and send reminders.", lawfulBasis: "CONTRACT", dataSubjects: ["Patients"], personalData: ["Name", "Phone number", "Appointment time", "Doctor"], recipients: ["SMS provider"], retention: "2 years", systems: ["Booking system"] },
    { key: "telemedicine", name: "Online consultations", purpose: "Consult patients by video or chat.", lawfulBasis: "CONTRACT", dataSubjects: ["Patients"], personalData: ["Video", "Chat messages", "Symptoms"], recipients: ["Video platform"], retention: "As part of the patient record", systems: ["Telemedicine app"], flags: { sensitive: true, newTech: true } },
  ] },
  SAAS: { label: "Software / SaaS (business customers)", activities: [
    { key: "customers", name: "Customer accounts", purpose: "Provide the service to business customers and their users.", lawfulBasis: "CONTRACT", dataSubjects: ["Customer users"], personalData: ["Name", "Work email", "Company", "Login details"], recipients: ["Cloud hosting"], retention: "Contract period plus 90 days", systems: ["Application database", "Cloud hosting"], flags: { crossBorder: true } },
    { key: "usage", name: "Product usage analytics", purpose: "Understand how features are used and fix problems.", lawfulBasis: "LEGITIMATE_INTERESTS", dataSubjects: ["Customer users"], personalData: ["User ID", "Feature usage", "Device information"], recipients: ["Product analytics provider"], retention: "13 months", systems: ["Product analytics"] },
    { key: "billing", name: "Billing", purpose: "Invoice customers and collect payments.", lawfulBasis: "CONTRACT", dataSubjects: ["Customer contacts"], personalData: ["Name", "Work email", "Billing address", "GSTIN"], recipients: ["Payment provider", "Accountants"], retention: "8 years (accounting records)", systems: ["Billing system"] },
    { key: "support", name: "Support tickets", purpose: "Help customers with problems.", lawfulBasis: "CONTRACT", dataSubjects: ["Customer users"], personalData: ["Name", "Work email", "Messages", "Screenshots"], recipients: ["Helpdesk provider"], retention: "2 years after closure", systems: ["Helpdesk"] },
  ] },
  HR: { label: "Your employees (any business)", activities: [
    { key: "recruitment", name: "Recruitment", purpose: "Assess job applicants.", lawfulBasis: "CONSENT", dataSubjects: ["Applicants"], personalData: ["Name", "CV", "Contact details", "Interview notes"], recipients: ["Recruitment agencies"], retention: "1 year after the hiring decision", systems: ["Hiring tool"] },
    { key: "employees", name: "Employee records and payroll", purpose: "Employ staff, pay salaries and meet labour and tax law.", lawfulBasis: "LEGAL_OBLIGATION", dataSubjects: ["Employees"], personalData: ["Name", "PAN", "Bank account", "Salary", "Address", "Emergency contact"], recipients: ["Payroll provider", "EPFO", "Income Tax Department"], retention: "8 years after employment ends", systems: ["HR system", "Payroll"], flags: { sensitive: true, vulnerable: true } },
    { key: "monitoring", name: "Attendance and device monitoring", purpose: "Record attendance and protect company devices.", lawfulBasis: "LEGITIMATE_INTERESTS", dataSubjects: ["Employees"], personalData: ["Attendance times", "Device logs", "CCTV footage"], recipients: [], retention: "CCTV 30 days; attendance 3 years", systems: ["Attendance system", "CCTV"], flags: { monitoring: true, vulnerable: true } },
  ] },
};

// ------------------------------------------------------------------------------------------- DPIA

/** Screening: high-risk signs (DPDP Act s.10 / Rule 13 for SDFs; GDPR Art. 35 and EDPB criteria as good practice). */
export const SCREENING: { key: keyof Flags; question: string; why: string }[] = [
  { key: "children", question: "Does it involve children's personal data (under 18)?", why: "Children's data needs parental consent and extra care (s.9)." },
  { key: "sensitive", question: "Health, financial, biometric, ID numbers, caste, religion, sexual life or similar data?", why: "Harm is greater if this data leaks or is misused." },
  { key: "largeScale", question: "Many people (for example more than 1 lakh) or a lot of data about each person?", why: "Scale multiplies the impact of any problem." },
  { key: "profiling", question: "Does it profile people, score them or predict behaviour?", why: "Profiling can lead to unfair treatment." },
  { key: "decisions", question: "Are automatic decisions made that affect people, such as credit, jobs, prices or access to a service?", why: "People can be refused something without a human looking." },
  { key: "monitoring", question: "Does it track or monitor people: location, behaviour online, cameras, employees?", why: "Systematic monitoring intrudes on privacy." },
  { key: "newTech", question: "Does it use new technology such as AI, face recognition or device sensors?", why: "New technology has risks that are not yet well understood." },
  { key: "combining", question: "Are data sets from different sources combined or matched?", why: "Combining reveals more than people expected to share." },
  { key: "vulnerable", question: "Are the people in a weaker position: employees, patients, elderly, people in financial difficulty?", why: "They may not feel free to refuse." },
  { key: "crossBorder", question: "Does the data leave India?", why: "Transfers can be restricted by the government (s.16)." },
];

export function screen(flags: Flags, isSdf: boolean): { result: "REQUIRED" | "RECOMMENDED" | "NOT_NEEDED"; reasons: string[] } {
  const hits = SCREENING.filter((q) => flags[q.key]);
  const reasons = hits.map((q) => q.why);
  if (isSdf) reasons.unshift("As a Significant Data Fiduciary you must do a DPIA every twelve months (s.10(2)(c), Rule 13).");
  const required = isSdf || hits.length >= 2 || !!flags.children || (!!flags.decisions && !!flags.profiling);
  return { result: required ? "REQUIRED" : hits.length === 1 ? "RECOMMENDED" : "NOT_NEEDED", reasons };
}

export interface DpiaQuestion { key: string; label: string; help: string; long?: boolean }
export const DPIA_SECTIONS: { key: string; title: string; intro: string; questions: DpiaQuestion[] }[] = [
  { key: "describe", title: "1. Describe the processing", intro: "What you do with the data, in a way someone outside your team understands.", questions: [
    { key: "nature", label: "What happens to the data, step by step?", help: "Collected how, stored where, used by whom, shared with whom, deleted when.", long: true },
    { key: "scope", label: "How many people, what data, and for how long?", help: "Rough numbers are fine.", long: true },
    { key: "context", label: "What do people expect?", help: "Their relationship with you; would they be surprised by this use?", long: true },
    { key: "purpose", label: "What is it for, and what is the benefit?", help: "For the people, for you, for others.", long: true },
  ] },
  { key: "necessity", title: "2. Is it necessary and proportionate?", intro: "Show you collect only what you need and respect people's rights.", questions: [
    { key: "basis", label: "Legal basis: consent or which legitimate use (s.7)?", help: "If consent: how is it asked and withdrawn?" },
    { key: "minimise", label: "Could you do it with less data, or without identifying people?", help: "Explain why each item is needed.", long: true },
    { key: "retention", label: "How long is the data kept and how is it deleted?", help: "Link to your retention rule." },
    { key: "notice", label: "How are people told about it?", help: "Notice, banner, app screens." },
    { key: "rights", label: "How can people access, correct or erase their data and complain?", help: "" },
    { key: "processors", label: "Which vendors process it, and do they have contracts?", help: "" },
    { key: "transfers", label: "Does any data leave India? Where and why?", help: "" },
  ] },
  { key: "consult", title: "3. Who did you ask?", intro: "Views of people who know the risks.", questions: [
    { key: "consulted", label: "Who was consulted (DPO, security, legal, the people affected)?", help: "And what did they say?", long: true },
  ] },
  { key: "risks", title: "4. Risks and how you reduce them", intro: "Each risk to people (not to the company): how likely, how serious, what you do, and what risk remains.", questions: [] },
  { key: "outcome", title: "5. Conclusion", intro: "Can the processing go ahead?", questions: [
    { key: "conclusion", label: "Conclusion and conditions", help: "For example: go ahead once encryption and the vendor contract are in place.", long: true },
    { key: "residualOk", label: "Is the remaining risk acceptable? (yes / no and why)", help: "If high risk remains, change the plan before going ahead." },
  ] },
];

export const RISK_CATEGORIES = ["DATA_BREACH", "UNLAWFUL_PROCESSING", "EXCESSIVE_COLLECTION", "RETENTION", "THIRD_PARTY", "CROSS_BORDER_TRANSFER", "ACCESS_CONTROL", "OTHER"] as const;
export type RiskCategory = (typeof RISK_CATEGORIES)[number];

export const level = (score: number) => (score >= 15 ? "HIGH" : score >= 8 ? "MEDIUM" : "LOW");
