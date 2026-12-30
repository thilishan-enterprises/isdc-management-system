"use client";

import { useEffect, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { type RecentSaleDetails } from "../actions";
import { DetailsContent } from "./recent-sales-table";
import { requestSaleDetails } from "./sale-details-request";

export type SaleCustomerBillRequest = {
  customerId: string;
  customerName: string;
  saleId: string;
  billNumber: string;
};

export function SaleCustomerBillDetailsDialog({
  request,
  onClose,
}: {
  request: SaleCustomerBillRequest;
  onClose: () => void;
}) {
  const [sale, setSale] = useState<RecentSaleDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    void requestSaleDetails(request.saleId, request.customerId).then((result) => {
      if (!active) return;
      if (!result.success) {
        setError(result.error);
      } else if (result.sale.id !== request.saleId || result.sale.billNumber !== request.billNumber) {
        setError("This bill changed. Close the preview and search again.");
      } else {
        setSale(result.sale);
      }
    }).catch(() => {
      if (active) setError("Sale details could not be loaded. Try again.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [request.customerId, request.saleId, request.billNumber, retry]);

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-[2px] data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0" />
        <Dialog.Viewport className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto p-3 sm:p-5">
          <Dialog.Popup className="flex max-h-[calc(100dvh-1.5rem)] min-h-0 w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl outline-none data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 sm:max-h-[calc(100dvh-2.5rem)]">
            <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border/70 px-4 py-3 sm:px-5">
              <div className="min-w-0">
                <Dialog.Title className="break-words text-base font-semibold">Bill {request.billNumber}</Dialog.Title>
                <Dialog.Description className="mt-1 break-words text-xs text-muted-foreground">
                  Sale details for {request.customerName}.
                </Dialog.Description>
              </div>
              <Dialog.Close render={<Button type="button" variant="ghost" size="icon" aria-label="Close sale details" />}>
                <X className="size-4" />
              </Dialog.Close>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-5">
              {loading && <div className="flex min-h-48 items-center justify-center text-sm text-muted-foreground" role="status">Loading sale details…</div>}
              {!loading && error && <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive" role="alert">
                <p>{error}</p>
                <Button type="button" size="sm" variant="outline" className="mt-3" onClick={() => {
                  setLoading(true);
                  setSale(null);
                  setError("");
                  setRetry((value) => value + 1);
                }}>Try again</Button>
              </div>}
              {!loading && sale && <DetailsContent sale={sale} />}
            </div>
            <footer className="flex shrink-0 justify-end border-t border-border/70 px-4 py-3 sm:px-5">
              <Button type="button" variant="outline" className="min-h-9 w-full sm:w-auto" onClick={onClose}>Back to customer search</Button>
            </footer>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
