"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Banknote, ChevronDown, Landmark, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import {
  formatSettlementDate as date,
  formatSettlementMoney as money,
  reconciliationLabel,
  retentionEvidence,
} from "@/lib/financial-settlement-format";
import type {
  SaleSettlementDetails,
  SaleSettlementReadResult,
  SettlementRefundDetails,
  SettlementRevisionDetails,
  SettlementWarning,
} from "@/lib/sale-settlement-details";
import { readSaleSettlement } from "../settlement-actions";
import {
  FinancialActionButtons,
  FinancialActionDialog,
  type FinancialOperation,
} from "./financial-settlement-controls";
import type { RefundOperation } from "@/lib/financial-settlement-form";
import { RefundExecution } from "./financial-refund-execution";
import { CancellationCompletion } from "./cancellation-completion";
type RefundActions = (
  operation: RefundOperation,
  target?: SettlementRefundDetails,
) => ReactNode;
type ExecutionControls = (refund: SettlementRefundDetails) => ReactNode;

type Scope = Pick<
  SaleSettlementDetails["identity"],
  "saleId" | "cancellationId" | "settlementId"
>;
type RevisionLabel = (id: string | null) => string | null;
const label = (value: string) =>
  value
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/^./, (char) => char.toUpperCase());
const refundLabels = {
  PLANNED: "Planned",
  INITIATED: "Initiated",
  PAID: "Paid",
  FAILED: "Failed",
  PARTIALLY_REVERSED: "Partially reversed",
  REVERSED: "Reversed",
  WITHDRAWN: "Withdrawn",
  SUPERSEDED: "Superseded",
} satisfies Record<SettlementRefundDetails["status"], string>;
const recipientLabels = {
  SALE_CUSTOMER_SNAPSHOT: "Sale-time customer",
  LINKED_CUSTOMER_CURRENT: "Linked customer",
  AUTHORIZED_ALTERNATIVE: "Authorized alternative",
};
const warningCopy: Record<SettlementWarning, string> = {
  INVALID_LIVE_EVIDENCE:
    "Live financial figures are unavailable because collection evidence is invalid.",
  INVALID_CAPTURE: "Some captured financial evidence could not be verified.",
  STALE_CAPTURE: "Live collections differ from one or more saved revisions.",
  INVALID_PROPOSAL: "A recorded proposal could not be verified.",
  INVALID_APPROVAL: "The current approval could not be verified.",
  INVALID_REFUNDS:
    "Refund accounting is unavailable because the recorded evidence cannot be reconciled.",
  HISTORICAL_UNVERSIONED:
    "This settlement contains unversioned historical financial evidence.",
  UNSUPPORTED_REVISION_STATE:
    "The current financial revision state could not be verified.",
  HISTORICAL_REFUNDS: "The refund history includes unversioned records.",
  UNSUPPORTED_RECIPIENT:
    "Some historical recipients do not have supported identity evidence.",
  INCOMPLETE_PRODUCT_RETURNS: "Product Returns reconciliation is incomplete.",
  MISSING_INVENTORY_PROVENANCE:
    "Some return items are missing inventory provenance.",
};
const informational = new Set<SettlementWarning>([
  "INCOMPLETE_PRODUCT_RETURNS",
  "MISSING_INVENTORY_PROVENANCE",
]);

function hasOnlyCapacityBlock(
  planning: SaleSettlementDetails["capabilities"]["operations"]["createRefundPlan"],
) {
  return (
    planning.reasons.length === 1 &&
    planning.reasons.includes("NO_AVAILABLE_CAPACITY")
  );
}

function planningNote(details: SaleSettlementDetails) {
  const planning = details.capabilities.operations.createRefundPlan;
  if (planning.allowed) return "Refund planning available";
  if (planning.reasons.includes("OPEN_AMENDMENT"))
    return "Amendment in progress";
  if (planning.reasons.includes("REFUND_INCIDENT"))
    return "An unresolved refund incident restricts planning";
  if (
    planning.reasons.includes("STALE_FINANCIAL_EVIDENCE") ||
    planning.reasons.includes("INVALID_FINANCIAL_EVIDENCE")
  ) {
    return "Financial evidence requires review";
  }
  if (hasOnlyCapacityBlock(planning)) return "No amount available to plan";
  return "Refund planning blocked";
}

function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "good" | "warning" | "danger" | "info";
}) {
  const tones = {
    neutral: "border-border bg-muted text-foreground",
    good: "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
    warning:
      "border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200",
    danger: "border-destructive/30 bg-destructive/10 text-destructive",
    info: "border-sky-500/30 bg-sky-500/10 text-sky-900 dark:text-sky-200",
  };
  return (
    <span
      className={cn(
        "inline-flex rounded-md border px-2 py-0.5 text-xs font-medium",
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}

function Fields({
  rows,
  className,
}: {
  rows: Array<[string, ReactNode]>;
  className?: string;
}) {
  return (
    <dl
      className={cn(
        "grid grid-cols-2 gap-x-3 gap-y-3 sm:gap-x-5 lg:grid-cols-3",
        className,
      )}
    >
      {rows.map(([name, value]) => (
        <div key={name} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{name}</dt>
          <dd className="mt-0.5 break-words text-sm font-medium tabular-nums">
            {value ?? "Unavailable"}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Disclosure({
  title,
  children,
  urgent,
}: {
  title: ReactNode;
  children: ReactNode;
  urgent?: boolean;
}) {
  return (
    <details ref={element => { if (urgent && element) element.open = true; }} className="group min-w-0 rounded-lg border bg-card">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-sm focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">{title}</span>
        <ChevronDown
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground group-open:rotate-180"
        />
      </summary>
      <div className="border-t p-3">{children}</div>
    </details>
  );
}

function HistoryGroup({
  title,
  empty,
  count,
  children,
  actions,
  id,
}: {
  title: string;
  empty: string;
  count: number;
  children: ReactNode;
  actions?: ReactNode;
  id?: string;
}) {
  return (
    <section
      id={id}
      className="min-w-0 scroll-mt-4 space-y-2"
      aria-label={title}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          {title}{" "}
          <span className="ml-1 text-xs font-normal text-muted-foreground">
            {count} total
          </span>
        </h3>
        {actions}
      </div>
      {count ? (
        children
      ) : (
        <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
          {empty}
        </p>
      )}
    </section>
  );
}

function RevisionEvidence({
  revision,
  revisionNumber,
  technical = false,
}: {
  revision: SettlementRevisionDetails;
  revisionNumber: RevisionLabel;
  technical?: boolean;
}) {
  const { captured, approval, proposal, amendment, discard } = revision;
  if (technical)
    return (
      <Fields
        rows={[
          ["Revision version", revision.version],
          ...(revision.predecessorId
            ? ([
                ["Predecessor", revisionNumber(revision.predecessorId)],
                ["Predecessor version", revision.predecessorVersion],
              ] as Array<[string, ReactNode]>)
            : []),
          ["Captured advance", money(captured.advance)],
          ["Captured collections", money(captured.posted)],
          ["Captured by", revision.capturedBy],
          ["Captured at", date(revision.capturedAt)],
          ...(approval || proposal
            ? ([
                [
                  "Reviewed proposal version",
                  (approval ?? proposal)?.reviewedVersion,
                ],
                ["Proposed by", approval?.proposedBy ?? proposal?.actor],
                [
                  "Proposed at",
                  date(approval?.proposedAt ?? proposal?.at ?? null),
                ],
              ] as Array<[string, ReactNode]>)
            : []),
          ...(amendment
            ? ([
                ["Amendment reason", amendment.reason],
                ["Opened by", amendment.actor],
                ["Opened at", date(amendment.at)],
              ] as Array<[string, ReactNode]>)
            : []),
        ]}
      />
    );
  return (
    <div className="space-y-3">
      <Fields
        rows={[
          ["Revision status", label(revision.status)],
          ["Revision version", revision.version],
          ["Reconciliation", reconciliationLabel(revision.reconciliation)],
          ...(revision.predecessorId
            ? ([
                ["Predecessor", revisionNumber(revision.predecessorId)],
                ["Predecessor version", revision.predecessorVersion],
              ] as Array<[string, ReactNode]>)
            : []),
          ["Captured advance", money(captured.advance)],
          ["Captured collections", money(captured.posted)],
          ["Captured gross", money(captured.gross)],
          ["Captured by", revision.capturedBy],
          ["Captured at", date(revision.capturedAt)],
        ]}
      />
      {amendment && (
        <Fields
          rows={[
            ["Amendment reason", amendment.reason],
            ["Opened by", amendment.actor],
            ["Opened at", date(amendment.at)],
          ]}
        />
      )}
      {approval ? (
        <Fields
          rows={[
            ["Approved retention", money(approval.retained)],
            ["Approved refund obligation", money(approval.obligation)],
            [
              "Retention reason",
              retentionEvidence(approval.retained, approval.reason),
            ],
            [
              "Supporting reference",
              retentionEvidence(
                approval.retained,
                approval.supportingReference,
              ),
            ],
            ["Approved by", approval.actor],
            ["Approved at", date(approval.at)],
            ["Proposed by", approval.proposedBy],
            ["Proposed at", date(approval.proposedAt)],
            ["Reviewed proposal version", approval.reviewedVersion],
          ]}
        />
      ) : proposal ? (
        <Fields
          rows={[
            ["Proposed retention", money(proposal.retained)],
            ["Proposed refund obligation", money(proposal.obligation)],
            [
              "Retention reason",
              retentionEvidence(proposal.retained, proposal.reason),
            ],
            [
              "Supporting reference",
              retentionEvidence(
                proposal.retained,
                proposal.supportingReference,
              ),
            ],
            ["Proposed by", proposal.actor],
            ["Proposed at", date(proposal.at)],
          ]}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          {revision.status === "APPROVED"
            ? "Approved terms are unavailable."
            : "No explicit proposal has been recorded."}
        </p>
      )}
      {discard && (
        <Fields
          rows={[
            ["Discard reason", discard.reason],
            ["Discarded by", discard.actor],
            ["Discarded at", date(discard.at)],
          ]}
        />
      )}
    </div>
  );
}

function CurrentApproval({
  revision,
  revisionNumber,
  actions,
}: {
  revision: SettlementRevisionDetails;
  revisionNumber: RevisionLabel;
  actions: ReactNode;
}) {
  const approval = revision.approval;
  if (!approval) return null;
  return (
    <section
      aria-label="Current financial approval"
      className="space-y-3 rounded-lg border bg-card p-3 sm:p-4"
    >
      <h3 className="text-sm font-semibold">
        Current financial approval{" "}
        <span className="ml-1 font-normal text-muted-foreground">
          · Revision {revision.number}
        </span>
      </h3>
      <Fields
        rows={[
          ["Approval status", label(revision.status)],
          [
            "Approval reconciliation",
            reconciliationLabel(revision.reconciliation),
          ],
          ["Approved gross received", money(approval.gross)],
          ["Approved retention", money(approval.retained)],
          ["Approved refund obligation", money(approval.obligation)],
          [
            "Retention reason",
            retentionEvidence(approval.retained, approval.reason),
          ],
          [
            "Supporting reference",
            retentionEvidence(approval.retained, approval.supportingReference),
          ],
          ["Approved by", approval.actor],
          ["Approved at", date(approval.at)],
        ]}
      />
      <Disclosure title={<strong>Approval Details</strong>}>
        <RevisionEvidence
          revision={revision}
          revisionNumber={revisionNumber}
          technical
        />
      </Disclosure>
      {actions}
    </section>
  );
}

function OpenAmendment({
  revision,
  current,
  revisionNumber,
  actions,
}: {
  revision: SettlementRevisionDetails;
  current: SaleSettlementDetails["approval"];
  revisionNumber: RevisionLabel;
  actions: ReactNode;
}) {
  const { proposal, amendment } = revision;
  return (
    <section
      aria-label="Open amendment"
      className="space-y-3 rounded-lg border border-sky-500/25 bg-card p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">
          Open amendment{" "}
          <span className="ml-1 font-normal text-muted-foreground">
            · Revision {revision.number}
          </span>
        </h3>
        <Badge tone="info">Draft</Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        The current approval and reservations stay in effect until reapproval.
        New refund changes are blocked while this amendment is open.
      </p>
      {proposal ? (
        <table
          className="w-full table-fixed border-collapse text-left text-xs sm:text-sm"
          aria-label="Current and proposed financial terms"
        >
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="pb-2 font-medium">
                Financial terms
              </th>
              <th scope="col" className="px-1 pb-2 text-right font-medium">
                Current approval
              </th>
              <th scope="col" className="pb-2 text-right font-medium">
                Proposed
              </th>
            </tr>
          </thead>
          <tbody className="divide-y border-y">
            {[
              ["Gross received", current?.gross, revision.captured.gross],
              ["Retention", current?.retained, proposal.retained],
              ["Refund obligation", current?.obligation, proposal.obligation],
            ].map(([name, approved, proposed]) => (
              <tr key={name}>
                <th scope="row" className="py-2 font-medium">
                  {name}
                </th>
                <td className="px-1 py-2 text-right tabular-nums [overflow-wrap:anywhere]">
                  {money(approved)}
                </td>
                <td className="py-2 text-right font-semibold tabular-nums [overflow-wrap:anywhere]">
                  {money(proposed)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-sm text-muted-foreground">
          No explicit proposal has been recorded.
        </p>
      )}
      <Fields
        rows={[
          [
            "Amendment reconciliation",
            reconciliationLabel(revision.reconciliation),
          ],
          ["Amendment reason", amendment?.reason],
          ...(proposal
            ? ([
                [
                  "Retention reason",
                  retentionEvidence(proposal.retained, proposal.reason),
                ],
                [
                  "Supporting reference",
                  retentionEvidence(
                    proposal.retained,
                    proposal.supportingReference,
                  ),
                ],
              ] as Array<[string, ReactNode]>)
            : ([["Captured gross", money(revision.captured.gross)]] as Array<
                [string, ReactNode]
              >)),
        ]}
      />
      <Disclosure title={<strong>Amendment Details</strong>}>
        <RevisionEvidence
          revision={revision}
          revisionNumber={revisionNumber}
          technical
        />
      </Disclosure>
      {actions}
    </section>
  );
}

function FinancialSummary({ details }: { details: SaleSettlementDetails }) {
  const { original, approval, historical } = details;
  const accounting = details.refunds ?? historical?.refunds;

  const cards = [
    {
      title: "Total money received",
      value: original.live?.gross,
      note: "Live collections and advance",
    },
    {
      title: "Amount business will keep",
      value: approval?.retained ?? details.openDraft?.proposal?.retained,
      note: approval ? "Approved" : "Proposed · requires approval",
    },
    {
      title: "Total refund owed",
      value: approval?.obligation ?? details.openDraft?.proposal?.obligation,
      note: approval ? "Approved" : "Proposed · requires approval",
    },
  ];
  return (
    <>
      <dl className="grid divide-y rounded-lg bg-muted/50 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {cards.map((card) => (
          <div key={card.title} className="min-w-0 space-y-0.5 px-3 py-2.5 sm:px-4">
            <dt className="text-xs font-medium text-muted-foreground">
              {card.title}
            </dt>
            <dd className="wrap-anywhere text-base font-semibold tracking-tight tabular-nums sm:text-xl">
              {money(card.value)}
            </dd>
            <dd className="text-xs text-muted-foreground">{card.note}</dd>
          </div>
        ))}
      </dl>
      <Disclosure title={<strong>Financial breakdown</strong>}>
        <Fields
          rows={[
            ["Original sale total", money(original.saleTotal)],
            ["Original advance payment", money(original.advance)],
            ["Posted collections", money(original.live?.posted)],
            ["Live gross received", money(original.live?.gross)],
            ["Approved gross received", money(approval?.gross)],
            ["Approved retained amount", money(approval?.retained)],
            ["Approved refund obligation", money(approval?.obligation)],
            ["Confirmed refund disbursements", money(accounting?.disbursed)],
            ["Confirmed recoveries", money(accounting?.reversed)],
            ["Net confirmed refunds", money(accounting?.netRefunded)],
            ["Refund reservations", money(accounting?.reserved)],
            ["Remaining refund obligation", money(accounting?.remaining)],
            [
              details.refunds
                ? "Mathematical unreserved capacity"
                : "Historical unreserved amount",
              money(accounting?.unreserved),
            ],
            ...(details.refunds && details.refunds.unclearedRecovery !== "0.00"
              ? [
                  [
                    "Uncleared recovered capacity",
                    money(details.refunds.unclearedRecovery),
                  ] as [string, ReactNode],
                ]
              : []),
          ]}
        />
        {historical && (
          <p className="mt-3 text-xs text-muted-foreground">
            Available historical balances are shown separately from current
            approved values.
          </p>
        )}
      </Disclosure>
    </>
  );
}

function FinancialHistories({
  details,
  revisionNumber,
  refundActions,
  execution,
  mode,
}: {
  details: SaleSettlementDetails;
  revisionNumber: RevisionLabel;
  refundActions: RefundActions;
  execution: ExecutionControls;
  mode: "settlement" | "refund";
}) {
  const refundsById = new Map(
    details.refundPlans.map((refund) => [refund.id, refund]),
  );
  const planned = details.refundPlans.filter(
    (refund) => refund.status === "PLANNED" && refund.reserved === true,
  ).length;
  function relatedRefund(id: string) {
    const record = refundsById.get(id);
    return record ? (
      <>
        <span>
          {money(record.amount)} · {label(record.method)} ·{" "}
          {date(record.plannedAt)}
        </span>
        <span className="block text-xs font-normal text-muted-foreground">
          {id}
        </span>
      </>
    ) : (
      id
    );
  }
  return (
    <div className="space-y-4">
      {mode === "refund" && <>
      <HistoryGroup
        id="refund-plans"
        title="Refund plans"
        empty="No refund plans recorded."
        count={details.refundPlans.length}
        actions={refundActions("createRefundPlan")}
      >
        {(details.refunds ?? details.historical?.refunds) && (
          <p className="text-xs text-muted-foreground">
            {planned} {planned === 1 ? "active plan" : "active plans"} ·
            Reserved{" "}
            {money((details.refunds ?? details.historical?.refunds)?.reserved)}
          </p>
        )}
        {details.refundPlans.map((refund) => {
          const MethodIcon = refund.method === "CASH" ? Banknote : Landmark;
          const tone =
            refund.status === "PAID"
              ? "good"
              : refund.status === "FAILED"
                ? "danger"
                : refund.status === "PLANNED" || refund.status === "INITIATED"
                  ? "info"
                  : "neutral";
          return (
            <Disclosure
              key={refund.id}
              urgent={
                details.executionHistory?.incidents.some(item => item.refundId === refund.id && item.status !== "RESOLVED") ||
                details.executionHistory?.attempts.some(item => item.refundId === refund.id && item.status === "UNCERTAIN") ||
                details.executionHistory?.recoveries.some(item => item.refundId === refund.id && item.cleared === false)
              }
              title={
                <span className="flex min-w-0 items-start gap-2.5">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                    <MethodIcon aria-hidden="true" className="size-4" />
                  </span>
                  <span className="min-w-0 space-y-0.5">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <strong className="text-base tracking-tight tabular-nums">
                      {money(refund.amount)}
                    </strong>
                    <span className="text-muted-foreground">
                      {label(refund.method)}
                    </span>
                    <Badge tone={tone}>{refundLabels[refund.status]}</Badge>
                  </span>
                  <span className="block break-words text-xs text-muted-foreground">
                    {[
                      refund.recipientDisplay,
                      refund.recipientBasis &&
                        recipientLabels[refund.recipientBasis],

                      date(refund.plannedAt),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  </span>
                </span>
              }
            >
              {execution(refund)}
              <Disclosure title="Refund record details">
              <Fields
                rows={[
                  ["Refund ID", details.role === "ADMIN" ? refund.id : null],
                  ["Purpose", refund.purpose],
                  ["Recipient", refund.recipientDisplay],
                  [
                    "Recipient source",
                    refund.recipientBasis &&
                      recipientLabels[refund.recipientBasis],
                  ],
                  [
                    "Approved revision",
                    revisionNumber(refund.approvedRevisionId),
                  ],
                  ["Record version", details.role === "ADMIN" ? refund.version : null],
                  ["Planned by", refund.plannedBy],
                  ["Planned at", date(refund.plannedAt)],
                  [
                    "Reservation",
                    refund.reserved === null
                      ? "Unavailable"
                      : refund.reserved
                        ? "Included in reserved amount"
                        : "No outstanding reservation",
                  ],
                  ...(refund.historical
                    ? ([
                        ["Provenance", "Unversioned historical record"],
                      ] as Array<[string, ReactNode]>)
                    : []),
                  ...(refund.terminalAt
                    ? ([
                        [
                          refund.status === "WITHDRAWN"
                            ? "Withdrawn by"
                            : refund.successorRefundId
                              ? "Replacement performed by"
                              : "Action performed by",
                          refund.terminalBy,
                        ],
                        [
                          refund.status === "WITHDRAWN"
                            ? "Withdrawn at"
                            : "Action date",
                          date(refund.terminalAt),
                        ],
                        [
                          refund.status === "WITHDRAWN"
                            ? "Withdrawal reason"
                            : refund.successorRefundId
                              ? "Replacement reason"
                              : "Action reason",
                          refund.terminalReason,
                        ],
                      ] as Array<[string, ReactNode]>)
                    : []),
                  ...(refund.replacesRefundId
                    ? ([
                        [
                          "Replaces refund",
                          relatedRefund(refund.replacesRefundId),
                        ],
                      ] as Array<[string, ReactNode]>)
                    : []),
                  ...(refund.successorRefundId
                    ? ([
                        [
                          "Replaced by refund",
                          relatedRefund(refund.successorRefundId),
                        ],
                      ] as Array<[string, ReactNode]>)
                    : []),
                  ...(refund.supersededByRevisionId
                    ? ([
                        [
                          "Superseded by amendment",
                          revisionNumber(refund.supersededByRevisionId),
                        ],
                      ] as Array<[string, ReactNode]>)
                    : []),
                  ...(refund.recipientAuthorizationId
                    ? ([
                        [
                          "Recipient authorization",
                          refund.recipientAuthorizationId,
                        ],
                      ] as Array<[string, ReactNode]>)
                    : []),
                ]}
              />
</Disclosure>

              {(refund.canWithdraw.allowed || refund.canReplace.allowed) && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {refundActions("withdrawRefund", refund)}
                  {refundActions("replaceRefund", refund)}
                </div>
              )}
            </Disclosure>
          );
        })}
      </HistoryGroup>
      {(details.recipientAuthorizations.length > 0 || details.capabilities.operations.authorizeRecipient.allowed) &&
      <details className="rounded-md border p-3"><summary className="cursor-pointer text-sm">Alternative recipients</summary>
      <HistoryGroup
        title="Recipient authorizations"
        empty="No alternative-recipient authorizations recorded."
        count={details.recipientAuthorizations.length}
        actions={refundActions("authorizeRecipient")}
      >
        {details.recipientAuthorizations.length > 0 && (
          <p className="text-xs text-muted-foreground">
            An authorization allows one matching plan. Only creating the plan
            reserves funds.
          </p>
        )}
        {details.recipientAuthorizations.map((authorization) => {
          const blocked = authorization.useForNewPlan.reasons;
          const state = authorization.consumed
            ? "Consumed"
            : !authorization.currentApproval
              ? "Unused · prior approval"
              : blocked.includes("OPEN_AMENDMENT")
                ? "Unused · amendment open"
                : authorization.useForNewPlan.allowed
                  ? "Unused · available for planning"
                  : authorization.useForReplacement.allowed
                    ? "Unused · available for replacement"
                    : "Unused · unavailable";
          return (
            <Disclosure
              key={authorization.id}
              title={
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <strong className="break-words">
                    {authorization.recipientDisplay}
                  </strong>
                  <Badge>{state}</Badge>
                </span>
              }
            >
              <Fields
                rows={[
                  ["Authorization ID", details.role === "ADMIN" ? authorization.id : null],
                  ["Authorized amount", money(authorization.amount)],
                  ["Method", label(authorization.method)],
                  [
                    "Approved revision",
                    revisionNumber(authorization.approvedRevisionId),
                  ],
                  ["Reason", authorization.reason],
                  ["Authorized by", authorization.authorizedBy],
                  ["Authorized at", date(authorization.authorizedAt)],
                  ...(authorization.consumingRefundId
                    ? ([
                        ["Consuming refund", authorization.consumingRefundId],
                      ] as Array<[string, ReactNode]>)
                    : []),
                ]}
              />
            </Disclosure>
          );
        })}
      </HistoryGroup></details>}
      </>}
      {mode === "settlement" && details.history.length > 0 &&
      <details className="rounded-md border p-3"><summary className="cursor-pointer text-sm">Settlement history</summary>
      <HistoryGroup
        title="Revision history"
        empty="No financial revisions recorded."
        count={details.history.length}
      >
        {details.history.map((revision) => (
          <Disclosure
            key={revision.id}
            title={
              <span className="flex flex-wrap items-center gap-2">
                <strong>Revision {revision.number}</strong>
                <Badge>{label(revision.status)}</Badge>
                {revision.currentApproved && (
                  <Badge tone="good">Current approval</Badge>
                )}
              </span>
            }
          >
            <RevisionEvidence
              revision={revision}
              revisionNumber={revisionNumber}
            />
          </Disclosure>
        ))}
      </HistoryGroup></details>}
    </div>
  );
}

function CustomerRefundSummary({ details }: { details: SaleSettlementDetails }) {
  const amounts = details.refunds;
  const planning = details.capabilities.operations.createRefundPlan;
  const incidents = details.completion.blocks.includes("INCIDENT");
  const movement = details.completion.blocks.includes("MOVEMENT");
  return <div className="space-y-2">
    <Fields className="rounded-lg bg-muted/55 p-3" rows={[
      ["Total approved refund owed", money(details.approval?.obligation)],
      ["Net amount actually refunded", money(amounts?.netRefunded)],
      ["Remaining refund owed", money(amounts?.remaining)],
      ["Reserved in refund plans", money(amounts?.reserved)],
      ["Available to plan", planning.allowed || hasOnlyCapacityBlock(planning) ? money(amounts?.operationalAvailable) : "Unavailable"],
      ...(amounts?.unclearedRecovery && amounts.unclearedRecovery !== "0.00" ?
        [["Recovered money held for clearance", money(amounts.unclearedRecovery)] as [string, ReactNode]] : []),
    ]} />
    <p className="text-xs text-muted-foreground">{planningNote(details)}</p>
    {details.role === "STAFF" && !details.completion.completed &&
      <p className="text-xs text-muted-foreground">An administrator must record and confirm actual refunds.</p>}
    {(incidents || movement) && <p role="status" className="rounded-md bg-amber-500/10 p-2 text-sm">
      {incidents ? "A financial incident needs review. Open the affected refund plan to see its reconciliation actions." :
        "A refund or recovery attempt is open or uncertain. Review the affected plan before any further movement."}
    </p>}
    <Disclosure title="Refund accounting details"><Fields rows={[
      ["Confirmed payments to recipients", money(amounts?.disbursed)], ["Confirmed money recovered", money(amounts?.reversed)],
      ["Unreserved amount before recovery holds", money(amounts?.unreserved)],
    ]} /></Disclosure>
  </div>;
}

function SettlementContent({
  details,
  actions,
  refundActions,
  execution,
  mode,
}: {
  details: SaleSettlementDetails;
  actions: (...choices: FinancialOperation[]) => ReactNode;
  refundActions: RefundActions;
  execution: ExecutionControls;
  mode: "settlement" | "refund";
}) {
  const revisions = new Map(
    details.history.map((revision) => [revision.id, revision.number]),
  );
  const revisionNumber = (id: string | null) => {
    if (id === null) return null;
    const number = revisions.get(id);
    return number === undefined ? id : `Revision ${number}`;
  };
  const warnings = details.warnings.filter((code) => !["STALE_CAPTURE","INCOMPLETE_PRODUCT_RETURNS","MISSING_INVENTORY_PROVENANCE"].includes(code));
  const approvalStale =
    details.reconciliationByRevision.currentApproval === "STALE";
  const draftStale = details.reconciliationByRevision.openDraft === "STALE";
  const history = details.historical;
  return (
    <>
      {(warnings.length > 0 ||

        approvalStale ||
        draftStale) && (
        <ul aria-label="Financial warnings" className="space-y-1">
          {warnings.map((code) => (
            <li
              key={code}
              className={cn(
                "flex items-start gap-2 rounded-md px-3 py-2 text-sm",
                informational.has(code)
                  ? "bg-muted/50 text-muted-foreground"
                  : "bg-amber-500/10 text-amber-900 dark:text-amber-200",
              )}
            >
              {!informational.has(code) && (
                <AlertTriangle
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0"
                />
              )}
              {warningCopy[code]}
            </li>
          ))}
          {approvalStale && (
            <li className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
              Financial evidence changed since approval. The approved terms
              remain visible. An administrator can review the evidence through
              an amendment when eligible. Refund changes are blocked until the
              evidence is reconciled.
            </li>
          )}
          {draftStale && (
            <li className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
              Live collections differ from the{" "}
              {details.openDraft?.amendment
                ? "open amendment"
                : "initial draft"}{" "}
              snapshot. Refresh to check the latest evidence. If an amendment is
              stale, an administrator can discard it and open a new one when
              eligible. Proposal and approval are blocked until the evidence is
              reconciled.
            </li>
          )}
        </ul>
      )}
      {details.role === "STAFF" && mode === "settlement" && !details.currentApproval && <p className="text-sm text-muted-foreground">Ask an administrator to prepare and approve the refund calculation.</p>}
      {mode === "refund" ? <CustomerRefundSummary details={details} /> : <>
      <FinancialSummary details={details} />
      {details.currentApproval && (
        <CurrentApproval
          revision={details.currentApproval}
          revisionNumber={revisionNumber}
          actions={!details.openDraft?.amendment && actions("openAmendment")}
        />
      )}
      {details.openDraft?.amendment && (
        <OpenAmendment
          revision={details.openDraft}
          current={details.approval}
          revisionNumber={revisionNumber}
          actions={actions(
            "proposeAmendment",
            "approveAmendment",
            "discardAmendment",
          )}
        />
      )}
      {details.openDraft && !details.openDraft.amendment && (
        <section
          aria-label="Initial financial draft"
          className="space-y-3 rounded-lg border bg-card p-3 sm:p-4"
        >
          <h3 className="text-sm font-semibold">
            Initial financial draft{" "}
            <span className="ml-1 font-normal text-muted-foreground">
              · Revision {details.openDraft.number}
            </span>
          </h3>
          {!details.currentApproval && (
            <p className="text-sm text-muted-foreground">
              There is no current financial approval.
            </p>
          )}
          <RevisionEvidence
            revision={details.openDraft}
            revisionNumber={revisionNumber}
          />
          {actions("proposeInitial", "approveInitial")}
        </section>
      )}
      {details.identity.approvalState === "UNINITIALIZED" && (
        <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
          Prepare the refund calculation to start the approval. Live financial evidence
          is shown above.
        </p>
      )}
      {!details.openDraft && !details.currentApproval && actions("initialize")}
      {history && (
        <section
          aria-label="Historical financial evidence"
          className="space-y-3 rounded-lg border bg-card p-3 sm:p-4"
        >
          <h3 className="text-sm font-semibold">
            Historical financial evidence
          </h3>
          <Fields
            rows={[
              ["Recorded gross", money(history.gross)],
              ["Recorded retention", money(history.retained)],
              ["Retention reason", history.reason],
              ["Recorded approver", history.approvedBy],
              ["Recorded approval time", date(history.approvedAt)],
            ]}
          />
        </section>
      )}
      </>}
      <FinancialHistories mode={mode}
        details={details}
        revisionNumber={revisionNumber}
        refundActions={refundActions}
        execution={execution}
      />
    </>
  );
}

export function FinancialSettlementSkeleton() {
  return (
    <div
      role="status"
      className="mx-auto mt-4 w-full max-w-6xl space-y-3 rounded-xl border p-4"
    >
      <p className="text-sm font-medium">Loading financial settlement…</p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-16" />
        ))}
      </div>
    </div>
  );
}

export function SaleFinancialSettlement({
  scope,
  initial,
  stage,
  onDetails,
  navigate,
}: {
  scope: Scope | null;
  initial: SaleSettlementReadResult | null;
  stage: "settlement" | "refund" | "completion";
  onDetails: (details: SaleSettlementDetails) => void;
  navigate: (stage: "returns" | "settlement" | "refund") => void;
}) {
  const heading = useId();
  const [refreshed, setRefreshed] = useState<{
    base: typeof initial;
    result: SaleSettlementReadResult;
  } | null>(null);
  const [dialog, setDialog] = useState<{
    operation: FinancialOperation | RefundOperation;
    details: SaleSettlementDetails;
    trigger: HTMLButtonElement;
    target?: SettlementRefundDetails;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [staleView, setStaleView] = useState<"saved" | "conflict" | null>(null);
  const reading = useRef(false);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const actionTrigger = useRef<HTMLButtonElement | null>(null);
  const restoreActionFocus = useRef(false);
  const result = refreshed?.base === initial ? refreshed.result : initial;
  const close = useCallback(() => {
    restoreActionFocus.current = true;
    setDialog(null);
  }, []);
  useEffect(() => {
    if (dialog || pending || !restoreActionFocus.current) return;
    restoreActionFocus.current = false;
    const trigger = actionTrigger.current;
    requestAnimationFrame(() => {
      (trigger?.isConnected && !trigger.disabled
        ? trigger
        : refreshButton.current
      )?.focus({ preventScroll: true });
    });
  }, [dialog, pending]);
  const refreshLabel = pending
    ? "Refreshing financial data"
    : staleView || (result?.success === false && result.code === "UNAVAILABLE")
      ? "Retry financial read"
      : "Refresh financial data";

  async function refresh(after?: "saved" | "conflict") {
    if (!scope || reading.current) return;
    reading.current = true;
    setPending(true);
    try {
      const next = await readSaleSettlement(scope).catch(() => ({
        success: false as const,
        code: "UNAVAILABLE" as const,
        error: "Unable to load the settlement. Please try again.",
      }));
      if (!next.success && (after || staleView)) {
        setStaleView(after ?? staleView);
        if (next.code !== "UNAVAILABLE")
          setRefreshed({ base: initial, result: next });
      } else {
        setStaleView(null);
        setRefreshed({ base: initial, result: next });
        if (next.success) onDetails(next.details);
      }
    } finally {
      reading.current = false;
      setPending(false);
    }
  }

  function openAction(
    operation: FinancialOperation | RefundOperation,
    trigger: HTMLButtonElement,
    details: SaleSettlementDetails,
    target?: SettlementRefundDetails,
  ) {
    if (reading.current || dialog || staleView) return;
    actionTrigger.current = trigger;
    setDialog({ operation, details, trigger, target });
  }

  const actionDisabled = pending || Boolean(staleView || dialog);
  function refundActions(
    operation: RefundOperation,
    target?: SettlementRefundDetails,
  ) {
    if (!result?.success) return null;
    const { details } = result;
    if (operation !== "createRefundPlan" && details.role !== "ADMIN")
      return null;
    const capability =
      operation === "withdrawRefund"
        ? target?.canWithdraw
        : operation === "replaceRefund"
          ? target?.canReplace
          : details.capabilities.operations[operation];
    if (!capability?.allowed) return null;
    const labels: Record<RefundOperation, string> = {
      createRefundPlan: "Create Refund Plan",
      authorizeRecipient: "Authorize Alternative Recipient",
      withdrawRefund: "Withdraw Plan",
      replaceRefund: "Replace Plan",
    };
    return (
      <Button
        type="button"
        size="sm"
        variant={operation === "createRefundPlan" ? "default" : "outline"}
        disabled={actionDisabled}
        onClick={(event) =>
          openAction(operation, event.currentTarget, details, target)
        }
      >
        {operation === "createRefundPlan" && <span aria-hidden="true">+</span>}
        {labels[operation]}
      </Button>
    );
  }

  return (
    <section
      aria-labelledby={heading}
      aria-busy={pending}
      className="w-full min-w-0 space-y-3 rounded-xl border bg-background p-3 sm:p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id={heading} className="text-base font-semibold">
            {stage === "refund" ? "Customer Refund" : stage === "completion" ? "Complete Cancellation" : "Financial Settlement"}
          </h2>
          <p className="text-xs text-muted-foreground">
            {stage==="refund" ? "Plan and record customer refunds." : stage==="completion" ? "Review requirements and close the sale." : "Review amounts received, retained and owed."}
          </p>
        </div>
        {scope && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  ref={refreshButton}
                  type="button"
                  size="icon-sm"
                  variant="outline"
                  aria-label={refreshLabel}
                  disabled={pending || Boolean(dialog)}
                  onClick={() => void refresh()}
                />
              }
            >
              <RefreshCw
                aria-hidden="true"
                className={cn("size-4", pending && "animate-spin")}
              />
            </TooltipTrigger>
            <TooltipContent role="tooltip">{refreshLabel}</TooltipContent>
          </Tooltip>
        )}
      </div>
      {staleView && (
        <p
          role="alert"
          className="rounded-md border border-amber-500/30 p-3 text-sm"
        >
          {staleView === "saved"
            ? "The operation was saved. Refresh financial data before making another change."
            : "The financial state changed. Refresh financial data before making another change."}
        </p>
      )}
      {result?.success ? (
        <>
          {stage === "completion" ? <CancellationCompletion navigate={navigate}
            details={result.details}
            disabled={actionDisabled}
            refresh={refresh}
          /> : <SettlementContent mode={stage}
            details={result.details}
            refundActions={refundActions}
            execution={(refund) => (
              <RefundExecution
                details={result.details}
                refund={refund}
                disabled={actionDisabled}
                onRefresh={refresh}
              />
            )}
            actions={(...choices) => (
              <FinancialActionButtons
                details={result.details}
                choices={choices}
                disabled={actionDisabled}
                onSelect={(operation, trigger) =>
                  openAction(operation, trigger, result.details)
                }
              />
            )}
          />}
        </>
      ) : (
        <p
          role={result ? "alert" : undefined}
          className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground"
        >
          {result?.error ??
            "No financial settlement exists for this cancellation."}
        </p>
      )}
      {dialog && (
        <FinancialActionDialog
          {...dialog}
          onClose={close}
          onRefresh={refresh}
          fallbackFocus={() => refreshButton.current}
        />
      )}
    </section>
  );
}
