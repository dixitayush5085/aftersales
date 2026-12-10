import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { canManageAccess } from "@/lib/rbac";
import { getBillingSettings } from "@/lib/billing";
import { BillingForm } from "@/components/billing-form";

export default async function BillingPage() {
  const session = await auth();
  if (!session?.user) return null;
  if (!(await canManageAccess(session.user.role))) redirect("/");
  const { settings, saved, configError } = await getBillingSettings();
  return (
    <div className="max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
        <p className="text-sm text-muted-foreground">
          Supplier details for GST tax invoices. Each invoice keeps a frozen copy of these at the time it is issued.
          {saved ? "" : " Nothing is saved yet, so the fields show placeholders."}
        </p>
      </div>
      <BillingForm
        initial={saved ? settings : { ...settings, legalName: "", addressLine1: "", city: "", state: "", stateCode: "" }}
        configError={configError}
      />
    </div>
  );
}
