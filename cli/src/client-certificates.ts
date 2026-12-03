import { z } from "zod";
import type { Context } from "./command.js";
import { CavelonError, ExitCode } from "./errors.js";
import { callStable } from "./invoke.js";
import { CERTIFICATES } from "./client-certificate-routes.js";

export { CERTIFICATE, CERTIFICATES } from "./client-certificate-routes.js";
export const CERTIFICATE_ADMIN = "Admin → Settings → Client certificates";

// Project every certificate read, including generic API downloads, onto public metadata.
const summary = z.object({ name: z.string(), allowed_hosts: z.array(z.string()), expires_at: z.string() });
const metadata = summary.extend({ subject: z.string(), issuer: z.string(), serial_number: z.string(), sha256_fingerprint: z.string() });
const items = z.array(summary);
const listing = z.union([z.object({ items }), items]);
export type CertificateSummary = z.infer<typeof summary>;

function publicMetadata<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new CavelonError(ExitCode.server, {
    code: "certificate_metadata_invalid", message: "The instance returned an invalid client certificate metadata response.",
  });
  return parsed.data;
}

export const certificateList = (value: unknown) => publicMetadata(listing, value);
export const certificateMetadata = (value: unknown) => publicMetadata(metadata, value);

export async function listCertificates(ctx: Context): Promise<CertificateSummary[]> {
  const result = certificateList(await callStable(ctx, "GET", CERTIFICATES, "listing client certificates"));
  return Array.isArray(result) ? result : result.items;
}

/** Only the outbound configuration slots carry an identity. Payloads and templates may use the same field name. */
export function certificateReferences(pkg: Record<string, unknown>): Array<{ name: string; pointer: string }> {
  const refs: Array<{ name: string; pointer: string }> = [];
  function add(name: unknown, pointer: string) {
    if (typeof name === "string" && name.length) refs.push({ name, pointer: `${pointer}/client_certificate` });
  }
  if (Array.isArray(pkg.tools)) pkg.tools.forEach((tool, i) => {
    if (tool?.tool_type === "webhook" || tool?.tool_type === "mcp_server") add(tool.webhook_config?.client_certificate, `/tools/${i}/webhook_config`);
  });
  const registry = pkg.registry_entities as Record<string, unknown> | undefined;
  if (Array.isArray(registry?.triggers)) registry.triggers.forEach((trigger, i) => {
    add(trigger?.config?.output?.client_certificate, `/registry_entities/triggers/${i}/config/output`);
  });
  if (Array.isArray(registry?.orchestration_nodes)) registry.orchestration_nodes.forEach((node, i) => {
    if (node?.node_type !== "output") return;
    const pointer = `/registry_entities/orchestration_nodes/${i}/config`;
    // A delivery object selects nested configuration, even when it contains no certificate.
    const delivery = node.config?.delivery;
    if (delivery && typeof delivery === "object" && !Array.isArray(delivery)) {
      add(delivery.client_certificate, `${pointer}/delivery`);
    } else {
      add(node.config?.client_certificate, pointer);
    }
  });
  return refs;
}
