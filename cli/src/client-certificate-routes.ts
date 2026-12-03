import { cavelonCommand } from "./printed.js";

export const CERTIFICATES = "/api/v1/client-certificates";
export const CERTIFICATE = `${CERTIFICATES}/{name}`;

/** The resolved pathname can include the instance's base path. */
export function isCertificateMetadataPath(pathname: string): boolean {
  return pathname.endsWith(CERTIFICATES) || pathname.slice(0, pathname.lastIndexOf("/")).endsWith(CERTIFICATES);
}

const certificateErrors = new Map([
  ["client_certificate_not_found", "The named client certificate was not found in this tenant."],
  ["client_certificate_invalid", "The client certificate is invalid."],
  ["client_certificate_expired", "The client certificate has expired."],
  ["client_certificate_not_yet_valid", "The client certificate is not yet valid."],
  ["client_certificate_host_not_allowed", "The destination is outside the certificate's allowed hosts."],
  ["client_certificate_transport_unsupported", "The transport does not support a client certificate."],
  ["client_certificate_tls_failed", "Client TLS authentication failed."],
]);

/** A certificate refusal can echo input. Only a recognized code may select public text. */
export function certificateRefusalBody(status: number, body: unknown) {
  const detail = body && typeof body === "object" && "detail" in body ? body.detail : undefined;
  for (const value of [detail, body]) {
    let code = value;
    if (value && typeof value === "object") {
      if ("code" in value) code = value.code;
      else if ("error" in value) code = value.error;
    }
    if (typeof code !== "string") continue;
    const message = certificateErrors.get(code);
    if (message) return { code, message, hint: `Run \`${cavelonCommand("explain", code)}\` for the next step.` };
  }
  if (status === 403) return { hint: "Reading certificate metadata requires settings.view or tools.view in this tenant." };
  return {};
}
