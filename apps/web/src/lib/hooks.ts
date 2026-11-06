import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export interface OrgSummary {
  id: string;
  name: string;
  slug: string;
  dataRegion: string;
  role: string;
  roleName: string;
}
export interface OrgDetail {
  id: string;
  name: string;
  slug: string;
  dataRegion: string;
  status: string;
  role: string;
  permissions: string[];
}

export const useMyOrgs = () =>
  useQuery({
    queryKey: ["orgs"],
    queryFn: () => api.get<{ data: OrgSummary[] }>("/organizations").then((r) => r.data),
  });
export const useOrg = (orgId: string) =>
  useQuery({ queryKey: ["org", orgId], queryFn: () => api.get<OrgDetail>(`/organizations/${orgId}`) });

/** Permission-aware UI. Display only: the API enforces every permission itself. */
export function useCan(orgId: string) {
  const { data } = useOrg(orgId);
  const set = new Set(data?.permissions ?? []);
  return (p: string) => set.has(p);
}

export const REGION_LABEL: Record<string, string> = { in: "India", eu: "European Union", us: "United States" };
