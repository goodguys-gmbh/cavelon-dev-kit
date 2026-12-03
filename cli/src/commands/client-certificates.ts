import { CURSOR_OPTION, intOption, LIMIT_OPTION, pageOf, positional, stringOption, type CommandSpec, type Context } from "../command.js";
import { CERTIFICATE, CERTIFICATE_ADMIN, CERTIFICATES, listCertificates, type CertificateMetadata, type CertificateSummary } from "../client-certificates.js";
import { usageError } from "../errors.js";
import { keyValues, moreHint, table } from "../format.js";
import { callStable } from "../invoke.js";
import { cavelonCommand } from "../printed.js";
import { ENV_OPTION } from "./values.js";

function warnExpiry(ctx: Context, cert: CertificateSummary) {
  const remaining = Date.parse(cert.expires_at) - ctx.io.now().getTime();
  if (remaining <= 30 * 86_400_000) {
    ctx.warn(`Client certificate "${cert.name}" ${remaining <= 0 ? "expired" : "expires"} on ${cert.expires_at}. A person rotates it in ${CERTIFICATE_ADMIN}.`);
  }
}

export const clientCertificatesList: CommandSpec = {
  name: "client-certificates list",
  summary: "List outbound mTLS certificate names, allowed hosts and expiry in this tenant.",
  description: `Requires settings.view or tools.view. Warns when a listed certificate expires within 30 days or has expired. A person manages certificates in ${CERTIFICATE_ADMIN}.`,
  readOnly: true,
  idempotent: true,
  mcpTool: "client_certificates_list",
  operations: [`GET ${CERTIFICATES}`],
  options: { limit: LIMIT_OPTION, cursor: CURSOR_OPTION, env: ENV_OPTION },
  async run(ctx, input) {
    const limit = intOption(input, "limit", { min: 1, max: 500, fallback: 50 })!;
    const page = pageOf(await listCertificates(ctx), limit, stringOption(input, "cursor"));
    for (const cert of page.items) warnExpiry(ctx, cert);
    const rows = page.items.map(cert => ({ ...cert, allowed_hosts: cert.allowed_hosts.join(", ") }));
    return { data: page, text: (table(rows, ["name", "allowed_hosts", "expires_at"]) || "No client certificates on this page.") +
      moreHint(page.next_cursor, cavelonCommand("client-certificates", "list")) };
  },
};

export const clientCertificatesGet: CommandSpec = {
  name: "client-certificates get",
  summary: "Read a client certificate's public metadata, including subject, issuer, serial number and SHA-256 fingerprint.",
  readOnly: true,
  idempotent: true,
  mcpTool: "client_certificates_get",
  operations: [`GET ${CERTIFICATE}`],
  positionals: [{ name: "name", required: true, description: "Tenant certificate name." }],
  options: { env: ENV_OPTION },
  async run(ctx, input) {
    const name = positional(input, "name")!;
    if (name === "." || name === "..") throw usageError("The certificate name must be an addressable URL path segment.");
    const cert = await callStable<CertificateMetadata>(ctx, "GET", CERTIFICATE, "reading client certificate metadata", { params: { name: [name] } });
    const { allowed_hosts, expires_at, subject, issuer, serial_number, sha256_fingerprint } = cert;
    const data = { name: cert.name, allowed_hosts, expires_at, subject, issuer, serial_number, sha256_fingerprint };
    warnExpiry(ctx, data);
    return { data, text: keyValues(Object.entries(data)) };
  },
};
