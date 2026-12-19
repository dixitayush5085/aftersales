import type { InvoiceView } from "@/lib/queries/invoices";

const inr = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const istDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/** A4 Indian GST tax invoice (Rule 46 CGST). Server component, print-safe. */
export function InvoiceDocument({ invoice }: { invoice: InvoiceView }) {
  const s = invoice.supplier;
  const r = invoice.recipient;
  const bank = s.bankDetails;
  const inter = invoice.isInterState;
  const taxed = Number(invoice.gstRate) > 0;
  const hasBank = Boolean(bank.accountNumber || bank.upiId);
  const cell = "border border-neutral-400 px-1.5 py-1";
  const num = `${cell} text-right tabular-nums`;
  const supplierName = s.tradeName && s.tradeName !== s.legalName ? `${s.legalName} (${s.tradeName})` : s.legalName;
  const supplierAddr = [s.addressLine1, s.addressLine2, [s.city, s.pincode].filter(Boolean).join(" - ")].filter(Boolean);

  return (
    <article
      className="invoice-sheet relative mx-auto bg-white p-[12mm] text-[11px] leading-snug text-neutral-900 shadow-lg"
      data-testid="invoice-sheet"
    >
      {invoice.status === "VOID" ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="-rotate-12 rounded-lg border-8 border-red-600/40 px-8 py-2 text-7xl font-black tracking-widest text-red-600/30">VOID</span>
        </div>
      ) : null}

      <div className="border border-neutral-800">
        <header className="flex items-start justify-between border-b border-neutral-800 px-3 py-2">
          <div>
            <h1 className="text-xl font-bold tracking-wide">{taxed ? "TAX INVOICE" : "INVOICE"}</h1>
            <p className="text-[10px] text-neutral-600">{taxed ? "Original for Recipient" : "No GST charged"}</p>
          </div>
          <dl className="grid grid-cols-[auto_auto] gap-x-3 text-right">
            <dt className="text-neutral-600">Invoice No.</dt>
            <dd className="font-semibold" data-testid="invoice-number">{invoice.number}</dd>
            <dt className="text-neutral-600">Invoice Date</dt>
            <dd className="font-semibold">{istDate(invoice.invoiceDate)}</dd>
            <dt className="text-neutral-600">Place of Supply</dt>
            <dd className="font-semibold">
              {r.placeOfSupplyState} ({r.placeOfSupplyStateCode})
            </dd>
            <dt className="text-neutral-600">Reverse Charge</dt>
            <dd className="font-semibold">{invoice.reverseCharge ? "Yes" : "No"}</dd>
          </dl>
        </header>

        <section className="grid grid-cols-2 border-b border-neutral-800">
          <div className="border-r border-neutral-800 px-3 py-2">
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-600">Supplier</p>
            <p className="text-[13px] font-bold">{supplierName}</p>
            {supplierAddr.map((line) => (
              <p key={line}>{line}</p>
            ))}
            <p>
              State: {s.state} &middot; Code: {s.stateCode}
            </p>
            <p className="font-semibold">GSTIN: {s.gstin || "—"}</p>
            {s.email || s.phone ? <p className="text-neutral-600">{[s.email, s.phone].filter(Boolean).join(" · ")}</p> : null}
          </div>
          <div className="px-3 py-2">
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-600">Bill To</p>
            <p className="text-[13px] font-bold">{r.brandOrCompanyName || r.clientName}</p>
            {r.brandOrCompanyName && r.clientName ? <p>Attn: {r.clientName}</p> : null}
            {r.billingAddress ? <p className="whitespace-pre-line">{r.billingAddress}</p> : null}
            <p>
              Place of Supply: {r.placeOfSupplyState} ({r.placeOfSupplyStateCode})
            </p>
            {r.recipientGstin ? <p className="font-semibold">GSTIN: {r.recipientGstin}</p> : <p className="text-neutral-600">Unregistered / consumer (B2C)</p>}
          </div>
        </section>

        <table className="w-full border-collapse">
          <thead>
            <tr className="bg-neutral-100 text-[10px] uppercase">
              <th className={`${cell} w-6`}>#</th>
              <th className={`${cell} text-left`}>Service Description</th>
              <th className={cell}>HSN / SAC</th>
              <th className={cell}>Qty</th>
              <th className={cell}>Rate</th>
              <th className={cell}>Taxable Value</th>
              {taxed ? (
                inter ? (
                  <th className={cell}>IGST {invoice.igstRate}%</th>
                ) : (
                  <>
                    <th className={cell}>CGST {invoice.cgstRate}%</th>
                    <th className={cell}>SGST {invoice.sgstRate}%</th>
                  </>
                )
              ) : null}
              <th className={cell}>Total</th>
            </tr>
          </thead>
          <tbody>
            {invoice.items.map((item, i) => (
              <tr key={i} className="align-top">
                <td className={`${cell} text-center`}>{i + 1}</td>
                <td className={cell}>
                  {item.description}
                  {item.discount > 0 ? <span className="block text-[10px] text-neutral-600">Discount: ₹{inr(item.discount)}</span> : null}
                </td>
                <td className={`${cell} text-center`}>
                  {item.hsn || item.sacCode}
                  <span className="block text-[10px] text-neutral-600">{item.hsn ? "HSN" : "SAC"}</span>
                </td>
                <td className={`${cell} text-center`}>{item.quantity}</td>
                <td className={num}>{inr(item.rate)}</td>
                <td className={num}>{inr(item.taxableValue)}</td>
                {taxed ? (
                  inter ? (
                    <td className={num}>{inr(item.igstAmount)}</td>
                  ) : (
                    <>
                      <td className={num}>{inr(item.cgstAmount)}</td>
                      <td className={num}>{inr(item.sgstAmount)}</td>
                    </>
                  )
                ) : null}
                <td className={num}>{inr(item.total)}</td>
              </tr>
            ))}
            <tr style={{ height: "28mm" }}>
              <td className={cell} colSpan={taxed ? (inter ? 8 : 9) : 7} />
            </tr>
          </tbody>
        </table>

        <section className="grid grid-cols-[1fr_72mm] border-t border-neutral-800">
          <div className="border-r border-neutral-800 px-3 py-2">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-600">Amount Chargeable (in words)</p>
            <p className="font-semibold" data-testid="amount-words">{invoice.amountInWords}</p>
            {invoice.notes ? (
              <p className="mt-2">
                <span className="text-neutral-600">Notes: </span>
                {invoice.notes}
              </p>
            ) : null}
            {invoice.status === "VOID" ? <p className="mt-2 font-semibold text-red-700">Cancelled: {invoice.voidReason}</p> : null}
          </div>
          <dl className="px-3 py-2 tabular-nums">
            <Line label="Taxable Value" value={inr(invoice.subTotal)} />
            {taxed ? (
              inter ? (
                <Line label={`IGST @ ${invoice.igstRate}%`} value={inr(invoice.igstAmount)} />
              ) : (
                <>
                  <Line label={`CGST @ ${invoice.cgstRate}%`} value={inr(invoice.cgstAmount)} />
                  <Line label={`SGST @ ${invoice.sgstRate}%`} value={inr(invoice.sgstAmount)} />
                </>
              )
            ) : (
              <Line label="GST" value="No GST" />
            )}
            <Line label="Total Tax" value={inr(invoice.totalTax)} />
            {invoice.roundOff !== 0 ? <Line label="Round off" value={inr(invoice.roundOff)} /> : null}
            <div className="mt-1 flex justify-between border-t border-neutral-800 pt-1 text-[13px] font-bold">
              <dt>Grand Total</dt>
              <dd>₹ {inr(invoice.grandTotal)}</dd>
            </div>
            <Line label="Amount received" value={inr(invoice.amountReceived)} />
            <div className="flex justify-between font-semibold">
              <dt>Balance due</dt>
              <dd>₹ {inr(invoice.balanceDue)}</dd>
            </div>
            <p className="mt-1 text-[10px] uppercase tracking-wide text-neutral-600">{invoice.paymentStatus}</p>
          </dl>
        </section>

        <section className="grid grid-cols-2 border-t border-neutral-800">
          <div className="border-r border-neutral-800 px-3 py-2">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-600">Bank &amp; Payment Details</p>
            {hasBank ? (
              <div className="mt-0.5">
                {bank.accountName ? <p>A/c Name: {bank.accountName}</p> : null}
                {bank.bankName ? <p>Bank: {bank.bankName}</p> : null}
                {bank.accountNumber ? <p>A/c No.: {bank.accountNumber}</p> : null}
                {bank.ifsc ? <p>IFSC: {bank.ifsc}</p> : null}
                {bank.upiId ? <p>UPI: {bank.upiId}</p> : null}
              </div>
            ) : (
              <p className="text-neutral-600">—</p>
            )}
            <p className="mt-2 text-[10px] text-neutral-600">Declaration: we declare that this invoice shows the actual price of the services described and that all particulars are true and correct.</p>
          </div>
          <div className="flex min-h-[32mm] flex-col justify-between px-3 py-2 text-right">
            <p>
              For <span className="font-bold">{s.legalName}</span>
            </p>
            <p className="border-t border-neutral-500 pt-1 text-[10px]">{s.signatoryLabel || "Authorized Signatory"}</p>
          </div>
        </section>
      </div>
      <p className="mt-2 text-center text-[9px] text-neutral-500">This is a computer generated invoice.</p>
    </article>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between py-0.5">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
