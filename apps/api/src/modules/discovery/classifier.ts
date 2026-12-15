/**
 * Data discovery classifier: decides which columns and fields hold personal data. Pure functions, no database and no network.
 * A column is judged by its name and, when sample values are available, by the values themselves (checksums for Aadhaar and
 * card numbers, formats for PAN, GSTIN, IFSC, e-mail, phone...). Samples are only counted and masked, never kept.
 */
export type Category = "IDENTITY" | "CONTACT" | "GOVERNMENT_ID" | "FINANCIAL" | "HEALTH" | "SENSITIVE" | "LOCATION" | "ONLINE" | "CREDENTIAL" | "CHILDREN";
export type Sensitivity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type Basis = "NAME" | "VALUES" | "BOTH" | "KEYWORD";

export const CATEGORY_LABEL: Record<Category, string> = {
  IDENTITY: "Identity", CONTACT: "Contact", GOVERNMENT_ID: "Government IDs", FINANCIAL: "Financial", HEALTH: "Health", SENSITIVE: "Sensitive details",
  LOCATION: "Location", ONLINE: "Online identifiers", CREDENTIAL: "Passwords and codes", CHILDREN: "Children",
};
export const SENSITIVITY_RANK: Record<Sensitivity, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

export interface DataType {
  code: string; label: string; category: Category; sensitivity: Sensitivity;
  /** Matched against the normalised column name (lower case, words split). */
  names: RegExp[];
  /** Checks one value. Types with a checker can also be found from values alone. */
  value?: (v: string) => boolean;
  /** Values alone are not proof (a 6-digit number may be anything): a name hint is needed, or the confidence stays low. */
  weak?: boolean;
  advice: string;
}

// ------------------------------------------------------------------------------------------------ value checks
const D = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]];
const P = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]];

/** Verhoeff checksum, the one Aadhaar numbers use. */
export function verhoeff(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let c = 0;
  const rev = digits.split("").reverse();
  for (let i = 0; i < rev.length; i++) c = D[c]![P[i % 8]![Number(rev[i])]!]!;
  return c === 0;
}
export function luhn(digits: string): boolean {
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0, alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) { n *= 2; if (n > 9) n -= 9; }
    sum += n; alt = !alt;
  }
  return sum % 10 === 0;
}
const compact = (v: string) => v.replace(/[\s-]/g, "");
export const isEmail = (v: string) => /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,24}$/i.test(v.trim());
export const isAadhaar = (v: string) => { const c = compact(v); return /^[2-9]\d{11}$/.test(c) && verhoeff(c); };
export const isPan = (v: string) => /^[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]$/.test(v.trim().toUpperCase());
export const isGstin = (v: string) => /^(0[1-9]|[1-3]\d|3[0-8])[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v.trim().toUpperCase());
export const isIfsc = (v: string) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v.trim().toUpperCase());
export const isCard = (v: string) => { const c = compact(v); return /^(?:4\d{12}(?:\d{3}(?:\d{3})?)?|5[1-5]\d{14}|2[2-7]\d{14}|3[47]\d{13}|6(?:011|5\d\d|0\d\d)\d{12}|(?:60|65|81|82|508)\d{13,14})$/.test(c) && luhn(c); };
export const isPhone = (v: string) => {
  const t = v.trim();
  if (!/^[+\d][\d\s().-]{7,18}$/.test(t)) return false;
  const c = t.replace(/[\s().-]/g, "");
  if (/^(?:\+91|0091|91|0)?[6-9]\d{9}$/.test(c)) return true;
  return /^\+[1-9]\d{9,14}$/.test(c);
};
export const isPassport = (v: string) => /^[A-PR-WY][1-9]\d{6}[1-9]$/.test(compact(v).toUpperCase());
export const isVoterId = (v: string) => /^[A-Z]{3}\d{7}$/.test(compact(v).toUpperCase());
export const isDrivingLicence = (v: string) => /^[A-Z]{2}\d{2}(?:19|20)?\d{2}\d{7}$/.test(compact(v).toUpperCase());
export const isIpAddress = (v: string) => {
  const t = v.trim();
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(t);
  if (m) return m.slice(1).every((o) => Number(o) <= 255);
  return /^(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}$/i.test(t) || /^(?:[0-9a-f]{1,4}:){1,7}:(?:[0-9a-f]{1,4})?$/i.test(t);
};
const UPI_HANDLES = "ybl|oksbi|okaxis|okhdfcbank|okicici|paytm|ibl|axl|upi|apl|axisbank|sbi|hdfcbank|icici|pnb|barodampay|fbl|postbank|ikwik|freecharge|airtel|jio|yesbank|kotak|idfcbank|aubank|cnrb|unionbank|rbl|waicici|wahdfcbank|waaxis|wasbi|jupiteraxis|slc|fam|gpay";
export const isUpi = (v: string) => new RegExp(`^[a-z0-9._-]{2,}@(?:${UPI_HANDLES})$`, "i").test(v.trim());
export const isPincode = (v: string) => /^[1-9]\d{2}\s?\d{3}$/.test(v.trim());
export const isGeoPair = (v: string) => /^-?\d{1,2}\.\d{3,},\s*-?\d{1,3}\.\d{3,}$/.test(v.trim());
export const isHashedSecret = (v: string) => /^\$(?:2[abxy]?|argon2(?:id|i|d)|pbkdf2[\w-]*|scrypt|s0|1|5|6)\$/.test(v) || /^(?:pbkdf2_sha\d+|bcrypt|sha\d*|md5|argon2)\$/.test(v) || /^[a-f0-9]{64}$/i.test(v) || /^[a-f0-9]{128}$/i.test(v);

/** Years since a date written as 2008-03-01, 01/03/2008 (day first) or an ISO timestamp. Null when it is not a plausible birth date. */
export function ageOf(v: string, now = new Date()): number | null {
  const t = v.trim();
  let y: number, m: number, d: number;
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(t);
  if (r) { y = +r[1]!; m = +r[2]!; d = +r[3]!; } else {
    r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
    if (!r) return null;
    d = +r[1]!; m = +r[2]!; y = +r[3]!;
  }
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  let age = now.getUTCFullYear() - y;
  if (now.getUTCMonth() + 1 < m || (now.getUTCMonth() + 1 === m && now.getUTCDate() < d)) age--;
  return age >= 0 && age <= 120 ? age : null;
}

// ------------------------------------------------------------------------------------------------ the catalogue
/** Order matters: the first type whose name pattern matches wins, so the specific ones come first. */
export const TYPES: DataType[] = [
  { code: "AADHAAR", label: "Aadhaar number", category: "GOVERNMENT_ID", sensitivity: "CRITICAL", names: [/\b(aadhaar|aadhar|adhar|adhaar|uidai)\w*\b/, /\buid (no|num|number)\b/, /\bvid\b/], value: isAadhaar,
    advice: "Keep only the last 4 digits or a token. The Aadhaar Act restricts storing the full number." },
  { code: "PAN", label: "PAN (tax number)", category: "GOVERNMENT_ID", sensitivity: "HIGH", names: [/\bpan\b/, /\bpancard\b/, /\bpan (no|num|number|card)\b/], value: isPan,
    advice: "Limit who can read it and consider showing only the last 4 characters." },
  { code: "PASSPORT", label: "Passport number", category: "GOVERNMENT_ID", sensitivity: "HIGH", names: [/\bpassport\b/], value: isPassport, advice: "Encrypt it and limit access." },
  { code: "VOTER_ID", label: "Voter ID (EPIC)", category: "GOVERNMENT_ID", sensitivity: "HIGH", names: [/\bvoter\b/, /\bepic (no|num|number|id)\b/], value: isVoterId, advice: "Encrypt it and limit access." },
  { code: "DRIVING_LICENCE", label: "Driving licence", category: "GOVERNMENT_ID", sensitivity: "HIGH", names: [/\b(driving|driver|drivers)\s?(licen[cs]e|lic)\b/, /\bdl (no|num|number)\b/, /\bdlno\b/], value: isDrivingLicence, advice: "Encrypt it and limit access." },
  { code: "GSTIN", label: "GST number", category: "GOVERNMENT_ID", sensitivity: "MEDIUM", names: [/\bgstin\b/, /\bgst (no|num|number|id)\b/], value: isGstin, advice: "Personal data when the business is a sole proprietor." },
  { code: "UAN", label: "UAN, PF or ESIC number", category: "GOVERNMENT_ID", sensitivity: "HIGH", names: [/\buan\b/, /\bepf\w*\b/, /\besic\w*\b/, /\bpf (no|num|number)\b/], advice: "Employment records need limited access and a retention period." },
  { code: "ABHA", label: "ABHA (health ID)", category: "GOVERNMENT_ID", sensitivity: "HIGH", names: [/\babha\b/, /\bhealth id\b/, /\bayushman\b/], advice: "Health identifiers need explicit consent and tight access." },
  { code: "CVV", label: "Card security code (CVV)", category: "FINANCIAL", sensitivity: "CRITICAL", names: [/\bcvv\d?\b/, /\bcvc\d?\b/, /\bcsc\b/, /\bsecurity code\b/], advice: "Never store it, not even encrypted. Delete these values now." },
  { code: "CARD", label: "Card number", category: "FINANCIAL", sensitivity: "CRITICAL", names: [/\b(credit |debit )?card ?(no|num|number)\b/, /\bcardnumber\b/, /\bcc (no|num|number)\b/, /\bpan number\b.*\bcard\b/], value: isCard,
    advice: "Do not store full card numbers. Use your payment gateway's tokens (PCI DSS)." },
  { code: "IFSC", label: "IFSC / bank branch code", category: "FINANCIAL", sensitivity: "MEDIUM", names: [/\bifsc\b/, /\bswift\b/, /\bmicr\b/], value: isIfsc, advice: "Treat it with the account number it belongs to." },
  { code: "UPI", label: "UPI ID", category: "FINANCIAL", sensitivity: "MEDIUM", names: [/\bupi\b/, /\bvpa\b/], value: isUpi, advice: "Limit access; it points to a person's bank account." },
  { code: "BANK_ACCOUNT", label: "Bank account number", category: "FINANCIAL", sensitivity: "HIGH", names: [/\b(bank )?(account|acct|acc|a c) ?(no|num|number)\b/, /\bbank account\b/, /\biban\b/], advice: "Encrypt it and show only the last 4 digits to staff." },
  { code: "SALARY", label: "Salary or income", category: "FINANCIAL", sensitivity: "HIGH", names: [/\b(salary|salaries|ctc|income|wage|wages|remuneration|gross pay|net pay|payslip)\b/], advice: "Limit access to HR and the person themselves." },
  { code: "EMAIL", label: "Email address", category: "CONTACT", sensitivity: "MEDIUM", names: [/\be ?mail\w*\b/, /\bmail ?id\b/], value: isEmail, advice: "Know why you hold it and delete it when the purpose ends." },
  { code: "PHONE", label: "Phone number", category: "CONTACT", sensitivity: "MEDIUM", names: [/\b(phone|mobile|mob|cell|cellphone|telephone|tel|msisdn|whatsapp)\w*\b/, /\bcontact (no|num|number)\b/], value: isPhone, weak: true, advice: "Know why you hold it and delete it when the purpose ends." },
  { code: "PINCODE", label: "PIN / postal code", category: "CONTACT", sensitivity: "LOW", names: [/\b(pin ?code|postal code|post code|postcode|zip ?code|zip)\b/], value: isPincode, weak: true, advice: "Low risk alone, but identifying together with an address." },
  { code: "ADDRESS", label: "Postal address", category: "CONTACT", sensitivity: "MEDIUM", names: [/(?<!\b(?:e ?mail|ip|mac|web|url|wallet|smtp|server|host|btc|eth|from|to|reply|sender|bind|remote|client)\s)\b(address|addr|street|landmark|locality|house no|flat no|apartment)\w*\b/, /\b(billing|shipping|delivery|home|office|permanent|current|residential) (address|addr)\b/], advice: "Keep only what delivery or the law needs." },
  { code: "NAME", label: "Person's name", category: "IDENTITY", sensitivity: "MEDIUM",
    names: [/\b(first|last|middle|full|sur|given|family|display|legal|customer|user|patient|employee|candidate|guardian|parent|father|mother|spouse|nominee|applicant|student|contact|holder|beneficiary|recipient|cardholder|member|owner|author|reviewer|nick)\s?names?\b/, /\b(fname|lname|firstname|lastname|fullname|surname)\b/, /\bname of (the )?(person|customer|user|patient|student|employee)\b/],
    advice: "Know why you hold it and delete it when the purpose ends." },
  { code: "DOB", label: "Date of birth", category: "IDENTITY", sensitivity: "MEDIUM", names: [/\b(dob|bday|birthday|birth ?date|date of birth|dateofbirth|d o b|born on)\b/], weak: true, value: (v) => ageOf(v) !== null, advice: "Check whether you need the full date or only age." },
  { code: "AGE", label: "Age", category: "IDENTITY", sensitivity: "LOW", names: [/^(customer |user |patient |student |member |applicant )?age( in years| years| group)?$/], weak: true, advice: "Under-18 values need verifiable parent or guardian consent (DPDP section 9)." },
  { code: "GENDER", label: "Gender", category: "IDENTITY", sensitivity: "MEDIUM", names: [/\b(gender|sex)\b/], advice: "Collect only if you need it." },
  { code: "BIOMETRIC", label: "Biometric data", category: "IDENTITY", sensitivity: "CRITICAL", names: [/\b(fingerprint|finger print|biometric|faceprint|face (id|embedding|template|encoding|vector)|iris|retina|voiceprint|facial)\w*\b/], advice: "Biometrics need explicit consent, strong encryption and a short retention period." },
  { code: "PHOTO", label: "Photo or selfie", category: "IDENTITY", sensitivity: "MEDIUM", names: [/\b(photo|photograph|selfie|avatar|profile (pic|picture|image)|picture)\b/], advice: "Images of people are personal data; set a retention period." },
  { code: "RELIGION", label: "Religion", category: "SENSITIVE", sensitivity: "HIGH", names: [/\b(religion|faith|creed)\b/], advice: "Collect only with a clear reason and explicit consent." },
  { code: "CASTE", label: "Caste or ethnicity", category: "SENSITIVE", sensitivity: "HIGH", names: [/\b(caste|sub caste|ethnic\w*|tribe|community|category (sc|st|obc|gen))\b/], advice: "Collect only with a clear reason and explicit consent." },
  { code: "POLITICAL", label: "Political views", category: "SENSITIVE", sensitivity: "HIGH", names: [/\b(political|party affiliation|party member\w*)\b/], advice: "Collect only with a clear reason and explicit consent." },
  { code: "SEXUAL_ORIENTATION", label: "Sexual orientation", category: "SENSITIVE", sensitivity: "HIGH", names: [/\b(sexual orientation|orientation)\b/], advice: "Collect only with a clear reason and explicit consent." },
  { code: "CRIMINAL", label: "Criminal record", category: "SENSITIVE", sensitivity: "HIGH", names: [/\b(criminal|conviction|convicted|fir no|court case|arrest\w*)\b/], advice: "Allowed only where the law requires it; restrict access." },
  { code: "HEALTH", label: "Health information", category: "HEALTH", sensitivity: "CRITICAL", names: [/\b(diagnosis|diagnoses|disease|medical|medication|prescription|allerg\w*|blood (group|type)|illness|symptoms?|treatment|disability|hiv|pregnan\w*|vaccin\w*|icd ?\d*|medicine|dosage|lab results?|bmi|health (condition|record|data|history)|patient (history|record|data|notes))\b/],
    advice: "Health data needs explicit consent, encryption and tightly limited access." },
  { code: "GEO", label: "Precise location", category: "LOCATION", sensitivity: "HIGH", names: [/\b(latitude|longitude|lat|lng|lon|gps|geo ?location|geo point|coordinates)\b/], value: isGeoPair, advice: "Precise location needs consent and a short retention period." },
  { code: "IP_ADDRESS", label: "IP address", category: "ONLINE", sensitivity: "MEDIUM", names: [/\bip\b/, /\bip ?addr\w*\b/, /\b(client|user|remote|visitor|source) ip\b/, /\bx forwarded for\b/, /\bipv[46]\b/], value: isIpAddress, advice: "Keep for a short, stated time (security logs)." },
  { code: "DEVICE_ID", label: "Device or advertising ID", category: "ONLINE", sensitivity: "MEDIUM", names: [/\b(device ?id|imei|idfa|gaid|advertising id|android id|mac addr\w*|fcm token|push token|device token|client id ga|visitor id)\b/], advice: "Covered by consent when used for advertising or analytics." },
  { code: "USER_AGENT", label: "Browser details (user agent)", category: "ONLINE", sensitivity: "LOW", names: [/\buser agent\b/, /\bua string\b/], advice: "Low risk alone; keep it short-lived." },
  { code: "PASSWORD", label: "Password", category: "CREDENTIAL", sensitivity: "HIGH", names: [/\b(password|passwd|pwd|passcode)\w*\b/], advice: "Store only a salted hash (bcrypt or argon2), never the password." },
  { code: "OTP", label: "One-time code", category: "CREDENTIAL", sensitivity: "MEDIUM", names: [/\botp\b/, /\bone time (password|code)\b/, /\bverification code\b/], advice: "Delete one-time codes soon after use." },
  { code: "CHILD_INDICATOR", label: "Children's data indicator", category: "CHILDREN", sensitivity: "HIGH", names: [/\b(child|children|minor|kid|kids|pupil|guardian|ward)\b/, /\b(parent|guardian) (consent|name|email|phone)\b/, /\bschool\b/, /\bstudent\b/],
    advice: "Children's data needs verifiable parent or guardian consent and no tracking or targeted advertising (DPDP section 9)." },
];
const BY_CODE = new Map(TYPES.map((t) => [t.code, t]));
export const typeOf = (code: string) => BY_CODE.get(code);

/** Words that turn a matching name into something that is not the data itself ("email_verified", "is_phone_set"). */
const NOT_THE_DATA = /\b(verified|verification|confirmed|sent|status|count|template|subject|enabled|disabled|opt ?in|opt ?out|flag|bounce\w*|queue|domain|provider|type|format|length|valid|validated|required|visible|public|show|hide|updated|created|deleted|expires?|expiry|attempts?|limit|check|checked|regex|pattern|label|placeholder|notification|notify|preference|consent)\b/;
const LEADING_FLAG = /^(is|has|can|should|was|will|needs?|allow\w*) /;
const PERSON_TABLE = /\b(users?|customers?|patients?|employees?|contacts?|leads?|members?|students?|people|persons?|profiles?|accounts?|applicants?|candidates?|subscribers?|clients?|guardians?|parents?|donors?|visitors?)\b/;
const ID_COLUMN = /^(id|uuid|guid)$/;

/** "customerEmailAddr" and "Customer-Email_Addr" both become "customer email addr". */
export function normalizeName(raw: string): string {
  return raw.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function nameType(column: string, table = "", words: Map<string, string> = new Map()): { type: DataType; keyword: boolean } | null {
  const n = normalizeName(column);
  if (!n || ID_COLUMN.test(n)) return null;
  const tokens = new Set(n.split(" "));
  for (const [word, code] of words) {
    const w = normalizeName(word);
    if (w && (w.includes(" ") ? ` ${n} `.includes(` ${w} `) : tokens.has(w))) { const t = BY_CODE.get(code); if (t) return { type: t, keyword: true }; }
  }
  const flagged = LEADING_FLAG.test(n) || NOT_THE_DATA.test(n);
  if (n === "name" && PERSON_TABLE.test(normalizeName(table))) return { type: BY_CODE.get("NAME")!, keyword: false };
  if (flagged) return null;
  for (const t of TYPES) if (t.names.some((r) => r.test(n))) return { type: t, keyword: false };
  return null;
}

// ------------------------------------------------------------------------------------------------ masking
export function maskValue(code: string, v: string): string {
  const t = v.trim().slice(0, 120);
  if (code === "EMAIL") { const [l = "", d = ""] = t.split("@"); const tld = d.slice(d.lastIndexOf(".")); return `${l.slice(0, 1)}***@${d.slice(0, 1)}***${tld.startsWith(".") ? tld : ""}`; }
  if (code === "AADHAAR") return `XXXX XXXX ${compact(t).slice(-4)}`;
  if (code === "CARD") return `**** **** **** ${compact(t).slice(-4)}`;
  if (code === "PASSWORD" || code === "CVV" || code === "OTP") return "••••••";
  if (code === "NAME") return t.split(/\s+/).map((w) => `${w.slice(0, 1)}${"*".repeat(Math.min(Math.max(w.length - 1, 1), 6))}`).join(" ");
  if (t.length <= 4) return "*".repeat(t.length);
  return `${t.slice(0, 1)}${"*".repeat(Math.min(t.length - 3, 10))}${t.slice(-2)}`;
}

// ------------------------------------------------------------------------------------------------ embedded personal data (free text)
const EMBEDDED: { code: string; re: RegExp; ok: (m: string) => boolean }[] = [
  { code: "AADHAAR", re: /(?<!\d)[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/g, ok: isAadhaar },
  { code: "CARD", re: /(?<!\d)\d(?:[\s-]?\d){12,18}(?!\d)/g, ok: isCard },
  { code: "PAN", re: /\b[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]\b/g, ok: () => true },
  { code: "EMAIL", re: /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}/g, ok: isEmail },
  { code: "PHONE", re: /(?<![\d])(?:\+91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, ok: () => true },
];

const TEXTY = /(text|char|json|string|clob|varchar|citext|nvarchar|longtext|mediumtext|^$)/i;
const FREE_TEXT_NAME = /\b(notes?|comments?|remarks?|message|description|body|content|bio|about|details?|feedback|reason|summary|text|memo|query|address line|extra|metadata|payload|data|raw)\b/;

export interface Detection {
  code: string; label: string; category: Category; sensitivity: Sensitivity; confidence: number; basis: Basis;
  ratio: number | null; sampled: number; samples: string[]; notes: string[]; embedded: boolean; advice: string;
}
export interface ColumnInput { table: string; column: string; dataType?: string | null; values?: (string | null | undefined)[] | null }
const RISKY_PLACE = /(^|[._ -])(logs?|audit|backups?|bak|tmp|temp|old|archive[ds]?|dump|export|copy|staging|test|debug|trace|history|snapshot)([._ -]|$)/i;

export function locationNotes(location: string): string[] {
  return RISKY_PLACE.test(location) ? ["This looks like a log, backup or temporary place. Personal data here is easy to forget and often kept too long."] : [];
}

/** Classifies one column. Returns null when it does not look like personal data. */
export function classifyColumn(input: ColumnInput, words: Map<string, string> = new Map(), now = new Date()): Detection | null {
  const vals = (input.values ?? []).filter((v): v is string => typeof v === "string").map((v) => v.trim()).filter((v) => v && v.length <= 600);
  const n = vals.length;
  const byName = nameType(input.column, input.table, words);
  const notes: string[] = [];

  // Values: which type do most of the sampled values look like?
  let best: { type: DataType; matches: number; ratio: number } | null = null;
  if (n) {
    for (const t of TYPES) {
      if (!t.value) continue;
      const matches = vals.reduce((c, v) => c + (t.value!(v) ? 1 : 0), 0);
      const ratio = matches / n;
      const need = t.weak ? 0.6 : 0.3;
      if (matches >= 1 && ratio >= need && (!best || ratio > best.ratio || (ratio === best.ratio && TYPES.indexOf(t) < TYPES.indexOf(best.type)))) best = { type: t, matches, ratio };
    }
  }

  let type: DataType | null = null, basis: Basis = "NAME", confidence = 0, ratio: number | null = null, matches = 0;
  if (byName && best && byName.type.code === best.type.code) {
    type = byName.type; basis = "BOTH"; ratio = best.ratio; matches = best.matches; confidence = Math.min(99, Math.round(85 + 14 * best.ratio));
  } else if (best && (!byName || !byName.type.value || best.ratio >= 0.6) && !(best.type.weak && !byName)) {
    // Values decide. A column named "notes" that holds Aadhaar numbers is an Aadhaar column.
    type = best.type; basis = "VALUES"; ratio = best.ratio; matches = best.matches; confidence = Math.min(95, Math.round(55 + 40 * best.ratio));
    if (byName && byName.type.code !== type.code) notes.push(`The column is named like ${byName.type.label.toLowerCase()}, but the values look like ${type.label.toLowerCase()}.`);
  } else if (byName) {
    type = byName.type; basis = byName.keyword ? "KEYWORD" : "NAME";
    if (type.value && n >= 3 && !best) {
      confidence = 40;
      ratio = 0;
      notes.push(`The name suggests ${type.label.toLowerCase()}, but none of the ${n} sampled values look like it. Check it by hand.`);
    } else confidence = byName.keyword ? 80 : type.value ? 72 : 68;
  }

  // Free text: personal data hiding inside notes and comments.
  let embedded = false, embeddedType: DataType | null = null;
  if (!type && n && (TEXTY.test(input.dataType ?? "") || FREE_TEXT_NAME.test(normalizeName(input.column)))) {
    const counts = new Map<string, number>();
    for (const v of vals) {
      const seen = new Set<string>();
      for (const e of EMBEDDED) {
        if (seen.has(e.code)) continue;
        const found = v.match(e.re);
        if (found?.some((m) => e.ok(m))) { seen.add(e.code); counts.set(e.code, (counts.get(e.code) ?? 0) + 1); }
      }
    }
    const top = [...counts.entries()].sort((a, b) => EMBEDDED.findIndex((e) => e.code === a[0]) - EMBEDDED.findIndex((e) => e.code === b[0]))[0];
    if (top) {
      embeddedType = BY_CODE.get(top[0])!; embedded = true;
      type = embeddedType; basis = "VALUES"; ratio = top[1] / n; matches = top[1]; confidence = Math.min(90, 55 + top[1] * 5);
      const others = [...counts.keys()].filter((c) => c !== top[0]).map((c) => BY_CODE.get(c)!.label.toLowerCase());
      notes.push(`Found inside free text in ${top[1]} of ${n} sampled rows. People type personal details into notes and comments.${others.length ? ` Also found: ${others.join(", ")}.` : ""}`);
    }
  }
  if (!type) return null;

  // Samples are shown masked, and not at all for health, biometric and other sensitive details.
  let samples: string[] = [];
  if (!(type.category === "HEALTH" || type.category === "SENSITIVE" || type.code === "BIOMETRIC")) {
    if (embedded) {
      const e = EMBEDDED.find((x) => x.code === type!.code)!;
      samples = [...new Set(vals.flatMap((v) => (v.match(e.re) ?? []).filter(e.ok)))].slice(0, 3).map((m) => maskValue(type!.code, m));
    } else samples = [...new Set(vals.filter((v) => (type!.value ? type!.value(v) : true)).slice(0, 12))].slice(0, 3).map((v) => maskValue(type!.code, v));
  }
  let sensitivity = type.sensitivity;

  // Things worth acting on.
  if (type.code === "AADHAAR" && matches > 0 && !embedded) {
    const full = vals.filter((v) => isAadhaar(v)).length;
    if (full) notes.push(`${full} sampled value${full === 1 ? " is a" : "s are"} full 12-digit Aadhaar number${full === 1 ? "" : "s"}. Mask all but the last 4 digits, or store a token.`);
  }
  if (type.code === "CARD" && matches > 0) notes.push("Full card numbers are stored. Use your payment gateway's tokens instead (PCI DSS).");
  if (type.code === "CVV" && n && vals.some((v) => /^\d{3,4}$/.test(v))) notes.push("Security codes are stored. They must never be kept after payment. Delete them now.");
  if (type.code === "PASSWORD") {
    if (n) {
      const plain = vals.filter((v) => !isHashedSecret(v)).length;
      if (plain === 0) { sensitivity = "LOW"; notes.push("The sampled values look hashed. Good."); }
      else { sensitivity = "CRITICAL"; notes.push(`${plain} of ${n} sampled values do not look hashed. Passwords may be stored in plain text. Hash them with bcrypt or argon2 now.`); }
    } else notes.push("Values were not read. Check that these are salted hashes, never plain passwords.");
  }
  if (type.code === "DOB" || type.code === "AGE") {
    const ages = vals.map((v) => (type!.code === "AGE" && /^\d{1,3}$/.test(v) ? Number(v) : ageOf(v, now))).filter((a): a is number => a !== null);
    const minors = ages.filter((a) => a < 18).length;
    if (minors) { sensitivity = "HIGH"; notes.push(`${minors} of ${ages.length} sampled people are under 18. DPDP section 9 needs a parent or guardian's verifiable consent, and bars tracking and targeted ads.`); }
  }
  if (type.code === "CHILD_INDICATOR") notes.push("This table may hold children's data. Check whether a parent or guardian agreed.");
  if (type.advice && !notes.some((x) => x === type!.advice)) notes.push(type.advice);
  notes.push(...locationNotes(input.table));

  return {
    code: type.code, label: type.label, category: type.category, sensitivity, confidence, basis,
    ratio: ratio === null ? null : Math.round(ratio * 1000) / 1000, sampled: n, samples, notes: [...new Set(notes)], embedded, advice: type.advice,
  };
}

export interface FoundColumn extends Detection { location: string; column: string; dataType: string | null; rowEstimate: number | null }

/** Classifies many columns and keeps one finding for each column that looks like personal data. */
export function classifyAll(columns: (ColumnInput & { rowEstimate?: number | null })[], words: Map<string, string> = new Map(), now = new Date()): FoundColumn[] {
  const out: FoundColumn[] = [];
  for (const c of columns) {
    const d = classifyColumn(c, words, now);
    if (d && d.confidence >= 40) out.push({ ...d, location: c.table, column: c.column, dataType: c.dataType ?? null, rowEstimate: c.rowEstimate ?? null });
  }
  return out;
}

/** Words used for "is this data type already in the data list?" Each type's label and common phrasing. */
export const GAP_WORDS: Record<string, string[]> = {
  EMAIL: ["email", "e-mail"], PHONE: ["phone", "mobile", "contact number", "telephone"], ADDRESS: ["address"], NAME: ["name"], DOB: ["birth", "dob", "age"], AGE: ["age", "birth"],
  GENDER: ["gender", "sex"], AADHAAR: ["aadhaar", "aadhar"], PAN: ["pan", "tax"], PASSPORT: ["passport"], VOTER_ID: ["voter"], DRIVING_LICENCE: ["driving", "licence", "license"],
  GSTIN: ["gst"], UAN: ["uan", "provident", "pf", "esic"], ABHA: ["abha", "health id"], CARD: ["card", "payment"], CVV: ["card", "payment"], IFSC: ["bank", "ifsc"], UPI: ["upi", "payment"],
  BANK_ACCOUNT: ["bank", "account number"], SALARY: ["salary", "income", "payroll"], HEALTH: ["health", "medical"], BIOMETRIC: ["biometric", "fingerprint", "face"], PHOTO: ["photo", "image", "picture"],
  RELIGION: ["religion"], CASTE: ["caste", "ethnic"], POLITICAL: ["political"], SEXUAL_ORIENTATION: ["orientation"], CRIMINAL: ["criminal"], GEO: ["location", "gps", "geo"],
  IP_ADDRESS: ["ip address", "ip "], DEVICE_ID: ["device"], USER_AGENT: ["browser", "user agent", "device"], PASSWORD: ["password", "credential", "login"], OTP: ["otp", "code"],
  PINCODE: ["pin", "postal", "address"], CHILD_INDICATOR: ["child", "minor", "student", "guardian"],
};
