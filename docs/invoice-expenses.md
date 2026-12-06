# Uploaded invoices as weekly expenses

The saved **Total** of each invoice, including GST, supplies **Sales → Weekly report → Cost of goods** for that invoice’s selected location and Monday–Sunday bundle. Invoice date and upload date do not override the selected bundle, and a Sunday invoice does not roll forward like a placed order.

New uploads automatically use OpStack intelligence after local preparation when enabled, configured, permitted and within the company allowance. The review displays extraction warnings and retains manual corrections. Unique detected supplier names use the company’s canonical saved name, ignoring case, punctuation and legal suffixes; ambiguous matches stay unchanged. GST uses the printed tax amount, preserving mixed-tax amounts and known zeroes. Missing GST is unknown. Invoice numbers retain leading zeroes and punctuation; payment references are excluded. Reopening saved invoices never triggers a paid read. Failures retain local results without automatic retries. See [Intelligence](ai-assistance.md) for source limits and explicit re-reading.

- Add saved invoice totals once. Placed-order amounts are reference information and are not added to financial Cost of goods.
- A week with no saved invoices has $0 in invoice expense. An explicit zero invoice is valid.
- An invoice with no total leaves full Cost of goods, expense percentage and profit unavailable. The known subtotal and count of missing totals remain visible; enter the missing total in the invoice to complete the figures.
- Preserve confirmed net cost transfers, Labour, Op Ex and R&O as separate existing costs. Platform fees stay separate from profit.

Weekly report cards, the quarter/YTD Overview, Reporting financial totals, exports, rankings, Home’s weekly financial panel and scheduled intelligence financial reports share this calculation. YTD and other financial periods use whole selected weekly invoice bundles rather than inventing daily allocations.

Saving, correcting, moving or deleting an invoice changes live calculated totals on the next refresh. Reads do not copy invoice amounts into weekly entries, change report revisions or send supplier messages. Open report drafts keep their unsaved sales and other expense fields while invoice costs refresh. Invoice changes notify other open tabs; ordinary refresh/reload also reads current saved invoices.

In the scanner’s **Invoice details**, **Choose supplier** offers a searchable list
of saved suppliers for the selected company. Choosing one replaces the editable
supplier name and refreshes the ordinary price comparison. The scanned name
remains available for manual correction, including suppliers outside the list.
Nothing saves or changes stock prices until the normal confirmation. The list
is read-only, requires invoice viewing and editing, and returns only supplier
IDs/names without granting catalogue or supplier-management access. A failed
list request leaves manual entry available, with an explicit retry. Late
responses never overwrite a typed name or an unrelated invoice/context.

Invoice details and **Open invoice** links require `invoices.view`. Financial viewers without that permission receive only the aggregate cost and counts. Existing invoice editing, CSRF, file access, revision conflicts, duplicate-file protection and company/location controls remain in place.

**Invoice scanner → Weekly bundles → Download bundle** downloads one ZIP of all
original invoice images and PDFs saved in the expanded week. It uses the selected
location and bundle week, rather than printed invoice dates. Original bytes are
preserved; each safe filename includes its saved supplier name and original upload
name, with a number keeping repeated names separate (for example
`0001-Oroso Poultry-invoice.pdf`). Missing supplier names use `Unknown supplier`;
long names are shortened to fit safely. Corrected saved supplier names are used
on the next download without renaming stored files. Readers
with `invoices.view` can download without invoice-editing or stock permissions.

The server pins the saved originals briefly under the location's existing queue,
then streams the ZIP without holding invoice writes or buffering the whole week.
Moves/deletions after that snapshot do not truncate it. All file handles close on
completion, error or cancellation. Missing/damaged originals fail the download
instead of silently omitting a file. Context changes cancel the browser request;
the endpoint also checks the requested location. Downloads are private, uncached
reads and never modify invoices, expenses, prices or orders or contact providers.

## Stock transfer receipts in weekly bundles

Every **received** stock transfer files a **transfer receipt** in both stores' Weekly bundles (`transfer-receipts.js`): *Transfer to …* for the sending store and *Transfer from …* for the receiving store, numbered `TR-` plus the first eight characters of the transfer ID. The receipt goes in the Monday–Sunday week its cost is counted in Net transfers (the transfer date — never the day it was received or corrected; legacy transfers without a transfer date use the day they were received — with Sunday moving to the next Monday like other transfer costs), so the bundle and the weekly report agree. Sent-but-not-received and cancelled transfers have no receipt.

- Receipts are worked out from the saved transfer record on every read (nothing extra is stored), so a corrected transfer date moves the receipt and a cancelled transfer never shows one.
- They never add to invoice totals: the bundle total, Cost of goods and every other invoice reader stay invoice-only, and transfer costs keep counting through Net transfers. Only the bundles screen asks for them (`GET /api/invoices?receipts=1`), and a week with only transfers still gets a bundle.
- **View** opens the receipt PDF (`GET /api/invoices/transfer-receipts/:transferId?location=`, invoice viewing, private/no-store; 404 for transfers that are not received or not at the selected store). **Download bundle** adds each week's receipt PDFs after the invoice originals.
- The PDF (built by the dependency-free `simple-pdf.js`, deterministic, Latin-1 text with unsupported characters shown as ?) lists the store, from/to stores and companies, transfer date, who sent and received it and when, the bundle week, each item with SKU, unit, quantity, unit cost and line total, the cost moved out of or into the store (or that costs were not moved), and the notes.
- Receipts are hidden when the network's transfers permission is switched off.

Daily sales, forecast revenue, ordering budgets, legacy Home order metrics, stock counts/usage and placed orders retain their existing sources. Invoice price changes still require the existing explicit price confirmation.

Explicitly confirmed stock price changes also update the effective price in the latest order containing each item at every location in that company. History, budgets and placed-order reference costs use those revised totals, while financial Cost of goods still includes saved invoices only. Original order snapshots and sent messages remain available unchanged; confirmation never resends them. See [Order history](order-history.md).
