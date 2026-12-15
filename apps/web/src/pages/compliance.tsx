import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { fmtDate } from "../lib/format";

type Row = Record<string, unknown> & { id: string; name?: string; title?: string; status?: string; risk_score?: number; framework?: string };
const msg = (e: unknown) => e instanceof ApiError ? e.message : "The operation could not be completed.";

export function CompliancePage() {
  const { orgId = "" } = useParams();
  const qc = useQueryClient();
  const [tab, setTab] = useState("activities");
  const [message, setMessage] = useState("");
  const [activity, setActivity] = useState({name:"",purpose:"",lawfulBasis:"CONSENT",dataSubjects:"Customers",personalData:"Email address",recipients:"Internal teams",retention:"As per retention schedule"});
  const [risk, setRisk] = useState({title:"",description:"",category:"DATA_BREACH",likelihood:3,impact:3,treatment:"MITIGATE",mitigation:"",status:"OPEN"});
  const [assessment, setAssessment] = useState({name:"",framework:"DPDP_INDIA",scope:"",status:"DRAFT"});
  const [dpia, setDpia] = useState({title:"",description:"",necessity:"",proportionality:"",status:"DRAFT"});
  const [evidence, setEvidence] = useState({title:"",description:"",evidenceType:"DOCUMENT_REFERENCE",externalReference:"",sha256:"",entityType:"",entityId:"",expiresOn:""});
  const [frameworkFilter, setFrameworkFilter] = useState("DPDP_INDIA");
  const [selectedAssessment, setSelectedAssessment] = useState("");
  const [controlCode, setControlCode] = useState("");
  const [controlStatus, setControlStatus] = useState("NOT_ASSESSED");
  const [controlNotes, setControlNotes] = useState("");
  const base = `/organizations/${orgId}/compliance`;
  const query = useQuery({queryKey:["compliance",orgId,tab],queryFn:()=>api.get<{data:Row[]}>(`${base}/${tab}`).then(r=>r.data),enabled:Boolean(orgId)});
  const assessmentRows = useQuery({queryKey:["compliance",orgId,"assessments"],queryFn:()=>api.get<{data:Row[]}>(`${base}/assessments`).then(r=>r.data),enabled:Boolean(orgId)});
  const frameworkRows = useQuery({queryKey:["compliance-framework-controls",orgId,frameworkFilter],queryFn:()=>api.get<{data:Row[]}>(`${base}/framework-controls?framework=${frameworkFilter}`).then(r=>r.data),enabled:Boolean(orgId)});
  const dueRows = useQuery({queryKey:["compliance-due",orgId],queryFn:()=>api.get<{data:Row[]}>(`${base}/due-items`).then(r=>r.data),enabled:Boolean(orgId)});
  const evidenceRows = useQuery({queryKey:["compliance-evidence",orgId],queryFn:()=>api.get<{data:Row[]}>(`${base}/evidence`).then(r=>r.data),enabled:Boolean(orgId)});
  const refresh = async () => { await qc.invalidateQueries({queryKey:["compliance",orgId]}); };
  const create = useMutation({
    mutationFn: async () => {
      if (tab === "activities") return api.post(`${base}/activities`, {...activity,dataSubjects:activity.dataSubjects.split(",").map(x=>x.trim()).filter(Boolean),personalData:activity.personalData.split(",").map(x=>x.trim()).filter(Boolean),recipients:activity.recipients.split(",").map(x=>x.trim()).filter(Boolean),securityMeasures:["Access controls","Encryption in transit and at rest"]});
      if (tab === "risks") return api.post(`${base}/risks`, risk);
      if (tab === "assessments") return api.post(`${base}/assessments`, assessment);
      return api.post(`${base}/dpias`, dpia);
    },
    onSuccess: async()=>{setMessage("Record created successfully.");await refresh();},
    onError:e=>setMessage(msg(e))
  });
  const registerEvidence = useMutation({
    mutationFn:()=>api.post(`${base}/evidence`,{...(({expiresOn:_x,...rest})=>rest)(evidence),expiresAt:evidence.expiresOn?new Date(`${evidence.expiresOn}T23:59:59`).toISOString():null,externalReference:evidence.externalReference||null,sha256:evidence.sha256||null,entityType:evidence.entityType||null,entityId:evidence.entityId||null}),
    onSuccess:async()=>{setEvidence({title:"",description:"",evidenceType:"DOCUMENT_REFERENCE",externalReference:"",sha256:"",entityType:"",entityId:"",expiresOn:""});setMessage("Evidence reference registered.");await qc.invalidateQueries({queryKey:["compliance-evidence",orgId]});},
    onError:e=>setMessage(msg(e))
  });
  const mapControl = useMutation({
    mutationFn:()=>api.request("PUT",`${base}/assessments/${selectedAssessment}/controls`,{controlCode,status:controlStatus,notes:controlNotes}),
    onSuccess:async()=>{setMessage("Control status saved.");setControlNotes("");},
    onError:e=>setMessage(msg(e))
  });
  const decide = useMutation({
    mutationFn:(decision:"APPROVE"|"REJECT")=>api.post(`${base}/assessments/${selectedAssessment}/decision`,{decision,comment:decision==="APPROVE"?"Reviewed and approved.":"Returned for further work."}),
    onSuccess:async()=>{setMessage("Assessment decision recorded.");await qc.invalidateQueries({queryKey:["compliance",orgId]});await qc.invalidateQueries({queryKey:["compliance-due",orgId]});},
    onError:e=>setMessage(msg(e))
  });
  const title = ({activities:"Records of Processing Activities (RoPA)",dpias:"DPIA assessments",risks:"Privacy risk register",assessments:"Compliance assessments"} as Record<string,string>)[tab]!;
  const inputClass="mt-1 w-full rounded-md border border-rule bg-paper p-2 text-sm";
  const labelClass="block text-sm";
  const submitLabel = tab==="activities"?"Create processing activity":tab==="dpias"?"Create DPIA":tab==="risks"?"Create privacy risk":"Create assessment";
  const downloadExport = async () => {
    try {
      const payload = await api.get<Record<string, unknown>>(`${base}/export`);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.download = "antimora-compliance-export.json";
      anchor.click();
      URL.revokeObjectURL(href);
      setMessage("Compliance export downloaded.");
    } catch (e) { setMessage(msg(e)); }
  };
  return <div className="space-y-6">
    <header><p className="text-xs font-semibold uppercase tracking-wide text-muted">ANTIMORA / Phase 5</p><h1 className="mt-1 text-2xl font-bold">Privacy compliance automation</h1><p className="mt-2 text-sm text-muted">Maintain processing records, assess privacy impact, track risks and manage compliance assessments. Framework templates are configurable and do not certify legal compliance.</p></header>
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="Compliance modules">
      {(["activities","dpias","risks","assessments"] as const).map(t=><button key={t} role="tab" aria-selected={tab===t} onClick={()=>{setTab(t);setMessage("");}} className={`rounded-md border px-3 py-2 text-sm ${tab===t?"border-notary bg-notary/10 font-semibold text-notary":"border-rule bg-surface"}`}>{({activities:"RoPA",dpias:"DPIA",risks:"Risk register",assessments:"Assessments"} as Record<string,string>)[t]}</button>)}
    </div>
    <section className="rounded-xl border border-rule bg-surface p-5 space-y-4">
      <h2 className="font-semibold">{title}</h2>
      {tab==="activities" && <form className="grid gap-3 md:grid-cols-2" onSubmit={e=>{e.preventDefault();create.mutate();}}>
        <label className={labelClass}>Activity name<input required maxLength={180} className={inputClass} value={activity.name} onChange={e=>setActivity({...activity,name:e.target.value})}/></label>
        <label className={labelClass}>Lawful basis<select className={inputClass} value={activity.lawfulBasis} onChange={e=>setActivity({...activity,lawfulBasis:e.target.value})}>{["CONSENT","CONTRACT","LEGAL_OBLIGATION","VITAL_INTERESTS","PUBLIC_TASK","LEGITIMATE_INTERESTS","OTHER"].map(x=><option key={x}>{x}</option>)}</select></label>
        <label className={`${labelClass} md:col-span-2`}>Purpose<textarea required className={inputClass} rows={2} value={activity.purpose} onChange={e=>setActivity({...activity,purpose:e.target.value})}/></label>
        <label className={labelClass}>Data subjects (comma separated)<input className={inputClass} value={activity.dataSubjects} onChange={e=>setActivity({...activity,dataSubjects:e.target.value})}/></label>
        <label className={labelClass}>Personal data (comma separated)<input className={inputClass} value={activity.personalData} onChange={e=>setActivity({...activity,personalData:e.target.value})}/></label>
        <label className={labelClass}>Recipients (comma separated)<input className={inputClass} value={activity.recipients} onChange={e=>setActivity({...activity,recipients:e.target.value})}/></label>
        <label className={labelClass}>Retention<input className={inputClass} value={activity.retention} onChange={e=>setActivity({...activity,retention:e.target.value})}/></label>
        <div className="md:col-span-2"><button className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white" disabled={create.isPending}>{submitLabel}</button></div>
      </form>}
      {tab==="risks" && <form className="grid gap-3 md:grid-cols-2" onSubmit={e=>{e.preventDefault();create.mutate();}}>
        <label className={labelClass}>Risk title<input required className={inputClass} value={risk.title} onChange={e=>setRisk({...risk,title:e.target.value})}/></label>
        <label className={labelClass}>Category<select className={inputClass} value={risk.category} onChange={e=>setRisk({...risk,category:e.target.value})}>{["DATA_BREACH","UNLAWFUL_PROCESSING","EXCESSIVE_COLLECTION","RETENTION","THIRD_PARTY","CROSS_BORDER_TRANSFER","ACCESS_CONTROL","OTHER"].map(x=><option key={x}>{x}</option>)}</select></label>
        <label className={labelClass}>Likelihood (1–5)<input type="number" min="1" max="5" className={inputClass} value={risk.likelihood} onChange={e=>setRisk({...risk,likelihood:Number(e.target.value)})}/></label>
        <label className={labelClass}>Impact (1–5)<input type="number" min="1" max="5" className={inputClass} value={risk.impact} onChange={e=>setRisk({...risk,impact:Number(e.target.value)})}/></label>
        <label className={`${labelClass} md:col-span-2`}>Description<textarea required className={inputClass} rows={2} value={risk.description} onChange={e=>setRisk({...risk,description:e.target.value})}/></label>
        <label className={`${labelClass} md:col-span-2`}>Mitigation<textarea className={inputClass} rows={2} value={risk.mitigation} onChange={e=>setRisk({...risk,mitigation:e.target.value})}/></label>
        <div className="md:col-span-2"><button className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white" disabled={create.isPending}>{submitLabel}</button></div>
      </form>}
      {tab==="assessments" && <form className="grid gap-3 md:grid-cols-2" onSubmit={e=>{e.preventDefault();create.mutate();}}>
        <label className={labelClass}>Assessment name<input required className={inputClass} value={assessment.name} onChange={e=>setAssessment({...assessment,name:e.target.value})}/></label>
        <label className={labelClass}>Framework<select className={inputClass} value={assessment.framework} onChange={e=>setAssessment({...assessment,framework:e.target.value})}>{["DPDP_INDIA","GDPR","ISO_27701","CUSTOM"].map(x=><option key={x}>{x}</option>)}</select></label>
        <label className={`${labelClass} md:col-span-2`}>Scope<textarea required className={inputClass} rows={3} value={assessment.scope} onChange={e=>setAssessment({...assessment,scope:e.target.value})}/></label>
        <div className="md:col-span-2"><button className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white" disabled={create.isPending}>{submitLabel}</button></div>
      </form>}
      {tab==="dpias" && <form className="grid gap-3 md:grid-cols-2" onSubmit={e=>{e.preventDefault();create.mutate();}}>
        <label className={`${labelClass} md:col-span-2`}>DPIA title<input required className={inputClass} value={dpia.title} onChange={e=>setDpia({...dpia,title:e.target.value})}/></label>
        <label className={`${labelClass} md:col-span-2`}>Processing description<textarea required minLength={10} className={inputClass} rows={3} value={dpia.description} onChange={e=>setDpia({...dpia,description:e.target.value})}/></label>
        <label className={labelClass}>Necessity<textarea className={inputClass} rows={3} value={dpia.necessity} onChange={e=>setDpia({...dpia,necessity:e.target.value})}/></label>
        <label className={labelClass}>Proportionality<textarea className={inputClass} rows={3} value={dpia.proportionality} onChange={e=>setDpia({...dpia,proportionality:e.target.value})}/></label>
        <div className="md:col-span-2"><button className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white" disabled={create.isPending}>{submitLabel}</button></div>
      </form>}
      {message && <p role="status" className="rounded-md bg-paper p-3 text-sm">{message}</p>}
    </section>
    <section className="rounded-xl border border-rule bg-surface p-5 space-y-3">
      <div className="flex items-center justify-between"><h2 className="font-semibold">Register</h2><span className="text-xs text-muted">{query.data?.length ?? 0} records</span></div>
      {query.isLoading && <p className="text-sm text-muted">Loading records…</p>}
      {query.error && <p role="alert" className="text-sm text-red-700">{msg(query.error)}</p>}
      {!query.isLoading && !query.error && !query.data?.length && <p className="text-sm text-muted">No records yet. Create your first record above.</p>}
      {!!query.data?.length && <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b border-rule"><th className="py-2">Name</th><th>Status</th><th>Details</th><th>Updated</th></tr></thead><tbody>{query.data.map(row=><tr key={row.id} className="border-b border-rule/60"><td className="py-3 font-medium">{String(row.name ?? row.title ?? "Untitled")}</td><td>{String(row.status ?? "—")}</td><td>{row.risk_score!==undefined?`Risk score ${row.risk_score}/25`:String(row.framework ?? row.lawful_basis ?? "—")}</td><td>{row.updated_at?fmtDate(String(row.updated_at)):"—"}</td></tr>)}</tbody></table></div>}
    </section>
    <section className="rounded-xl border border-rule bg-surface p-5 space-y-4">
      <h2 className="font-semibold">Framework control library and assessment mapping</h2>
      <div className="grid gap-3 md:grid-cols-3">
        <label className={labelClass}>Framework<select className={inputClass} value={frameworkFilter} onChange={e=>setFrameworkFilter(e.target.value)}>{["DPDP_INDIA","GDPR","ISO_27701"].map(x=><option key={x}>{x}</option>)}</select></label>
        <label className={labelClass}>Assessment<select className={inputClass} value={selectedAssessment} onChange={e=>setSelectedAssessment(e.target.value)}><option value="">Select assessment</option>{assessmentRows.data?.map(a=><option key={a.id} value={a.id}>{String(a.name ?? a.id)}</option>)}</select></label>
        <label className={labelClass}>Control<select className={inputClass} value={controlCode} onChange={e=>setControlCode(e.target.value)}><option value="">Select control</option>{frameworkRows.data?.map(c=><option key={String(c.controlCode ?? c.control_code)} value={String(c.controlCode ?? c.control_code)}>{String(c.controlCode ?? c.control_code)} – {String(c.title)}</option>)}</select></label>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <label className={labelClass}>Implementation status<select className={inputClass} value={controlStatus} onChange={e=>setControlStatus(e.target.value)}>{["NOT_ASSESSED","NOT_APPLICABLE","NOT_IMPLEMENTED","PARTIALLY_IMPLEMENTED","IMPLEMENTED"].map(x=><option key={x}>{x}</option>)}</select></label>
        <label className={labelClass}>Assessment notes<input className={inputClass} value={controlNotes} onChange={e=>setControlNotes(e.target.value)}/></label>
      </div>
      <button disabled={!selectedAssessment||!controlCode||mapControl.isPending} onClick={()=>mapControl.mutate()} className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white">Save control mapping</button>
      <div className="space-y-2">{frameworkRows.data?.map(c=><div key={String(c.controlCode ?? c.control_code)} className="rounded-md border border-rule p-3"><p className="text-sm font-semibold">{String(c.controlCode ?? c.control_code)} · {String(c.title)}</p><p className="mt-1 text-xs text-muted">{String(c.domain)} — {String(c.guidance)}</p></div>)}</div>
      <p className="text-xs text-muted">Starter control prompts only; they are not authoritative clause mappings or legal interpretations.</p>
    </section>
    <section className="rounded-xl border border-rule bg-surface p-5 space-y-4">
      <h2 className="font-semibold">Evidence register</h2>
      <form className="grid gap-3 md:grid-cols-2" onSubmit={e=>{e.preventDefault();registerEvidence.mutate();}}>
        <label className={labelClass}>Evidence title<input required className={inputClass} value={evidence.title} onChange={e=>setEvidence({...evidence,title:e.target.value})}/></label>
        <label className={labelClass}>Evidence type<select className={inputClass} value={evidence.evidenceType} onChange={e=>setEvidence({...evidence,evidenceType:e.target.value})}>{["DOCUMENT_REFERENCE","SYSTEM_RECORD","SCREENSHOT_REFERENCE","POLICY_REFERENCE","INTERVIEW_NOTE","OTHER"].map(x=><option key={x}>{x}</option>)}</select></label>
        <label className={labelClass}>External HTTPS reference<input type="url" className={inputClass} placeholder="https://..." value={evidence.externalReference} onChange={e=>setEvidence({...evidence,externalReference:e.target.value})}/></label>
        <label className={labelClass}>SHA-256 (optional)<input pattern="[a-fA-F0-9]{64}" className={inputClass} value={evidence.sha256} onChange={e=>setEvidence({...evidence,sha256:e.target.value})}/></label>
        <label className={labelClass}>Linked record type<select className={inputClass} value={evidence.entityType} onChange={e=>setEvidence({...evidence,entityType:e.target.value,entityId:""})}><option value="">No linked record</option>{["ACTIVITY","DPIA","RISK","ASSESSMENT","FINDING"].map(x=><option key={x}>{x}</option>)}</select></label>
        <label className={labelClass}>Linked record UUID (optional)<input className={inputClass} value={evidence.entityId} onChange={e=>setEvidence({...evidence,entityId:e.target.value})}/></label>
        <label className={labelClass}>Good until (optional)<input type="date" className={inputClass} value={evidence.expiresOn} onChange={e=>setEvidence({...evidence,expiresOn:e.target.value})}/></label>
        <label className={`${labelClass} md:col-span-2`}>Description<textarea className={inputClass} rows={2} value={evidence.description} onChange={e=>setEvidence({...evidence,description:e.target.value})}/></label>
        <div className="md:col-span-2"><button disabled={registerEvidence.isPending} className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white">Register evidence reference</button></div>
      </form>
      <p className="text-xs text-muted">This registers evidence metadata and a reference; it does not upload or store document files.</p>
      <div className="space-y-2">{evidenceRows.data?.map(e=><div key={e.id} className="rounded-md border border-rule p-3 text-sm"><p className="font-semibold">{String(e.title)}</p><p className="text-xs text-muted">{String(e.evidenceType ?? e.evidence_type)} · {String(e.createdAt ?? e.created_at ?? "")}{Boolean(e.expiresAt) && <span className={`ml-2 rounded px-1.5 py-0.5 ${new Date(String(e.expiresAt)) < new Date() ? "bg-danger/10 text-danger" : "bg-caution/10 text-caution"}`}>{new Date(String(e.expiresAt)) < new Date() ? "Expired" : "Good until"} {String(e.expiresAt).slice(0,10)}</span>}</p>{Boolean(e.externalReference ?? e.external_reference) && <a className="text-notary underline" href={String(e.externalReference ?? e.external_reference)} target="_blank" rel="noreferrer">Open evidence reference</a>}</div>)}</div>
    </section>
    <section className="rounded-xl border border-rule bg-surface p-5 space-y-3">
      <h2 className="font-semibold">Assessment approvals and upcoming due items</h2>
      <label className={labelClass}>Assessment<select className={inputClass} value={selectedAssessment} onChange={e=>setSelectedAssessment(e.target.value)}><option value="">Select assessment</option>{assessmentRows.data?.map(a=><option key={a.id} value={a.id}>{String(a.name ?? a.id)} · {String(a.status)}</option>)}</select></label>
      <div className="flex flex-wrap gap-2"><button disabled={!selectedAssessment||decide.isPending} onClick={()=>decide.mutate("APPROVE")} className="rounded-md bg-notary px-3 py-2 text-sm font-semibold text-white">Approve assessment</button><button disabled={!selectedAssessment||decide.isPending} onClick={()=>decide.mutate("REJECT")} className="rounded-md border border-rule px-3 py-2 text-sm">Return for rework</button></div>
      <h3 className="pt-2 text-sm font-semibold">Due items</h3>
      {dueRows.isLoading && <p className="text-sm text-muted">Loading due items…</p>}
      {!dueRows.data?.length && !dueRows.isLoading && <p className="text-sm text-muted">No due items recorded.</p>}
      {dueRows.data?.map(d=><div key={`${d.type}-${d.id}`} className="flex flex-wrap justify-between gap-2 border-b border-rule py-2 text-sm"><span>{String(d.type)} · {String(d.title)}</span><span>{d.dueAt?fmtDate(String(d.dueAt)):"No due date"} · {String(d.status)}</span></div>)}
      <button type="button" onClick={downloadExport} className="text-sm text-notary underline">Download compliance JSON export</button>
      <p className="text-xs text-muted">Due items are displayed from stored due dates. Scheduled email reminders are not enabled in this release.</p>
    </section>
    <p className="text-xs text-muted">Compliance records are operational evidence, not legal advice or a certification. Configure applicability, deadlines and assessment criteria with qualified privacy counsel.</p>
  </div>;
}
