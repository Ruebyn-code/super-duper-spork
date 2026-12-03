# Order confirmation to the location sender

Every new live order sends one separate confirmation email to that location’s saved **Verified sender email**. Use **Locations → Edit location → Sending** to save the Resend key and verified sender address and enable **Automatically email this location’s orders**. No mailbox connection or additional API key is required. Sender addresses should be able to receive mail if you want the confirmation in their inbox.

The message confirms that the order was saved in OpStack. It includes the company and location, reference, ordering user, Melbourne save time, all suppliers’ items, estimated prices and totals, notes and supplier sending status. Unknown prices stay pending. A supplier service accepting a request does not confirm supplier receipt. Platform orders clearly say that they still need finishing in the supplier platform.

Supplier emails remain separate and contain only that supplier’s items, without prices. The confirmation uses a fixed full-order summary rather than the editable supplier template. It is not a BCC copy and is sent once per order, even if there are several suppliers or some could not be sent.

The existing location email enablement, sender and Resend key apply. Missing settings skip the confirmation, provider rejection is failed, and network errors or timeouts remain unconfirmed. These outcomes do not undo the saved order, clear supplier results or make the app claim delivery. The order delivery panel shows the confirmation’s status without exposing private credentials or the sender address.

The server atomically saves the order before supplier sending and saves final supplier results with a pending confirmation before calling Resend. A stable hash of the network, company, location and immutable order reference is used as the provider idempotency key. A repeated request, concurrent retry, read, restored cart result or manual history entry never sends another confirmation. An interrupted pending send is not automatically retried; check Resend before placing another order. Deletion is blocked while supplier sending or confirmation is pending so completion cannot resurrect a deleted record.

Only normal new order placement sends these emails. Existing orders are not backfilled. Viewing, editing sending settings, deleting history, importing invoices, invoice price confirmation and sales reporting never send order confirmations.

## Stress test

`email-stress.test.js` places orders from many locations at the same moment (8 locations × 4 orders × 3 emailing suppliers by default) against a fake email service with random 5–60 ms latency, ~8% rejections and ~4% dropped connections; nothing is ever sent. It checks every order saves once with a unique order number, each supplier is emailed once per order and each order sends one confirmation, every email uses its own store's sender and key (confirmations only to that store), idempotency keys never repeat, failures are recorded without failing the order, and retrying every request at once sends nothing more. Run larger loads with `EMAIL_STRESS_LOCATIONS=60 EMAIL_STRESS_ORDERS=10 node --test email-stress.test.js` (600 orders / 2,400 emails passed in about 7 s).
