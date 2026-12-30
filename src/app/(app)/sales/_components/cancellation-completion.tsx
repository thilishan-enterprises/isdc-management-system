"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, CircleCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { notify } from "@/lib/notify";
import {
  formatSettlementDate as date,
  formatSettlementMoney as money,
} from "@/lib/financial-settlement-format";
import type { SaleSettlementDetails } from "@/lib/sale-settlement-details";
import {
  completeSaleCancellation,
  recordCompletedSaleIncident,
} from "../settlement-actions";

const messages: Record<string, string> = {
  LIFECYCLE: "Start the cancellation settlement before completing it.",
  APPROVAL: "Approve the current financial settlement.",
  STALE_FINANCIAL:
    "The approved financial evidence is stale. Review it in Financial Settlement.",
  OPEN_AMENDMENT: "Approve or discard the proposed settlement change.",
  RETURNS: "Resolve all sold units in Product Returns.",
  RESTORATION: "Return the remaining verified resale items to stock.",
  AMBIGUOUS_REFUND: "Reconcile unsupported or unverified refund history.",
  REFUND_DUE: "Settle the remaining customer refund obligation.",
  RESERVATIONS: "Resolve outstanding refund reservations.",
  MOVEMENT: "Review open or uncertain payments and recoveries.",
  ATTEMPT_NOT_CLOSED:
    "Resolve refund attempts still held for retry or closure.",
  RECOVERY_CLEARANCE: "Review and clear the hold on confirmed recovered funds.",
  INCIDENT: "Review unresolved financial incidents.",
};

const movementLabels = {
  PAYOUT: "Observed payout",
  RECOVERY: "Observed recovery",
  UNCONFIRMED: "Movement unconfirmed",
};
const input =
  "w-full min-w-0 rounded-md border bg-background px-2 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-ring";
type ObservationCommand = {
  saleId: string;
  cancellationId: string;
  settlementId: string;
  requestKey: string;
  observation: {
    movement: keyof typeof movementLabels;
    amount: string | null;
    observedAt: string;
    facts: string;
    evidenceLocator: string;
  };
};
type CompletionCommand = { digest: string; requestKey: string };

export function CancellationCompletion({
  details,
  disabled,
  refresh,
  navigate,
}: {
  details: SaleSettlementDetails;
  disabled: boolean;
  refresh: (after: "saved" | "conflict") => Promise<void>;
  navigate: (stage: "returns" | "settlement" | "refund") => void;
}) {
  const router = useRouter();
  const { completion, identity, role } = details;
  const [review, setReview] = useState<CompletionCommand | null>(null);
  const [pending, setPending] = useState(false);
  const [incidentOpen, setIncidentOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [movement, setMovement] =
    useState<keyof typeof movementLabels>("UNCONFIRMED");
  const [error, setError] = useState("");
  const [pendingObservation, setPendingObservation] =
    useState<ObservationCommand | null>(null);
  const [discardObservation, setDiscardObservation] = useState(false);
  const lock = useRef(false);
  const scope = {
    saleId: identity.saleId,
    cancellationId: identity.cancellationId,
    settlementId: identity.settlementId,
  };
  function closeObservation() {
    setIncidentOpen(false);
    setDiscardObservation(false);
    setDirty(false);
    setPendingObservation(null);
    setError("");
  }
  useUnsavedChanges(pending || dirty, { onDiscard: closeObservation });

  async function submit(kind: "completion" | "incident", command: unknown) {
    if (lock.current || disabled) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      const result = await (kind === "completion"
        ? completeSaleCancellation(command)
        : recordCompletedSaleIncident(command));
      if (result.success) {
        setReview(null);
        setIncidentOpen(false);
        setDirty(false);
        setPendingObservation(null);
        notify.success(
          kind === "completion"
            ? "Cancellation completed"
            : "Observation recorded",
        );
        await refresh("saved");
        router.refresh();
      } else if (result.code === "UNAVAILABLE") {
        setError(
          "The outcome could not be verified. Retry the same submission or refresh and check the record.",
        );
      } else {
        setError(
          result.code === "FORBIDDEN"
            ? "Active administrator access is required."
            : "The reviewed evidence changed or this operation is no longer available. Refresh and review the current record.",
        );
        setReview(null);
        setPendingObservation(null);
        await refresh("conflict");
      }
    } catch {
      setError(
        "The outcome could not be verified. Retry the same submission or refresh and check the record.",
      );
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  function submitObservation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingObservation) {
      void submit("incident", pendingObservation);
      return;
    }
    const data = new FormData(event.currentTarget);
    const observedAt = new Date(String(data.get("observedAt")));
    if (
      !Number.isFinite(observedAt.getTime()) ||
      observedAt.getTime() > Date.now()
    ) {
      setError("Enter a valid observation time that has already passed.");
      return;
    }
    const command = {
      ...scope,
      requestKey: crypto.randomUUID(),
      observation: {
        movement,
        amount:
          movement === "UNCONFIRMED" ? null : String(data.get("amount")).trim(),
        observedAt: observedAt.toISOString(),
        facts: String(data.get("facts")),
        evidenceLocator: String(data.get("evidenceLocator")),
      },
    };
    setPendingObservation(command);
    void submit("incident", command);
  }

  if (
    !completion.completed &&
    identity.cancellationStatus !== "SETTLEMENT_PENDING"
  )
    return null;
  const checklist = [
    { label: "Products accounted for", blocks: ["RETURNS", "RESTORATION"] },
    {
      label: "Refund calculation approved",
      blocks: ["APPROVAL", "STALE_FINANCIAL", "OPEN_AMENDMENT"],
    },
    {
      label: "Refunds and payment checks resolved",
      blocks: [
        "AMBIGUOUS_REFUND",
        "REFUND_DUE",
        "RESERVATIONS",
        "MOVEMENT",
        "ATTEMPT_NOT_CLOSED",
        "RECOVERY_CLEARANCE",
        "INCIDENT",
      ],
    },
  ];
  return (
    <section
      aria-label="Cancellation completion"
      className="space-y-3 rounded-xl border bg-card p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold tracking-tight">
            {completion.completed && (
              <CircleCheck
                aria-hidden="true"
                className="size-4 text-emerald-700 dark:text-emerald-300"
              />
            )}
            Cancellation completion
          </h3>
          <p className="text-xs text-muted-foreground">
            {completion.completed
              ? "Completed · Sale cancelled"
              : completion.blocks.length
                ? "Outstanding requirements"
                : role === "ADMIN"
                  ? "Ready for completion"
                  : "Ready for administrator completion"}
          </p>
        </div>
        {!completion.completed &&
          details.capabilities.canFinalizeCancellation &&
          completion.digest && (
            <Button
              size="sm"
              type="button"
              disabled={disabled || pending}
              onClick={() => {
                setError("");
                setReview({
                  digest: completion.digest!,
                  requestKey: crypto.randomUUID(),
                });
              }}
            >
              Review completion
            </Button>
          )}
        {completion.completed && role === "ADMIN" && !incidentOpen && (
          <Button
            size="sm"
            variant="outline"
            type="button"
            disabled={disabled || pending}
            onClick={() => {
              setError("");
              setMovement("UNCONFIRMED");
              setIncidentOpen(true);
            }}
          >
            Record observed incident
          </Button>
        )}
      </div>
      {!completion.completed && (
        <ul
          aria-label="Completion readiness"
          className="grid gap-1.5 rounded-lg bg-muted/50 p-2 text-xs sm:grid-cols-2"
        >
          {checklist.map((item) => {
            const blocked = item.blocks.some((code) =>
              completion.blocks.includes(code),
            );
            return (
              <li
                className="flex items-center gap-2 px-2 py-1"
                key={item.label}
              >
                {blocked ? (
                  <CircleAlert
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-amber-700 dark:text-amber-300"
                  />
                ) : (
                  <CircleCheck
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-emerald-700 dark:text-emerald-300"
                  />
                )}
                <span>
                  {item.label}{" "}
                  <span className="text-muted-foreground">
                    · {blocked ? "Action needed" : "Ready"}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {completion.blocks.length > 0 && (
        <ul className="space-y-1 pl-4 text-sm marker:text-muted-foreground">
          {completion.blocks.map((code) => (
            <li key={code} className="list-disc">
              {messages[code] ?? "Review cancellation evidence."}
              {["RETURNS", "RESTORATION"].includes(code) && (
                <>
                  {" "}
                  <button
                    type="button"
                    onClick={() => navigate("returns")}
                    className="underline underline-offset-2 cursor-pointer"
                  >
                    Product Returns
                  </button>
                </>
              )}
              {["APPROVAL", "STALE_FINANCIAL", "OPEN_AMENDMENT"].includes(
                code,
              ) && (
                <>
                  {" "}
                  <button
                    type="button"
                    onClick={() => navigate("settlement")}
                    className="underline underline-offset-2 cursor-pointer"
                  >
                    Financial Settlement
                  </button>
                </>
              )}
              {[
                "REFUND_DUE",
                "RESERVATIONS",
                "MOVEMENT",
                "INCIDENT",
                "AMBIGUOUS_REFUND",
                "ATTEMPT_NOT_CLOSED",
                "RECOVERY_CLEARANCE",
              ].includes(code) && (
                <>
                  {" "}
                  <button
                    type="button"
                    onClick={() => navigate("refund")}
                    className="underline underline-offset-2 cursor-pointer"
                  >
                    Customer Refund
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {completion.completed && (
        <div className="space-y-2 text-sm">
          <dl className="grid gap-3 rounded-lg bg-muted/50 px-3 py-2.5 sm:grid-cols-2">
            {[
              [
                "Product return outcome",
                `${details.returns.resolved} of ${details.returns.sold} resolved · ${details.returns.restored} restored to stock`,
              ],
              ["Amount the business kept", money(details.approval?.retained)],
              ["Confirmed net refund", money(details.refunds?.netRefunded)],
              ["Remaining refund owed", money(details.refunds?.remaining)],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <p>
            Completed by {completion.completed.actor} ·{" "}
            {date(
              /Z$|[+-]\d\d:\d\d$/.test(completion.completed.at)
                ? completion.completed.at
                : `${completion.completed.at}Z`,
            )}
          </p>
          {role === "ADMIN" && completion.completed.auditId && (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">
                Completion audit details
              </summary>
              <p className="wrap-anywhere">
                Audit record {completion.completed.auditId}
              </p>
            </details>
          )}
          {completion.observations.length > 0 && (
            <details>
              <summary className="cursor-pointer">
                Post-completion incident history
              </summary>
              <ul className="mt-1 divide-y rounded-md border">
                {completion.observations.map((row) => (
                  <li key={row.id} className="p-2">
                    <strong>{movementLabels[row.movement]}</strong>
                    {row.amount && <> · {money(row.amount)}</>} · {date(row.at)}{" "}
                    · {row.actor}
                    <p className="text-xs text-muted-foreground">
                      Observation only. Financial correction requires separate
                      approval.
                    </p>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {error && !review && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {incidentOpen && (
        <form
          onSubmit={submitObservation}
          onChange={() => setDirty(true)}
          className="space-y-2 rounded-md border p-3 text-sm"
        >
          <p>
            Record what was observed. This adds an audit record and leaves the
            settlement closed. Keep account numbers and documents in the secure
            evidence record.
          </p>
          <fieldset
            disabled={pending || Boolean(pendingObservation)}
            className="space-y-2"
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <label>
                Observed outcome
                <select
                  className={input}
                  value={movement}
                  onChange={(event) =>
                    setMovement(
                      event.target.value as keyof typeof movementLabels,
                    )
                  }
                >
                  <option value="UNCONFIRMED">Movement unconfirmed</option>
                  <option value="PAYOUT">Observed payout</option>
                  <option value="RECOVERY">Observed recovery</option>
                </select>
              </label>
              <label>
                Observation date and time (local)
                <input
                  name="observedAt"
                  type="datetime-local"
                  className={input}
                  required
                />
              </label>
            </div>
            {movement !== "UNCONFIRMED" && (
              <label className="block">
                Observed amount (LKR)
                <input
                  name="amount"
                  className={input}
                  inputMode="decimal"
                  required
                  pattern="[0-9]{1,10}\.[0-9]{2}"
                  placeholder="0.00"
                />
              </label>
            )}
            <label className="block">
              Observed facts
              <textarea
                name="facts"
                required
                maxLength={2000}
                rows={2}
                className={input}
              />
            </label>
            <label className="block">
              Protected evidence reference
              <input
                name="evidenceLocator"
                required
                maxLength={200}
                className={input}
              />
            </label>
          </fieldset>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={pending}
              onClick={() => {
                if (dirty || pendingObservation) setDiscardObservation(true);
                else closeObservation();
              }}
            >
              Cancel
            </Button>
            <Button size="sm" type="submit" disabled={pending || disabled}>
              {pendingObservation
                ? "Retry same observation"
                : "Save observation"}
            </Button>
          </div>
        </form>
      )}
      <ConfirmationDialog
        compact
        open={discardObservation}
        title="Discard incident observation?"
        description="Close the form and discard your edits. If you already submitted the observation, check incident history before submitting it again."
        confirmLabel="Discard observation"
        onConfirm={closeObservation}
        onCancel={() => setDiscardObservation(false)}
      />
      <ConfirmationDialog
        compact
        open={Boolean(review)}
        title="Complete Sale Cancellation?"
        description="This permanently closes the cancellation and marks the sale as cancelled. Financial, inventory and return evidence will remain available."
        confirmLabel="Complete Cancellation"
        pending={pending}
        confirmDisabled={disabled}
        onCancel={() => {
          if (!lock.current) setReview(null);
        }}
        onConfirm={() => {
          if (review) void submit("completion", { ...scope, ...review });
        }}
      >
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <p className="text-sm">Bill {identity.billNumber}</p>
      </ConfirmationDialog>
    </section>
  );
}
