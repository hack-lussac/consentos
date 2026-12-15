import { BadRequestError } from "../../common/errors.js";
import type { OrgContext } from "../permissions/index.js";
import type { DataConnectService } from "../dataconnect/dataconnect.service.js";
import type { Actor, DiscoveryService } from "./discovery.service.js";

/**
 * Everything the organization holds on one person, in one answer: counts in the scanned databases (by email and by phone)
 * and the records in connected systems (Shopify, HubSpot, Salesforce). The databases are searched by counts only;
 * connected systems return the record labels so staff can see what would be exported or erased.
 */
export class PersonReportService {
  constructor(private readonly discovery: DiscoveryService, private readonly connections: DataConnectService) {}

  async build(ctx: OrgContext, a: Actor, input: { email?: string | undefined; phone?: string | undefined }) {
    const email = input.email?.trim() ?? "";
    const phone = input.phone?.trim() ?? "";
    if (!email && !phone) throw new BadRequestError("Enter an email address or a phone number.");
    const databases: { by: "email" | "phone"; sourcesSearched: number; results: unknown[]; note: string | null }[] = [];
    if (email) databases.push({ by: "email", ...(await this.discovery.findPerson(ctx, a, email)) });
    if (phone) databases.push({ by: "phone", ...(await this.discovery.findPersonPhone(ctx, a, phone)) });
    const apps = email && a.userId ? await this.connections.lookup(ctx, { userId: a.userId, ...(a.requestId ? { requestId: a.requestId } : {}), ip: a.ip ?? null }, email) : [];
    const dbRows = databases.reduce((n, d) => n + (d.results as { places: { count: number | null }[] }[]).reduce((m, r) => m + r.places.reduce((k, p) => k + (p.count ?? 0), 0), 0), 0);
    const appRecords = apps.reduce((n, r) => n + r.records.length, 0);
    return {
      generatedAt: new Date().toISOString(),
      summary: { databaseRows: dbRows, appRecords, systemsWithData: databases.reduce((n, d) => n + (d.results as { places: { count: number | null }[] }[]).filter((r) => r.places.some((p) => (p.count ?? 0) > 0)).length, 0) + apps.filter((r) => r.records.length).length },
      databases,
      apps,
      notes: [
        ...(email ? [] : ["Connected systems (Shopify, HubSpot, Salesforce) are searched by email address only."]),
        "Databases are searched only where a scan found an email or phone column. Run a scan after adding new systems.",
      ],
    };
  }
}
