/** A portable Node example. Only a trusted backend should supply origins and credentials. */
export const invoiceApplication = String.raw`// Controlled synthetic layout only. Never use this example to approve payments.
// Import checkInvoice in your backend. Supply one immutable event ID per invoice version.
// Reconcile a manual result before any retry, reusing the original event ID.
export async function checkInvoice({ origin, reference, ordered, document, key, expectedPages, trigger, secret, eventId }) {
  const manual = { decision: "manual", delta: null };
  try {
    const base = new URL(origin);
    if (base.protocol !== "https:" || base.origin !== origin || !key || !/^INV-[0-9]{3}$/.test(reference) ||
        !Number.isSafeInteger(ordered) || ordered < 0) return manual;
    async function post(path, headers, body) {
      const response = await fetch(origin + path, { method: "POST", headers, body, redirect: "error",
        credentials: "omit", signal: AbortSignal.timeout(160000) });
      if (!response.ok) throw new Error("Check service access and request status.");
      return response.json();
    }
    const form = new FormData();
    form.set("file", new Blob([document]), reference + ".docx");
    const { text, pages } = await post("/api/v1/framework/tools/doc2md", { "X-API-Key": key }, form);
    if (expectedPages !== undefined &&
        (!Number.isSafeInteger(expectedPages) || expectedPages < 1 || pages !== expectedPages)) return manual;
    if (text.trim().split("\n", 1)[0].replace(/^#{1,6} /, "") !== "Invoice " + reference ||
        text.match(/\bINV-[0-9]+\b/g)?.length !== 1) return manual;
    const amounts = [...text.matchAll(/^Total EUR ([0-9]{1,9})\.([0-9]{2})$/gm)];
    const delta = amounts.length === 1 ? Number(amounts[0][1]) * 100 + Number(amounts[0][2]) - ordered : null;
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
