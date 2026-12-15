/**
 * Starter policies and training under the DPDP Act, 2023. They are plain drafts to edit for your own business, not legal advice:
 * have your lawyer read them before you rely on them.
 */
export interface QuizQuestion { q: string; options: string[]; correct: number; why?: string }
export interface StarterItem { kind: "POLICY" | "TRAINING"; title: string; summary: string; body: string; quiz: QuizQuestion[]; passMark: number; recurrenceMonths: number | null; dueDays: number }

export const STARTERS: StarterItem[] = [
  {
    kind: "TRAINING", title: "Privacy basics for everyone (DPDP)", summary: "Fifteen minutes on what personal data is, the rules we follow, and what to do when something goes wrong.",
    passMark: 80, recurrenceMonths: 12, dueDays: 14,
    body: `# What is personal data?
Personal data is any information about a person who can be identified from it: name, phone number, email address, address, photo, account number, IP address, purchase history. If you can tell who it is about, treat it as personal data.

# The words you will hear
- Data Principal: the person the data is about (a customer, an employee, a website visitor).
- Data Fiduciary: the organization that decides why and how the data is used. That is us.
- Data Processor: a company that handles data on our behalf, such as a payment or email provider.

# The rules we follow
- Ask first. We use personal data only for a clear purpose that the person has agreed to, or for a purpose the law allows.
- Use it only for that purpose. Do not reuse customer data for something new without checking with the privacy owner.
- Collect only what we need. If we do not need a field, we do not ask for it.
- Keep it safe. Use strong passwords, lock your screen, and never send personal data through personal email or chat apps.
- Keep it only as long as needed. When the purpose is over, data is deleted unless a law says we must keep it.
- Children (under 18): a parent or guardian must agree first. Never track or advertise to children.

# People have rights
Anyone can ask us for a summary of the data we hold about them, ask us to correct or erase it, withdraw their consent, or complain. These requests must be answered on time. If a customer, colleague or visitor asks for any of this, send it straight to the privacy owner. Do not try to handle it yourself.

# If something goes wrong
A lost laptop, an email sent to the wrong person, a shared file with the wrong access, a suspected hack: all of these can be a personal data breach. The law requires us to tell the Data Protection Board and the people affected. Tell the privacy owner the moment you notice, even if you are not sure. Reporting early is never a mistake. Hiding it is.

# Penalties are real
Failing to keep personal data safe can cost an organization up to Rs 250 crore. Most breaches begin with a small slip. Your care is our best protection.`,
    quiz: [
      { q: "Which of these is personal data?", options: ["A customer's phone number", "A public holiday calendar", "Our office address", "A blank form template"], correct: 0, why: "Anything that can identify a person, like a phone number, is personal data." },
      { q: "A customer emails asking us to delete their account data. What do you do?", options: ["Ignore it, they will forget", "Delete it yourself from the database", "Send it to the privacy owner straight away", "Reply that we never delete data"], correct: 2, why: "Requests from people have legal deadlines. The privacy owner handles them." },
      { q: "You sent a spreadsheet of customers to the wrong person by mistake. What now?", options: ["Wait and see if they notice", "Tell the privacy owner immediately", "Ask them quietly to delete it and say nothing", "Wait until Monday"], correct: 1, why: "It may be a breach. The sooner it is reported, the more can be done." },
      { q: "Can we use customers' email addresses, collected for order updates, to send them advertising?", options: ["Yes, we already have them", "Only if they agreed to that purpose", "Only on weekends", "Yes, if the ad is short"], correct: 1, why: "Data may be used only for the purpose the person agreed to." },
      { q: "Who must agree before we collect a child's (under 18) data?", options: ["The child", "A teacher", "A parent or guardian", "Nobody, if the data is small"], correct: 2, why: "The law requires verifiable consent of a parent or guardian." },
    ],
  },
  {
    kind: "POLICY", title: "Personal data handling policy", summary: "The short rules every team member agrees to follow when working with personal data.",
    passMark: 80, recurrenceMonths: 12, dueDays: 14, quiz: [],
    body: `# Purpose
This policy tells everyone who works with us how to look after personal data about our customers, visitors, staff and partners.

# What I will do
- Use personal data only for the work I am asked to do and the purposes people were told about.
- Access only the data I need for my job. I will not look up people out of curiosity.
- Keep data in approved systems. I will not copy it to personal devices, personal email, or messaging apps.
- Use a strong, unique password and two-step sign-in wherever it is offered.
- Lock my screen when I leave my desk, and keep paper records locked away.
- Share data outside the company only with the privacy owner's approval and only with vendors we have an agreement with.
- Pass every request from a person about their data (access, correction, erasure, complaint, withdrawal of consent) to the privacy owner at once.
- Report any lost device, wrong recipient, suspicious email or suspected breach to the privacy owner immediately.

# What I will not do
- Sell, share or copy personal data for any use outside my work.
- Collect more personal data than is needed.
- Keep data after it is no longer needed.
- Collect or use a child's data without the privacy owner's check.

# When I leave
I will return or delete all personal data I hold and keep what I learned about people confidential.

# Breaking this policy
Breaking this policy can lead to disciplinary action, and in serious cases legal action.`,
  },
  {
    kind: "POLICY", title: "Personal data breach response policy", summary: "What to do in the first hour when personal data may have been lost, leaked or accessed without permission.",
    passMark: 80, recurrenceMonths: 12, dueDays: 14, quiz: [],
    body: `# What counts as a breach
Any loss, theft, leak, wrong delivery, unauthorised access or change of personal data. Examples: a stolen laptop, an email with a customer list sent to the wrong address, a hacked account, a database left open to the internet.

# If you notice something
- Tell the privacy owner immediately, by phone if you can, then in writing. Do not wait to be sure.
- Write down what you saw: when, what data, how many people, how you found out.
- Do not delete anything, and do not try to fix it before speaking to the privacy owner. Evidence matters.
- Do not discuss it outside the response team.

# What the response team does
- Contains the problem: locks accounts, changes passwords, removes access, recovers what it can.
- Records the facts in the breach register: what happened, what data, how many people, what harm is likely.
- Informs the Data Protection Board of India and each affected person as the DPDP Act and Rules require, within the time they set.
- Tells affected people in plain language what happened, what they should do and who to contact.
- Reviews the cause and fixes it so it does not happen again.

# Who is who
The privacy owner leads the response. Management approves outside announcements. Nobody else speaks to the media, customers or the Board about the incident.`,
  },
];
