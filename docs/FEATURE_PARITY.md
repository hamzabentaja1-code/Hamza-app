# HamZa feature parity implementation plan

This project is an independent implementation of the workflows observed in YanCommerce. It must use HamZa branding and original code/assets; it must not copy proprietary source code or private account data.

## Current baseline verified in App.tsx and src/
- Local AsyncStorage persistence with protected startup reads, validated backup restore, and data for products, contacts, sales, purchases, payments, inventory, cash, banks and projects.
- Product catalog includes references, barcodes, images, voice search, bulk import and barcode camera capture in product entry and POS.
- Sales and purchase flows connect documents, payments, debt balances and stock movements; business logic has automated regression coverage.
- PDF HTML generation supports Arabic RTL and French LTR; HTML output and text escaping have automated tests. Android PDF rendering still needs device review.
- The app is a single-user local prototype. Roles, financial follow-up reminders, some document and purchasing workflows, and device acceptance remain open.

## Original workflow cross-check (December 3)

The original supplied Android reference and Hamza's practical workflows are the baseline, not the previous HamZa delivery. The November 28 follow-up confirms product import, intervention agenda, voice search, Excel/PDF reports, returns, and supplier invoicing. On December 3, Hamza reiterated that completing features comes before final device testing. The source status below is not Android release acceptance.

| Workflow | Completion branch status |
| --- | --- |
| Product catalog, bulk import, images, barcode/ref and voice search | Implemented in source, including XLSX and CSV; verify picker, keyboard/barcode input, image matching and local speech on the final device. |
| Devis, facture, bon de sortie, avoir, images, MAD TTC, Arabic/French | Implemented in source; compare paper layout and output in both languages with the supplied reference. |
| Customer orders / partial deliveries, invoices and credits | Implemented in source; exercise exact branch against the same-SKU fixture below, including invoice pending quantity, cancellation and independent stock posting. |
| Buying, supplier receipts/invoice references, POS, payments, stock and reports | Implemented in source; confirm stock and financial consistency across final integrated scenarios, then verify exports/print/sharing. |
| Intervention agenda and projects | Manual scheduling and opt-in offline Android visit reminders implemented in source; verify notification permission, timing, rescheduling and cancellation on the final device. Invoice reminders and external channels remain open. |
| Users, roles, encryption/scheduled backups, contact customizations, price groups, historical balance snapshots, more advanced payment and receipt flows | Open or scope unverified. Keep each checklist item visible until reconciled with original evidence; do not assume every current paid web option was requested or implemented. |

## Required functional modules

### Dashboard and core setup
- [x] Company profile, logo, address, Moroccan identifiers (ICE, RC, IF), and banking details
- [ ] Users, roles, permissions, activity history
- [x] Arabic/French text localization and saved language choice; static translation coverage is tested. Visual RTL/LTR review remains open; theme uses black and gold.
- [x] Sequential human-readable numbers for quotes, invoices, delivery notes, pro forma documents and credit notes; old document numbers remain intact
- [x] Editable Arabic/French settings for all five document number prefixes; preferences persist locally and travel in JSON backups
- [x] Optional shared payment terms and footer note on generated PDFs; values are escaped and follow Arabic/French document direction
- [x] Template style and optional replacement fields by sales document type (devis, facture, bon de sortie, pro forma, avoir, and customer order); explicit empty fields hide defaults, and settings persist and round-trip through backup. Android visual acceptance remains open.
- [x] Shared PDF template styles (classic, compact, framed), accent color, and saved custom PDF lines; settings are included in company profile backup data
- [x] Shareable JSON backup export, file picker restore and validated restore for local app data (encrypted backup not implemented)
- [ ] Automated scheduled backups and encrypted backup files

### Products and inventory
- [x] Product catalog with references, barcodes, and camera barcode capture in product entry and POS
- [x] Product photo gallery with up to four images per product, individual preview/removal and backward-compatible local persistence
- [x] Product gallery: add up to four photos, preview, remove individually, persist locally, and preserve the first photo for older records
- [x] Product name search and product edit flow
- [x] Offline speech search and dictation of product name, sale price and quantity into the editable product form. One field at a time, keyboard fallback, no transmission to a network recognizer, no auto-save. Compatible Android recognizer and local speech language are required; on-device microphone acceptance remains open.
- [x] Categories, brands, units, variants
- [x] Basic product purchase cost, sale price, unit margin and estimated stock margin
- [x] Auditable stock ledger for opening balances, purchases, direct sales, POS sales, delivery notes and quantity corrections; physical stock counts post only the differences and prevent replay (single main warehouse UI)
- [x] Optional quote and invoice prices per product are used automatically in the corresponding document flow; ordinary catalog price remains the POS/default price
- [x] MAD amounts use TTC-only pricing with no VAT calculation, as requested; configurable tax rules are not implemented
- [x] Invoice stock deductions are validated and recorded once; the matching invoice and delivery note do not deduct it twice, in either order
- [x] Multiple warehouse records, active warehouse selection, paired stock transfers, per-warehouse stock counts, warehouse-filtered movement ledger and persistent audit trail (normal purchase/sale/POS/delivery operations use the selected warehouse; warehouse deactivation and location/site hierarchies remain pending)
- [x] Offline XLSX/CSV/TSV product file picker and paste import with preview, valid/rejected line details, duplicate recheck, optional document prices, and warehouse-specific opening stock. The XLSX picker reads the first sheet and rejects formula rows (paste values instead); a blank template is shareable from Products. References and barcodes formatted as text preserve leading zeros. Android picker acceptance remains open.
- [x] Bulk product import/export with name search, saved product catalog, PDF catalog export with or without product photos, and offline visual search that ranks each product by its closest saved photo

### Contacts
- [x] Customer and supplier profiles with phone, separate WhatsApp number and chat shortcut, address, ICE/RC/IF, opening balances, credit limits, and payment terms
- [x] Customer and supplier account statements as shareable PDFs, including invoices, payments, credit notes and current balances
- [x] Customer and supplier opening balances are included in account debt, statements and partial settlement flows; credit ceilings are validated and enforced before credit purchases and sales
- [x] Contact payment terms are copied to new invoices and purchases; dashboard shows overdue records and links to their settlement screens
- [ ] Automatic reminders and scheduled follow-up remain pending
- [ ] Attachments, contacts, custom fields, price groups

### Sales documents
- [x] A quote-linked or standalone customer order can be delivered in successive batches. The order shows delivered, remaining-to-deliver and delivered-but-not-invoiced quantities per source line. Stock issues only on posting a batch to a selected warehouse. Each delivery note can generate one invoice without issuing stock again; the invoice records its actual source delivery and uses the normal payment/credit flow. The final delivery closes the order, or the user can explicitly cancel the undelivered remainder without erasing previous notes or invoices. Full document conversions remain available before batching and continue to work on historical orders. [ ] Verify on the final Android candidate after completing the remaining agreed options.
  - Acceptance fixture: same SKU on two lines (60 × 30 DH, 40 × 31 DH), with a 0.01 DH order discount and 100 in the selected warehouse. Deliver 40 + 20 for 1,819.99 DH; warehouse stock becomes 40 and each line has 20 left to deliver. Reload and reject 21 on either line without effects. Invoice that batch and record a 1,000 DH payment; stock remains 40 and invoice due is 819.99 DH. Deliver the last 20 + 20 for 1,220 DH; stock and undelivered quantity reach zero, and 40 remain to invoice. Reject duplicate invoicing; verify separate document links, references in both PDF languages and backup round-trip.
- [x] Quotes, delivery notes, invoices, pro forma and quote-linked customer orders. Orders can advance from confirmed through preparation to ready, then to delivered once a linked delivery note exists; a non-delivered order can be cancelled. The customer order shows linked delivery and invoice numbers and can create each missing document once. Standalone orders use a fixed customer, product, price and discount snapshot, without creating a quote; only the first posted stock document issues inventory. Native acceptance is pending. For both conversion orders, use a clean synthetic workspace: create a product at 25 DH with 8 units and a customer, save an order for one item, check stock stays at 8 and no receivable exists, issue invoice and delivery in either order, check stock and the warehouse ledger show 8 → 7 → 7, then record and verify a 10 DH payment with 15 DH remaining across reload. Verify both linked numbers, no duplicate actions and a separate cancelled order with no conversion buttons, in Arabic and French.
- [x] Customer returns create PDF credit notes, reduce open invoice balances, carry excess credit into a later POS credit sale or quote-converted invoice, and record confirmed partial cash refunds against available unapplied credit in the return history, statement PDF and financial CSV
- [x] Direct and quote-derived invoice lines support partial returns and kind-specific credit notes without creating duplicate POS return entries. Physical returns use the documented source warehouse and saved issue cost; legacy or ambiguous stock provenance allows a financial credit only.
- [x] Standalone multi-product invoice creation with stock validation and selected-warehouse deduction; available customer credit is applied automatically and invoice notes are included in PDF output
- [x] Choose whether to apply available customer credit while creating a standalone invoice; payment workspace can apply credit to a selected existing invoice. Refunds require confirmation and do not move physical cash automatically
- [x] Apply customer credit to a selected open invoice from the payments workspace after confirmation; cash refunds are recorded only after the user confirms the payout
- [x] Quote conversion to invoice, delivery note, and pro forma; payment statuses and overdue dashboard. Scheduled reminders and follow-up remain open.
- [x] Line/document discounts, notes, multi-line editing, and barcode entry; fees and section breaks remain open
- [x] With- and without-product-photo PDF output for quotes, invoices, delivery notes and credit notes; stored document dates and references carry through to exports. [ ] Android print/visual acceptance remains open.

### Purchases
- [x] Direct supplier purchase entry updates stock and records initial or partial payment; request-to-order-to-receipt and purchase-linked supplier invoice capture are available
- [x] A confirmed supplier order can be received in multiple batches, with per-line outstanding quantity, a selected warehouse, a cancelable draft, and exact centime reconciliation to the original order. The same SKU at two prices remains two separate order lines. Posting creates stock and payables only once; attaching a supplier invoice reference does not post again. Domain-tested; Android acceptance pending.
- [x] Supplier payment records, partial settlements, and purchase-linked credit notes; physical supplier returns reduce both stock and supplier debt, without changing cash or bank balances
- [x] Purchase document PDF, XLSX, and WhatsApp sharing actions for the document register
- [x] Purchase history and supplier debt reporting; period-filtered supplier comparison separates purchase totals, quantities, initial payments, settlements and credit notes in UI, PDF and Excel (broader purchase filters remain open)
- [x] Link/convert purchase requests to orders and multi-line full receipts. Each full receipt posts stock and supplier debt once. Save a supplier invoice number and date against a received receipt, including PDF and Excel, without reposting debt or stock. The partial receipt flow also has an offline Maestro scenario on the completion branch; it is not native evidence until run.

### Cash, payments and banking
- [x] Manual expenses with cash/card/bank payment
- [x] Recurring expense rules with category, weekly/monthly schedule, due-date validation, explicit payment recording, duplicate occurrence protection, cash/bank balance validation, local persistence, and backup/restore
- [x] Optional categories on direct expenses with period-filtered category totals in the activity report UI, PDF and Excel summary, and category labels in CSV/XLSX activity detail exports
- [x] Cash opening balance, manual cash in/out, and live balance tied to recorded cash customer/supplier payments, cash paid purchases, cash expenses and confirmed refunds; PDF/CSV cash history
- [x] Bank account opening balances and confirmed transfers to/from the cash register; both balances and the cash ledger update together
- [x] Import bank statement CSV files with French debit/credit headers, optional reported balance, duplicate rejection, local persistence, exact account/date/signed-amount matching with matched, unmatched, and ambiguous results, user confirmation for exact matches, and a closing-balance difference summary. Customer/supplier payments, direct and POS sales, initial purchase payments, and expenses by card or bank transfer select an account, update its balance, block bank overdrafts, and protect linked accounts from deletion.
- [x] Customer payment allocation to open invoices, supplier debt and partial payment tracking
- [x] Supplier cheque reference and due-date tracking for invoices/purchases; returned cheque, draft, and unpaid-item workflows remain open
- [x] Persist and show bank reconciliation history with timestamp, statement period, closing-balance difference, and confirmed-match count.

### POS
- [x] Product name/reference/barcode search and stock-aware cart with quantity controls; keyboard barcode scanners can submit the scanned code
- [x] Customer selection, general discount, cash/card/transfer/credit methods and checkout validation
- [x] Checkout records sales, posts stock reduction and generates a PDF receipt
- [x] Credit checkout creates an invoice receivable and records partial payments
- [x] Camera barcode scanning in product entry and POS; POS category and in-stock filters
- [x] Parked POS sales are stored in local data and backups and can be resumed or removed; POS items support the sales return flow. Physical receipt-printer integration remains open

### Projects and field operations
- [x] Local projects with editable details, protected deletion when records are linked, budgets, expenses, tasks, priorities, due dates, status, and technician time logs with hourly cost and labor totals in budget tracking
- [x] Local technician directory with name, optional phone and specialty, hourly rate, duplicate/name/rate validation; project task assignment and time logging can select a saved technician, and selected time logs copy the saved hourly rate
- [x] Local technician equipment register with editable name/category, serial number, availability status, notes, optional technician assignment, duplicate serial validation, backup/restore and category reuse chips
- [x] Payroll balances calculate earned labor from saved time-entry rate snapshots; partial cash or bank settlements cannot exceed the outstanding amount, affect the correct cash/bank balance, and remain in local storage, backup and register history without being counted again as a project expense
- [x] Date-range payroll summaries by technician with payment count, method, notes, CSV/XLSX detail export and period total in the activity report
- [x] Per-technician project work summaries honor the selected report period and group profile-linked logs separately from legacy name-only records; show hours, labor cost, work-entry count and distinct project count in the report, PDF and Excel

- [x] Offline installation/intervention requests with customer, address, optional project link and notes; schedule with a saved technician, date and time, prevent duplicate appointment starts, and retain completed/cancelled history in storage and backups. Device acceptance pending.

### Agenda and reports
- [x] Consolidated searchable agenda for scheduled field visits, project due dates and task dates, with open/closed filters. Opt-in Android reminders for scheduled field visits only (approximately 30 minutes before; subject to Android timing and permissions). Local to each device, including its preference; no customer details on the lock screen, external delivery, or calendar sync. Appointment changes, completion and cancellation reconcile queued reminders; final Android acceptance is pending.
- [x] Project task creation, editing, completion, confirmed deletion, priorities (normal, important, urgent), validated optional due dates, assignee and local file attachments; attachment metadata survives local storage and JSON backups include the file contents with per-file and total size limits
- [x] Separate sales (including credit notes), purchase, stock, cash, current receivables and current payables detail views with paginated rows and matching PDF, print, CSV and XLSX data. Activity views honor applied dates and text search; stock supports warehouse selection and cash supports in/out. Current balances support contact search and are explicitly not historical snapshots. Android print/share acceptance remains open.
- [x] Activity summary with validated date range and applied text search across customer, supplier, product, expense category, technician, cash, bank and stock records; filtered totals and PDF/CSV/XLSX exports include the applied search and period, with current debt snapshots kept clearly identified. Issued invoices are included without duplicating linked POS transactions, and historic invoices without cost records are identified as such
- [x] Supplier purchase performance comparison uses the selected purchase/payment period and exports supplier totals to PDF and Excel
- [ ] Historical balance snapshots by date (current balances and dated activity remain distinct).

## Acceptance tests required before calling a module complete
- Create, read, update and delete (with confirmation) persist after app restart.
- Search, filters, sorting and empty states work.
- Monetary totals, discounts, payments, balances and stock movements reconcile.
- Document conversion does not duplicate stock or payments.
- PDF/print/share outputs contain the correct customer, items, totals and numbering.
- Arabic and French generated PDF HTML declares the correct direction and escapes all inserted text; visual layout still needs Android review.
- Invalid inputs are rejected and no partial records are saved.
- Project task attachments are limited to 10 files per task, 5 MiB per file and 25 MiB total in a backup; they survive backup and restore.
- APK builds successfully and is installed/tested on Android.

## Status policy
A screen appearing is not proof that its controls work. A module is marked complete only after its workflows and acceptance tests pass. No live business data should be copied from the reference account.


### Android acceptance: partial supplier receiving

On a fresh synthetic ledger, confirm an order with two lines for the same product: 3 at 10.01 DH with 1.01 DH line discount, and 2 at 21.07 DH with 0.15 DH line discount, plus 2.01 DH global discount. The order total is 69.00 DH.

1. Choose the first warehouse. Save a draft for one of each line. Verify inventory and payable stay unchanged until posting. Cancel, and verify the original quantities are available again. Try a quantity over the balance and ensure no draft is created.
2. Save and post one of each line using `purchase-receipt-open`, `purchase-receipt-quantity-0`, `purchase-receipt-quantity-1`, `purchase-receipt-save`, and `purchase-receipt-post`. Verify 2 units and 29.80 DH payable. Reopen the app or restore a synthetic backup: the available balances must still be 2 and 1, not merged by product ID.
3. Receive the remaining 2 and 1 in a second warehouse. Verify warehouse stock 2 and 3, total payable 69.00 DH, and no third receipt available. Export receipt PDF/Excel and verify line amounts and reference metadata. Attach an external supplier invoice to the first receipt; stock and payable must stay unchanged.
