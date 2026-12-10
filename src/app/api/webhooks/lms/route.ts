import { ingestLmsEvent, verifyLmsSignature, type LmsWebhookPayload } from "@/lib/ingest";

const EVENTS = ["client.converted", "client.rolled_back"];

export async function POST(req: Request) {
  const raw = await req.text();
  const signature = req.headers.get("x-aftersales-signature");
  if (!verifyLmsSignature(raw, signature)) {
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }

  let payload: LmsWebhookPayload;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    payload = parsed as LmsWebhookPayload;
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!payload.event || !payload.lmsLeadId || !EVENTS.includes(payload.event)) {
    return Response.json({ error: "Missing or unsupported event / lmsLeadId" }, { status: 400 });
  }
  payload.lmsLeadId = String(payload.lmsLeadId);

  try {
    const result = await ingestLmsEvent(payload, { idempotencyKey: req.headers.get("x-idempotency-key") });
    if (!result.ok) {
      // Same event is being processed right now. 503 makes lms-be retry instead of marking it synced.
      return Response.json({ error: "Event is being processed" }, { status: 503, headers: { "retry-after": "2" } });
    }
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Ingest failed";
    return Response.json({ error: message }, { status: 500 });
  }
}
