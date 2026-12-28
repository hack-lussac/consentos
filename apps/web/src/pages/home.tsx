import { zodResolver } from "@hookform/resolvers/zod";
import { createOrganizationSchema } from "@consentos/validation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router-dom";
import type { z } from "zod";
import { Button, Empty, Notice, PageHeader, Section, SelectField, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { REGION_LABEL, useMyOrgs } from "../lib/hooks";
import { Loading } from "../components/Loading";

type OrgForm = z.input<typeof createOrganizationSchema>;
const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

/** The main DPDP duties apply from 13 May 2027 (18 months after the Rules were notified on 13 November 2025). */
const DPDP_DATE = Date.UTC(2027, 4, 13);
export const dpdpDaysLeft = (now = Date.now()) => Math.ceil((DPDP_DATE - now) / 86_400_000);

export function HomePage() {
  const { data: orgs, isLoading } = useMyOrgs();
  return (
    <>
      <PageHeader title="Your organizations">
        Each organization keeps its own members, records and evidence, stored in the region you choose.
      </PageHeader>
      <div className="flex flex-col gap-10">
        {(() => {
          const d = dpdpDaysLeft();
          return (
            <Notice tone={d <= 0 ? "warning" : "info"}>
              {d > 0
                ? <>India’s DPDP duties (notice, consent, people’s rights, breach reporting) apply from <b>13 May 2027</b>: <b>{d} days</b> left.</>
                : <>India’s main DPDP duties now apply (since 13 May 2027).</>}
              {orgs && orgs[0] && <> <Link className="font-semibold underline" to={`/o/${orgs[0].id}/dpdp`}>Check your readiness</Link></>}
            </Notice>
          );
        })()}
        <Section title="Organizations">
          {isLoading ? (
            <Loading />
          ) : orgs && orgs.length > 0 ? (
            <ul className="divide-y divide-rule rounded-md border border-rule bg-surface">
              {orgs.map((o) => (
                <li key={o.id}>
                  <Link
                    to={`/o/${o.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-paper"
                  >
                    <span className="font-semibold">{o.name}</span>
                    <span className="text-sm text-muted">
                      {o.roleName} in {REGION_LABEL[o.dataRegion] ?? o.dataRegion}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="You’re not in any organization yet">
              Create one below, or ask a colleague to invite you.
            </Empty>
          )}
        </Section>
        <CreateOrganization />
      </div>
    </>
  );
}

function CreateOrganization() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<OrgForm>({
    resolver: zodResolver(createOrganizationSchema),
    defaultValues: { dataRegion: "in" },
  });
  const create = useMutation({
    mutationFn: (v: OrgForm) => api.post<{ id: string }>("/organizations", v),
    onSuccess: async (org) => {
      await qc.invalidateQueries({ queryKey: ["orgs"] });
      navigate(`/o/${org.id}/onboarding`);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) form.setError("slug", { message: err.message });
      else
        setFormError(
          err instanceof ApiError
            ? (err.field("slug") ?? err.field("name") ?? err.message)
            : "The service could not be reached.",
        );
    },
  });
  return (
    <Section
      title="Create an organization"
      description="You’ll become its Organization Admin. The data region can’t be changed later."
    >
      <form onSubmit={form.handleSubmit((v) => create.mutate(v))} className="grid max-w-xl gap-4" noValidate>
        {formError && <Notice tone="error">{formError}</Notice>}
        <TextField
          label="Name"
          {...form.register("name", {
            onChange: (e) => {
              if (!form.getFieldState("slug").isDirty) form.setValue("slug", slugify(e.target.value));
            },
          })}
          error={form.formState.errors.name?.message}
        />
        <TextField
          label="URL name"
          hint="Lowercase letters, digits and hyphens."
          {...form.register("slug")}
          error={form.formState.errors.slug?.message}
        />
        <SelectField label="Data region" {...form.register("dataRegion")}>
          <option value="in">India</option>
          <option value="eu">European Union</option>
          <option value="us">United States</option>
        </SelectField>
        <div>
          <Button type="submit" disabled={create.isPending}>
            Create organization
          </Button>
        </div>
      </form>
    </Section>
  );
}
