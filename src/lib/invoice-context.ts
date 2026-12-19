import { getBillingSettings } from "@/lib/billing";
import { dbConnect } from "@/lib/db";
import { stateCodeFromName, stateName } from "@/lib/gst-states";
import { Client } from "@/models/client";
import { PLATFORM_LABELS, type Platform, type Role } from "@/types";
import type { InvoiceContext } from "@/components/invoice-dialog";

/** Shared GST invoice dialog context for a client payments or sales page. */
export async function getInvoiceContext(clientId: string, role: Role): Promise<InvoiceContext> {
  await dbConnect();
  const [billing, clientDoc] = await Promise.all([
    getBillingSettings(),
    Client.findById(clientId).select("name companyName address gstin state gstRate salesAmount productPlan platforms").lean(),
  ]);
  const plan = clientDoc?.productPlan ? clientDoc.productPlan[0] + clientDoc.productPlan.slice(1).toLowerCase() : "";
  const sold = (clientDoc?.platforms ?? []).map((p) => PLATFORM_LABELS[p as Platform]).filter(Boolean);
  return {
    canIssue: role === "ADMIN" || role === "MANAGER",
    isAdmin: role === "ADMIN",
    configError: billing.configError,
    supplierStateCode: billing.settings.stateCode,
    supplierStateName: stateName(billing.settings.stateCode),
    defaultSac: billing.settings.defaultSacCode,
    client: {
      name: clientDoc?.name || "",
      companyName: clientDoc?.companyName || "",
      address: clientDoc?.address || "",
      gstin: clientDoc?.gstin || "",
      stateCode: stateCodeFromName(clientDoc?.state) || "",
      salesAmount: Number(clientDoc?.salesAmount ?? 0),
      gstRate: typeof clientDoc?.gstRate === "number" ? clientDoc.gstRate : null,
      serviceLabel: `After-sales account management services${plan ? ` - ${plan} plan` : ""}${sold.length ? ` (${sold.join(", ")})` : ""}`,
    },
  };
}
