import { useEffect, type ReactNode } from "react";
import { Link } from "react-router-dom";

/**
 * Terms of service, privacy policy and data processing agreement.
 * Set these in the web app's environment (Vercel) so the pages carry your real details:
 *   VITE_LEGAL_ENTITY, VITE_LEGAL_ADDRESS, VITE_CONTACT_EMAIL, VITE_GRIEVANCE_OFFICER
 * These are plain-language drafts. Have a lawyer review them before you rely on them.
 */
const env = import.meta.env as Record<string, string | undefined>;
const ENTITY = env.VITE_LEGAL_ENTITY?.trim() || "ANTIMORA";
const ADDRESS = env.VITE_LEGAL_ADDRESS?.trim();
const EMAIL = env.VITE_CONTACT_EMAIL?.trim();
const OFFICER = env.VITE_GRIEVANCE_OFFICER?.trim();
const UPDATED = "15 December 2026";

type Block = { h: string; p: (string | ReactNode)[] };

function Page({ title, intro, blocks }: { title: string; intro: string; blocks: Block[] }) {
  useEffect(() => { document.title = `${title} · ANTIMORA`; }, [title]);
  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="border-b border-rule bg-surface">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-4">
          <Link to="/" className="text-lg font-bold tracking-tight">ANTI<span className="text-seal">MORA</span></Link>
          <nav aria-label="Legal" className="flex gap-4 text-sm">
            <Link className="hover:underline" to="/terms">Terms</Link>
            <Link className="hover:underline" to="/privacy-policy">Privacy</Link>
            <Link className="hover:underline" to="/dpa">DPA</Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto flex max-w-3xl flex-col gap-8 px-6 py-10">
        <div>
          <h1 className="text-display">{title}</h1>
          <p className="mt-2 text-sm text-muted">Last updated {UPDATED}</p>
          <p className="mt-4 text-base leading-7">{intro}</p>
        </div>
        {blocks.map((b, i) => (
          <section key={b.h} aria-labelledby={`l${i}`} className="flex flex-col gap-2">
            <h2 id={`l${i}`} className="text-xl font-semibold">{i + 1}. {b.h}</h2>
            {b.p.map((t, k) => <p key={k} className="text-sm leading-7">{t}</p>)}
          </section>
        ))}
        <section className="rounded-xl border border-rule bg-surface p-5 text-sm">
          <h2 className="font-semibold">Contact</h2>
          <p className="mt-1">{ENTITY}{ADDRESS ? `, ${ADDRESS}` : ""}</p>
          {EMAIL && <p>Email: <a className="font-semibold text-notary underline" href={`mailto:${EMAIL}`}>{EMAIL}</a></p>}
          {OFFICER && <p>Grievance officer: {OFFICER}</p>}
        </section>
      </main>
      <footer className="border-t border-rule py-6 text-center text-xs text-muted">ANTIMORA · Privacy and consent for India’s DPDP Act</footer>
    </div>
  );
}

export function TermsPage() {
  return (
    <Page
      title="Terms of service"
      intro={`These terms are the agreement between ${ENTITY} (“we”) and the organization or person who creates an ANTIMORA account (“you”). By creating an account or using the service you accept them.`}
      blocks={[
        { h: "What ANTIMORA is", p: ["ANTIMORA helps you collect and record consent, manage cookies, answer privacy requests and keep the records privacy laws such as India’s Digital Personal Data Protection Act, 2023 and the GDPR expect. It is a tool. It is not legal advice, and using it does not by itself make you compliant."] },
        { h: "Your account", p: ["You must give correct details and keep your password and sign-in codes safe. You are responsible for what people you invite do in your organization. Tell us straight away if you think someone else has got into your account."] },
        { h: "What you may do", p: ["Use the service for your own lawful business, on websites and with data you have the right to handle. Do not attack the service, probe it for weaknesses without our written permission, overload it, resell it without agreement, or use it to collect personal data unlawfully."] },
        { h: "Your data", p: ["You own the data you put in or collect through ANTIMORA. We process it for you only to run the service, as described in the Data Processing Agreement. You can export your records and ask us to delete your organization at any time."] },
        { h: "Plans, payment and tax", p: ["Paid plans are billed in Indian rupees. Prices on the pricing page exclude 18% GST, which is added at checkout, and you receive a GST invoice for every payment. A plan runs for the period you pay for. When a paid period ends without renewal, the organization moves to the Free plan: nothing is deleted, and limits change."] },
        { h: "Free trial", p: ["New organizations get a 14-day trial of the Growth plan without a card. When it ends the organization moves to Free unless you upgrade."] },
        { h: "Availability", p: ["We work to keep the service running and will tell you about planned maintenance when we can. Unless a written agreement says otherwise, the service is provided as available, without a guaranteed uptime."] },
        { h: "Our responsibility", p: ["We are responsible for losses caused by our own wilful misconduct or gross negligence, and for anything the law does not let us limit. Otherwise, our total liability in any twelve months is limited to the fees you paid us in those twelve months. We are not liable for indirect loss, lost profit, or fines that follow from how you use the tool or from what you publish."] },
        { h: "Ending the agreement", p: ["You can stop at any time by deleting your organization. We may suspend an account that breaks these terms or puts others at risk, and we will say why when we can. After deletion we remove your data as set out in the Data Processing Agreement."] },
        { h: "Changes and law", p: ["We may update these terms. For changes that matter we will give notice in the app or by email before they apply. These terms are governed by the laws of India and the courts at the place of our registered office have jurisdiction."] },
      ]}
    />
  );
}

export function PrivacyPolicyPage() {
  return (
    <Page
      title="Privacy policy"
      intro={`This explains what personal data ${ENTITY} collects when you use ANTIMORA itself (as a customer or as someone who visits our site), why, and your rights. It does not cover the data your own visitors give you through ANTIMORA: for that, you are the data fiduciary (controller) and we are your processor, as the Data Processing Agreement describes.`}
      blocks={[
        { h: "What we collect", p: ["Account data: your name, work email, password (stored only as a salted hash), sign-in codes and security settings. Organization data: its name, members and plan. Billing data: GSTIN, billing name and address, and payment references from our payment provider. We never see or store full card numbers.", "Technical data: IP address (shortened in our records where we can), browser type and security logs, kept so we can protect the service and investigate abuse. We use only the cookies the app needs to keep you signed in."] },
        { h: "Why we use it", p: ["To provide and secure the service, to bill you and issue GST invoices, to send messages you need (verification, receipts, security and deadline reminders), to meet legal duties, and to improve the product using aggregate usage. We do not sell personal data and do not use it for advertising."] },
        { h: "Who we share it with", p: ["Service providers that help us run ANTIMORA: hosting and database, email delivery, and payments (Razorpay). They may handle your data only for those jobs. We share data with authorities only when the law requires it."] },
        { h: "Where it is kept", p: ["Data is hosted in Singapore today, with hosting in India planned. Transfers are limited to the providers above and made as permitted by applicable law."] },
        { h: "How long we keep it", p: ["Account and organization data for as long as the account exists. Billing records for the period tax law requires, currently up to eight years. Security logs for about a year. After you delete an organization, its data is removed from live systems and then from backups as they rotate out."] },
        { h: "Your rights", p: ["Under the DPDP Act you can ask to access your data, correct or erase it, withdraw consent, nominate someone to act for you if you cannot, and complain about how it is handled. Under GDPR you also have the rights of portability, restriction and objection. Write to the contact below and we will answer within the time the law sets."] },
        { h: "Security", p: ["Data is encrypted in transit, access is limited by role, tenant data is separated at the database level, and sensitive actions are recorded in a tamper-evident log. No system is perfectly safe. If a breach affects you, we will tell you and the authorities as the law requires."] },
        { h: "Children", p: ["ANTIMORA is for businesses. It is not meant for people under 18, and we do not knowingly collect their data for our own use."] },
        { h: "Changes", p: ["We will update this page when our practices change, and say so in the app when a change is important."] },
      ]}
    />
  );
}

export function DpaPage() {
  return (
    <Page
      title="Data Processing Agreement"
      intro={`This agreement applies when ${ENTITY} (the “Processor”) handles personal data for you (the “Controller”, called the Data Fiduciary under the DPDP Act) through ANTIMORA. It forms part of the Terms of service.`}
      blocks={[
        { h: "What we process, and why", p: ["Personal data that you or your website visitors put into ANTIMORA: consent records and receipts, cookie scan results, privacy request details, vendor and records-of-processing entries, and the contact details of the people involved. We process it only to provide the service to you and only on your documented instructions, which are your use of the product and these terms."] },
        { h: "Your responsibilities", p: ["You decide why and how the data is used, you must have a lawful basis or valid consent for collecting it, and you must give people the notices the law requires. ANTIMORA helps you record and prove this; the duty stays with you."] },
        { h: "Our duties", p: ["We keep the data confidential and limit access to staff who need it. We apply the security measures in the Privacy policy and keep them current. We help you answer requests from people exercising their rights, and with breach notification, impact assessments and regulator enquiries, as far as the product and our information allow."] },
        { h: "Sub-processors", p: ["We use providers for hosting and database, email delivery and payments. We bind each of them to terms that protect the data to the same standard. We will tell you before adding or replacing a sub-processor that handles your personal data, and you may object on reasonable grounds."] },
        { h: "Breaches", p: ["If we learn of a breach of personal data we process for you, we will tell you without undue delay, in any case within 72 hours of becoming aware, with what we know about what happened, the data affected and what we are doing about it."] },
        { h: "Location and transfers", p: ["Data is hosted in Singapore today, with India hosting planned. We will not move your data to another country without telling you first."] },
        { h: "Return and deletion", p: ["While your account is active you can export your records. When the agreement ends or you delete your organization, we delete your data from live systems and let backups expire on their normal schedule, unless the law requires us to keep something, in which case we keep only that."] },
        { h: "Audits", p: ["On reasonable notice, and not more than once a year unless a breach requires it, we will give you what you reasonably need to check that we follow this agreement, such as our security summary and audit log extracts."] },
      ]}
    />
  );
}

/** Small row of links for the bottom of public pages. */
export function LegalLinks() {
  return (
    <nav aria-label="Legal" className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted">
      <Link className="hover:underline" to="/terms">Terms</Link>
      <Link className="hover:underline" to="/privacy-policy">Privacy policy</Link>
      <Link className="hover:underline" to="/dpa">Data processing agreement</Link>
    </nav>
  );
}
