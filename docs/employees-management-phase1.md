# Employees Management Phase 1

## Profiles and employment

The module reuses Employee and its existing User, Sale and Payment relations. Migration `20261205100000_add_employee_operations` adds nullable NIC, additional mobile, joining and resignation dates. It does not backfill personal information, attendance, assignments or earnings. The legacy employee-level commission rate remains available to the existing Collections calculation. New daily assignment rates are independent.

Registration requires only a full name. Other profile fields may be completed later. A supplied nine-digit NIC with a V or X suffix is normalized to its numeric identity, and twelve-digit NICs are retained. A resignation date still requires a joining date. Profile edits check revised employment dates against recorded activity, assignments and attendance. Resignation is interpreted as the final employed day. Deactivation preserves historical records and the linked user record. Existing employee-active authentication continues to apply. Resignation alone does not change account permissions. Backdated Sales and Collections keep their existing active-employee requirement. For current-date posting, resigned employees are excluded from assignment in the posting workflow.

## Task assignment and attendance

Sales and Collections use stable task kinds even when display names change. Other task types can be added or deactivated by administrators. Each employee can hold one effective assignment per business date and task type. Commission rates are fixed-point percentages between 0 and 100. Saved edits check the record version and preserve before and after values, actor, time and any required reason. Cancellation preserves the assignment. Adding the same cancelled assignment can reinstate it while retaining its history.

Copy review shows the source records and conflicts for the target date. The save checks the reviewed source versions, eligibility and target conflicts in one transaction. Only assignments are copied. Attendance stores explicit Present, Absent, Day off or Leave records, with attributed correction history. Missing attendance is Not recorded, and a date outside a known employment period is Not employed.

## Activity, commissions and exports

Employee Details opens on Daily Activity and shows each calendar day in the selected month through the Asia/Colombo business date. Sales come from the sale's salesman and business date. Collections come from the recorded collector and actual payment date. Posted individual and batch collections are counted once per payment. Sales totals are gross registered activity and include historical cancelled or written-off sales. Initial advances are shown on the sales side. Existing workflow attribution is preserved. Unassigned activity and attendance discrepancies are available for review.

Commissions are Pending policy. An administrator may explicitly select gross sale value, advance received, posted collections, or a combination for an illustrative preview. Applicable assignment-based amounts are rounded to cents individually and added as money. The preview is read-only. Original gross profit is unavailable as a preview basis in this release. CSV and Excel downloads require ADMIN access. Exact selected-employee exports use record IDs. Preview amounts are excluded from exports.

## Deployment and client decisions

After a separate deployment approval, run `npm exec prisma -- migrate deploy --config prisma7.config.ts` on the intended database and `npm exec prisma -- generate --config prisma7.config.ts` in the application workspace. Back up and confirm the target before applying migrations. The 32 existing migrations remain in sequence.

The local verification harness uses disposable PostgreSQL 16. Run `node scripts/test-returns-browser.mjs --fresh-build --existing-prisma-client --employees-review --application-only` for production-build verification. Add the `--employees-dev` flag and omit `--fresh-build` for the development walkthrough. Run `node scripts/test-returns-browser.mjs --verify-fresh-migrations --application-only` for a clean migration installation.

Confirm the payable commission base, which sale and payment statuses qualify, treatment of cancellations and refunds, rounding policy, approvals and retroactive changes before introducing commission accounting. Payable commission, payroll, expenses, attendance inference, vehicles and user-account management are deferred.
