/** GST state / UT codes (the first two digits of a GSTIN). */
export const GST_STATES: { code: string; name: string }[] = [
  { code: "01", name: "Jammu & Kashmir" },
  { code: "02", name: "Himachal Pradesh" },
  { code: "03", name: "Punjab" },
  { code: "04", name: "Chandigarh" },
  { code: "05", name: "Uttarakhand" },
  { code: "06", name: "Haryana" },
  { code: "07", name: "Delhi" },
  { code: "08", name: "Rajasthan" },
  { code: "09", name: "Uttar Pradesh" },
  { code: "10", name: "Bihar" },
  { code: "11", name: "Sikkim" },
  { code: "12", name: "Arunachal Pradesh" },
  { code: "13", name: "Nagaland" },
  { code: "14", name: "Manipur" },
  { code: "15", name: "Mizoram" },
  { code: "16", name: "Tripura" },
  { code: "17", name: "Meghalaya" },
  { code: "18", name: "Assam" },
  { code: "19", name: "West Bengal" },
  { code: "20", name: "Jharkhand" },
  { code: "21", name: "Odisha" },
  { code: "22", name: "Chhattisgarh" },
  { code: "23", name: "Madhya Pradesh" },
  { code: "24", name: "Gujarat" },
  { code: "26", name: "Dadra & Nagar Haveli and Daman & Diu" },
  { code: "27", name: "Maharashtra" },
  { code: "29", name: "Karnataka" },
  { code: "30", name: "Goa" },
  { code: "31", name: "Lakshadweep" },
  { code: "32", name: "Kerala" },
  { code: "33", name: "Tamil Nadu" },
  { code: "34", name: "Puducherry" },
  { code: "35", name: "Andaman & Nicobar Islands" },
  { code: "36", name: "Telangana" },
  { code: "37", name: "Andhra Pradesh" },
  { code: "38", name: "Ladakh" },
  { code: "97", name: "Other Territory" },
];

const ALIASES: Record<string, string> = {
  orissa: "Odisha",
  pondicherry: "Puducherry",
  uttaranchal: "Uttarakhand",
  "jammu and kashmir": "Jammu & Kashmir",
  "j&k": "Jammu & Kashmir",
  "new delhi": "Delhi",
  "nct of delhi": "Delhi",
  "andaman and nicobar islands": "Andaman & Nicobar Islands",
  "dadra and nagar haveli": "Dadra & Nagar Haveli and Daman & Diu",
  "daman and diu": "Dadra & Nagar Haveli and Daman & Diu",
  chattisgarh: "Chhattisgarh",
};

export function stateName(code: string | null | undefined) {
  return GST_STATES.find((s) => s.code === code)?.name ?? "";
}

/** Best-effort match of a free-text state ("telangana", "UP", "Orissa") to a GST code. "" if unknown. */
export function stateCodeFromName(name: string | null | undefined): string {
  const raw = (name || "").trim().toLowerCase();
  if (!raw) return "";
  if (/^\d{2}$/.test(raw)) return GST_STATES.some((s) => s.code === raw) ? raw : "";
  const target = (ALIASES[raw] ?? raw).toLowerCase();
  const hit = GST_STATES.find((s) => s.name.toLowerCase() === target || s.name.toLowerCase().replace(/&/g, "and") === target);
  return hit?.code ?? "";
}

const GSTIN_SHAPE = /^(\d{2})[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

function gstinCheckChar(first14: string) {
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const value = CHARSET.indexOf(first14[i]);
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARSET[(36 - (sum % 36)) % 36];
}

export function normalizeGstin(value: string | null | undefined) {
  return (value || "").replace(/\s+/g, "").toUpperCase();
}

/** 15 chars: state code, PAN, entity, "Z", checksum. Returns an error message or null when valid. */
export function gstinError(value: string | null | undefined): string | null {
  const gstin = normalizeGstin(value);
  if (gstin.length !== 15) return "GSTIN must be 15 characters";
  const match = GSTIN_SHAPE.exec(gstin);
  if (!match) return "GSTIN format is invalid";
  if (!GST_STATES.some((s) => s.code === match[1])) return "GSTIN has an unknown state code";
  if (gstinCheckChar(gstin.slice(0, 14)) !== gstin[14]) return "GSTIN checksum does not match";
  return null;
}

export const gstinState = (gstin: string | null | undefined) => normalizeGstin(gstin).slice(0, 2);
