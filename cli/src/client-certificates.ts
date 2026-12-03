import type { Context } from "./command.js";
import { callStable } from "./invoke.js";

export const CERTIFICATES = "/api/v1/client-certificates";
export const CERTIFICATE = `${CERTIFICATES}/{name}`;
export const CERTIFICATE_ADMIN = "Admin → Settings → Client certificates";

export interface CertificateSummary {
  name: string;
  allowed_hosts: string[];
  expires_at: string;
}

export interface CertificateMetadata extends CertificateSummary {
  subject: string;
  issuer: string;
  serial_number: string;
  sha256_fingerprint: string;
}

export async function listCertificates(ctx: Context): Promise<CertificateSummary[]> {
  const { items } = await callStable<{ items: CertificateSummary[] }>(ctx, "GET", CERTIFICATES, "listing client certificates");
  return items.map(({ name, allowed_hosts, expires_at }) => ({ name, allowed_hosts, expires_at }));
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
