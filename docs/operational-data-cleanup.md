# One-time operational data cleanup

This historical operation is pinned to the original 33-migration pre-client baseline. The employee commission ledger and employment tables are outside its approved deletion scope. The existing migration and foreign-key dependency checks intentionally fail closed on newer databases. The client catalogue is live, so this one-time operation is closed.

Run this only before the first real operational entry. Use the maintenance role for the intended database. The script reads the explicitly set `OPERATIONAL_CLEANUP_DATABASE_URL` from your environment and never loads `.env` or falls back to the app connection. Use the direct database endpoint and an approved secret mechanism to set the URL. Avoid putting the URL on the command line or in shell history.

1. Confirm the intended host and database with the owner. Stop application writes, background jobs and imports. Verify a recoverable backup or branch by opening it and checking the database and representative counts. Keep the app offline until the post-cleanup checks finish.
2. Run `node scripts/clear-operational-data.mjs`. This starts a read-only transaction. Review the table and account counts, target, migration checks and blockers. The owner must confirm **all** scoped records are disposable. If any real customer, product, employee or other record in the proposed cleanup scope must be kept, stop. This full-scope operation has no per-record exclusions.
3. Keep STAFF accounts by default. To propose deleting a confirmed dummy STAFF account, add `--delete-staff=<username>` to the dry run and the eventual execution. Repeat for each explicitly approved account. A retained User linked to an Employee blocks cleanup. If the owner needs that account or employee, resolve it in a separately approved operation before proceeding, then rerun the dry run. Never delete an ADMIN or silently unlink an account.
4. After owner approval, use the exact target and plan hash printed by a fresh dry run. Use the identifier of the recovery point you independently verified. The backup flag records an operator assertion. The script has no access to the provider's backup service.

```powershell
node scripts/clear-operational-data.mjs --execute --target '<host[:port]>/<database>' --plan '<reviewed-plan-hash>' --backup '<verified-recovery-point>' --writes-stopped --all-scoped-data-is-disposable
```

Keep any reviewed `--delete-staff` arguments on the execution command. A stale plan or an unexpected catalog dependency blocks execution.

The cleanup truncates explicitly listed business tables using `RESTRICT` and preserves sequence state. It temporarily disables only the reviewed statement-level truncate guards while holding exclusive locks, restores them within the same transaction, and selectively deletes operational audit rows, explicitly approved STAFF accounts, and employees. All row triggers, audit relationships, and foreign keys stay in force. A failure rolls back data and guard changes together. The cleanup preserves migrations, user credentials, employee task configuration, refund-account and reference namespace configuration, vehicle records, and audit rows outside the reviewed operational types. If a STAFF record has a retained reference, stop and review that relationship.

Verify the empty Dashboard, Customers, Sales, Collections, and Products views and a required ADMIN login before allowing writes. The owner can then register real employees and use the existing Excel import for the product catalogue. Treat the database as live from that point onwards.

To test the maintenance operation independently, run `node scripts/test-operational-cleanup.mjs`. The test provisions its own local disposable PostgreSQL 16 container. With a current production build available, add `--with-application` to verify sign-in, the empty Dashboard, product import, sale registration and collections on the same database after cleanup. Application startup and ordinary browser tests do not call the cleanup.
