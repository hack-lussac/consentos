import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export interface Tenant {
  id: string;
  name: string;
  host: string;
}

/**
 * When the app is opened on a customer's own domain (privacy.acme.com), that organization is the only one
 * shown. The API enforces the same rule; this only shapes the screens.
 */
export const useTenant = () =>
  useQuery({
    queryKey: ["tenant", window.location.hostname],
    queryFn: () =>
      api
        .get<{ organization: Tenant | null }>(`/tenant?host=${encodeURIComponent(window.location.hostname)}`)
        .then((r) => r.organization)
        .catch(() => null),
    staleTime: Infinity,
  });
