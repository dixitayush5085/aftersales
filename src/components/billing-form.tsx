"use client";

import { useState, useTransition, type ChangeEvent } from "react";
import { toast } from "sonner";
import { saveBillingSettings } from "@/lib/actions/invoices";
import type { BillingView } from "@/lib/billing";
import { nativeSelectClass, nativeSelectStyle } from "@/lib/form-ux";
import { GST_STATES } from "@/lib/gst-states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function BillingForm({ initial, configError }: { initial: BillingView; configError: string | null }) {
  const [v, setV] = useState<BillingView>(initial);
  const [problem, setProblem] = useState<string | null>(configError);
  const [pending, start] = useTransition();
  const set = <K extends keyof BillingView>(key: K, value: BillingView[K]) => setV((p) => ({ ...p, [key]: value }));
  const bank = (key: keyof BillingView["bankDetails"], value: string) => setV((p) => ({ ...p, bankDetails: { ...p.bankDetails, [key]: value } }));

  const field = (label: string, key: keyof BillingView, props: Record<string, unknown> = {}) => (
    <div className="space-y-1">
      <Label htmlFor={`billing-${String(key)}`}>{label}</Label>
      <Input id={`billing-${String(key)}`} value={String(v[key] ?? "")} onChange={(e) => set(key, e.target.value as never)} {...props} />
    </div>
  );

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          try {
            const res = await saveBillingSettings(v as unknown as Record<string, unknown>);
            setProblem(res.configError);
            toast.success(res.configError ? "Saved, but invoices can't be issued yet" : "Billing settings saved");
          } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not save");
          }
        });
      }}
    >
      {problem ? <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning">Not ready to issue invoices: {problem}.</p> : <p className="rounded-lg border border-success/20 bg-success-soft px-3 py-2 text-sm text-success">Supplier details are complete. Invoices can be issued.</p>}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Supplier (printed on every invoice)</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {field("Legal name (required)", "legalName")}
          {field("Trade name", "tradeName")}
          {field("GSTIN (15 characters, required)", "gstin", { maxLength: 15, onChange: (e: ChangeEvent<HTMLInputElement>) => set("gstin", e.target.value.toUpperCase()) })}
          {field("Email", "email")}
          {field("Address line 1 (required)", "addressLine1")}
          {field("Address line 2", "addressLine2")}
          {field("City", "city")}
          {field("Pincode", "pincode", { maxLength: 6 })}
          <div className="space-y-1">
            <Label htmlFor="billing-stateCode">State / state code (required)</Label>
            <select
              id="billing-stateCode"
              className={nativeSelectClass}
              style={nativeSelectStyle}
              value={v.stateCode}
              onChange={(e) => setV((p) => ({ ...p, stateCode: e.target.value, state: GST_STATES.find((s) => s.code === e.target.value)?.name ?? "" }))}
            >
              <option value="">Select state</option>
              {GST_STATES.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.code} · {s.name}
                </option>
              ))}
            </select>
          </div>
          {field("Phone", "phone")}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Invoice defaults</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          {field("Default SAC code (HSN/SAC)", "defaultSacCode", { maxLength: 8, placeholder: "998314" })}
          <div className="space-y-1">
            <Label htmlFor="billing-invoicePrefix">Invoice prefix</Label>
            <Input id="billing-invoicePrefix" value={v.invoicePrefix} onChange={(e) => set("invoicePrefix", e.target.value)} maxLength={20} />
            <p className="text-xs text-muted-foreground">{"{FY}"} becomes the financial year, e.g. INV/26-27/0001. Max 16 characters in total.</p>
          </div>
          {field("Signatory label", "signatoryLabel")}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Bank &amp; UPI</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="billing-accountName">Account name</Label><Input id="billing-accountName" value={v.bankDetails.accountName} onChange={(e) => bank("accountName", e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="billing-bankName">Bank name</Label><Input id="billing-bankName" value={v.bankDetails.bankName} onChange={(e) => bank("bankName", e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="billing-accountNumber">Account number</Label><Input id="billing-accountNumber" value={v.bankDetails.accountNumber} onChange={(e) => bank("accountNumber", e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="billing-ifsc">IFSC</Label><Input id="billing-ifsc" value={v.bankDetails.ifsc} onChange={(e) => bank("ifsc", e.target.value.toUpperCase())} maxLength={11} /></div>
          <div className="space-y-1"><Label htmlFor="billing-upiId">UPI ID</Label><Input id="billing-upiId" value={v.bankDetails.upiId} onChange={(e) => bank("upiId", e.target.value)} /></div>
        </CardContent>
      </Card>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save billing settings"}
      </Button>
    </form>
  );
}
