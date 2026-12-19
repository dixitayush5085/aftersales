/** Validate that an uploaded proof URL belongs to this client (`/api/uploads/<clientId>/<hash>.<ext>`). */
export function clientProofUrl(clientId: string, proofUrl: string | undefined) {
  const url = (proofUrl || "").trim();
  if (!url) return "";
  const prefix = `/api/uploads/${clientId}/`;
  const name = url.startsWith(prefix) ? url.slice(prefix.length) : "";
  if (!/^[a-f0-9]{32}\.(jpg|png|webp|pdf)$/.test(name)) {
    throw new Error("Proof file is not for this client");
  }
  return url;
}

/** Manual sales and payments must attach a proof file. LMS opening payments skip this. */
export function requireClientProof(clientId: string, proofUrl: string | undefined) {
  const url = clientProofUrl(clientId, proofUrl);
  if (!url) throw new Error("Payment proof is required");
  return url;
}
