// Count all candidate lines before checking the amount, including empty or unreadable totals.
export const invoiceTotalCandidate = /^(?:#{1,6} )?Total EUR.*/gm;
export const invoiceTotalAmount = /^(?:#{1,6} )?Total EUR ([0-9]{1,9})\.([0-9]{2})$/;

/** A portable Node example. Only a trusted backend should supply origins and credentials. */
export const invoiceApplication = String.raw`// Controlled synthetic layout only. Never use this example to approve payments.
// Page coverage does not guarantee text or digit accuracy.
// Import checkInvoice in your backend. Supply one immutable event ID per invoice version.
// Reconcile a manual result before any retry, reusing the original event ID.
function hasFields(value, fields) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

function hasRequiredCoverage(converted, documentType, expectedPages) {
  const legacyFields = ["format", "text", "pages"];
  if (!hasFields(converted, legacyFields) && !hasFields(converted, [...legacyFields, "diagnostics"])) return false;
  const { format, pages, diagnostics } = converted;
  if (expectedPages !== undefined &&
      (!Number.isSafeInteger(expectedPages) || expectedPages < 1 || pages !== expectedPages)) return false;
  const isDocx = documentType === "docx";
  const isImage = documentType !== "pdf" && !isDocx;
  if (format !== (isImage ? "text" : "markdown") || typeof converted.text !== "string") return false;
  if (isDocx && pages !== null) return false;
  if (isDocx && diagnostics === undefined) return true;
  if (!hasFields(diagnostics, ["status", "page_status", "warnings"])) return false;
  const { status, page_status, warnings } = diagnostics;
  if (!Array.isArray(warnings) || warnings.length !== 0 || !Array.isArray(page_status)) return false;
  if (isDocx) return status === "not_paginated" && page_status.length === 0;
  if (status !== "complete" || !Number.isSafeInteger(pages) || pages < 1 ||
      (isImage && pages !== 1) || page_status.length !== pages) return false;
  const seen = new Set();
  let hasTextPage = false;
  for (const entry of page_status) {
    if (!hasFields(entry, ["page", "status"]) ||
        !Number.isSafeInteger(entry.page) || entry.page < 1 || entry.page > pages ||
        seen.has(entry.page) || (entry.status !== "text" && entry.status !== "blank")) return false;
    seen.add(entry.page);
    if (entry.status === "text") hasTextPage = true;
  }
  return hasTextPage;
}

export async function checkInvoice({ origin, reference, ordered, document, documentType = "docx", key, expectedPages, trigger, secret, eventId }) {
  const manual = { decision: "manual", delta: null };
  try {
    const base = new URL(origin);
    if (base.protocol !== "https:" || base.origin !== origin || !key || !/^INV-[0-9]{3}$/.test(reference) ||
        !Number.isSafeInteger(ordered) || ordered < 0 ||
        !["docx", "pdf", "png", "jpg", "jpeg"].includes(documentType)) return manual;
    async function post(path, headers, body) {
      const response = await fetch(origin + path, { method: "POST", headers, body, redirect: "error",
        credentials: "omit", signal: AbortSignal.timeout(160000) });
      if (!response.ok) throw new Error("Check service access and request status.");
      return response.json();
    }
    const form = new FormData();
    form.set("file", new Blob([document]), reference + "." + documentType);
    const tool = documentType === "docx" || documentType === "pdf" ? "doc2md" : "ocr";
    const converted = await post("/api/v1/framework/tools/" + tool + "?diagnostics=true", { "X-API-Key": key }, form);
    if (!hasRequiredCoverage(converted, documentType, expectedPages)) return manual;
    const { text } = converted;
    if (text.trim().split(/\r?\n/, 1)[0].replace(/^#{1,6} /, "") !== "Invoice " + reference ||
        text.match(/\bINV-[0-9]+\b/g)?.length !== 1) return manual;
    const [candidate, duplicate] = text.matchAll(${invoiceTotalCandidate});
    const amount = !duplicate && candidate?.[0].match(${invoiceTotalAmount});
    const delta = amount ? Number(amount[1]) * 100 + Number(amount[2]) - ordered : null;
    const decision = delta === null ? "missing" : delta ? "difference" : "match";
    if (trigger === undefined || delta === 0) return { decision, delta };
    if (!secret || !eventId || !/^[a-f0-9-]{36}$/i.test(trigger)) return manual;
    const reply = await post("/api/v1/triggers/webhook/" + trigger,
      { "Content-Type": "application/json", "X-Trigger-Secret": secret },
      JSON.stringify({ event_id: eventId, reference, delta }));
    const result = reply.result?.structured_output;
    if (reply.mode !== "sync" || reply.status !== "completed" || result?.reference !== reference ||
        result.delta !== delta || result.decision !== decision) return manual;
    return { decision, delta };
  } catch {
    return manual;
  }
}
`;
