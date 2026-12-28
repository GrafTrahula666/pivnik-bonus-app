package ru.pivnik.evotor.core;

/**
 * Decides which verified PIVNIK customer, if any, belongs to which open Evotor receipt.
 *
 * <p>Invariants: a binding is keyed by receipt UUID and is only ever returned for that exact UUID;
 * it is dropped when that receipt closes or is deleted, or when another receipt is opened; it
 * expires after {@link #TTL_MS}. A different customer never silently replaces the bound one: the
 * same new code has to be scanned twice within {@link #REPLACE_CONFIRM_WINDOW_MS}.
 */
public final class BindingPolicy {
    public static final long TTL_MS = 3L * 60 * 60 * 1000;
    public static final long REPLACE_CONFIRM_WINDOW_MS = 20_000;

    public enum Outcome {
        /** Customer attached to the open receipt. */
        BOUND,
        /** The same customer was already attached; nothing changed. */
        ALREADY_BOUND,
        /** Another customer is attached; scan the new code again to replace. */
        REPLACE_NEEDS_CONFIRMATION,
        /** The previous customer was replaced after a confirming second scan. */
        REPLACED,
        /** The receipt changed (or closed) while the code was being checked; nothing attached. */
        RECEIPT_CHANGED
    }

    private final BindingStore store;
    private final java.util.Set<ScanTicket> scans = new java.util.HashSet<>();

    public static final class ScanTicket {
        private String receiptUuid;
        private boolean current = true;
        private ReceiptBinding awaitingBind;
        private ScanTicket(String receiptUuid) { this.receiptUuid = receiptUuid; }
    }

    public BindingPolicy(BindingStore store) {
        this.store = store;
    }

    /** Only live requests are retained; Bridge releases each ticket in finally. */
    public synchronized ScanTicket beginScan(String receiptUuid) {
        ScanTicket ticket = new ScanTicket(receiptUuid);
        scans.add(ticket);
        return ticket;
    }

    public synchronized boolean acceptScanReceipt(ScanTicket ticket, String actualReceiptUuid) {
        if (!isScanCurrent(ticket) || actualReceiptUuid == null
                || (ticket.receiptUuid != null && !ticket.receiptUuid.equals(actualReceiptUuid))) return false;
        ticket.receiptUuid = actualReceiptUuid;
        return true;
    }

    public synchronized boolean isScanCurrent(ScanTicket ticket) {
        return ticket != null && scans.contains(ticket) && ticket.current;
    }

    public synchronized void endScan(ScanTicket ticket) { scans.remove(ticket); }

    /** A lookup is not a claim. Don't persist the candidate until the server confirms the same guest. */
    public synchronized Outcome prepareBind(ScanTicket ticket, String currentReceiptUuid,
                                             ResolvedClient client, long nowMillis) {
        if (!isScanCurrent(ticket) || ticket.awaitingBind != null) return Outcome.RECEIPT_CHANGED;
        return resolve(ticket.receiptUuid, currentReceiptUuid, client, nowMillis, ticket);
    }

    public synchronized boolean confirmBind(ScanTicket ticket, String currentReceiptUuid, String serverClientId) {
        if (!isScanCurrent(ticket) || ticket.awaitingBind == null) return false;
        ReceiptBinding candidate = ticket.awaitingBind;
        ticket.awaitingBind = null;
        if (!candidate.receiptUuid.equals(currentReceiptUuid) || !candidate.userId.equals(serverClientId)) return false;
        store.saveBinding(candidate);
        return true;
    }

    public synchronized Outcome onCustomerResolved(String scannedReceiptUuid, String currentReceiptUuid,
                                                   ResolvedClient client, long nowMillis, ScanTicket ticket) {
        if (!isScanCurrent(ticket) || !scannedReceiptUuid.equals(ticket.receiptUuid)) return Outcome.RECEIPT_CHANGED;
        return onCustomerResolved(scannedReceiptUuid, currentReceiptUuid, client, nowMillis);
    }

    /**
     * Applies a backend-confirmed customer to the receipt that was open when the code was scanned.
     *
     * @param scannedReceiptUuid receipt open at scan time
     * @param currentReceiptUuid receipt open now, after the backend answered (null if none)
     */
    public synchronized Outcome onCustomerResolved(String scannedReceiptUuid, String currentReceiptUuid,
                                                   ResolvedClient client, long nowMillis) {
        return resolve(scannedReceiptUuid, currentReceiptUuid, client, nowMillis, null);
    }

    private Outcome resolve(String scannedReceiptUuid, String currentReceiptUuid,
                            ResolvedClient client, long nowMillis, ScanTicket ticket) {
        if (scannedReceiptUuid == null || !scannedReceiptUuid.equals(currentReceiptUuid)) {
            return Outcome.RECEIPT_CHANGED;
        }
        ReceiptBinding existing = activeBinding(currentReceiptUuid, nowMillis);
        ReceiptBinding candidate = new ReceiptBinding(currentReceiptUuid, client.userId, client.displayName, nowMillis,
                client.bonusBalance, client.unlimitedBonus);
        Outcome outcome = Outcome.BOUND;
        if (existing != null && existing.userId.equals(client.userId)) {
            // Refresh display data without extending the identity's original lifetime.
            candidate = new ReceiptBinding(currentReceiptUuid, client.userId, client.displayName,
                    existing.boundAtMillis, client.bonusBalance, client.unlimitedBonus);
            outcome = Outcome.ALREADY_BOUND;
        } else if (existing != null) {
            ReceiptBinding pending = store.loadPendingReplacement();
            if (pending == null || !pending.receiptUuid.equals(currentReceiptUuid)
                    || !pending.userId.equals(client.userId) || nowMillis < pending.boundAtMillis
                    || nowMillis - pending.boundAtMillis > REPLACE_CONFIRM_WINDOW_MS) {
                store.savePendingReplacement(candidate);
                return Outcome.REPLACE_NEEDS_CONFIRMATION;
            }
            outcome = Outcome.REPLACED;
        }
        store.clearPendingReplacement();
        if (ticket == null) store.saveBinding(candidate);
        else {
            if (outcome == Outcome.REPLACED) store.clearBinding();
            ticket.awaitingBind = candidate;
        }
        return outcome;
    }

    /** The customer bound to this receipt, or null. Never answers for another receipt. */
    public synchronized ReceiptBinding bindingFor(String receiptUuid, long nowMillis) {
        if (receiptUuid == null) return null;
        return activeBinding(receiptUuid, nowMillis);
    }

    /** The bound customer currently stored, regardless of receipt. */
    public synchronized ReceiptBinding storedBinding() {
        return store.loadBinding();
    }

    /** A receipt was closed or deleted: its binding must not leak into the next sale. */
    public synchronized void onReceiptFinished(String receiptUuid) {
        for (ScanTicket ticket : scans) {
            if (ticket.receiptUuid == null || ticket.receiptUuid.equals(receiptUuid)) ticket.current = false;
        }
        ReceiptBinding binding = store.loadBinding();
        if (binding != null && binding.receiptUuid.equals(receiptUuid)) store.clearBinding();
        ReceiptBinding pending = store.loadPendingReplacement();
        if (pending != null && pending.receiptUuid.equals(receiptUuid)) store.clearPendingReplacement();
    }

    /** A new receipt was opened: anything bound to a different receipt is stale. */
    public synchronized void onReceiptOpened(String receiptUuid) {
        for (ScanTicket ticket : scans) {
            if (ticket.receiptUuid == null || !ticket.receiptUuid.equals(receiptUuid)) ticket.current = false;
        }
        ReceiptBinding binding = store.loadBinding();
        if (binding != null && !binding.receiptUuid.equals(receiptUuid)) store.clearBinding();
        ReceiptBinding pending = store.loadPendingReplacement();
        if (pending != null && !pending.receiptUuid.equals(receiptUuid)) store.clearPendingReplacement();
    }

    private ReceiptBinding activeBinding(String receiptUuid, long nowMillis) {
        ReceiptBinding binding = store.loadBinding();
        if (binding == null) return null;
        if (isExpired(binding, nowMillis)) {
            clearAll();
            return null;
        }
        return binding.receiptUuid.equals(receiptUuid) ? binding : null;
    }

    private static boolean isExpired(ReceiptBinding binding, long nowMillis) {
        long age = nowMillis - binding.boundAtMillis;
        return age < 0 || age > TTL_MS;
    }

    private void clearAll() {
        store.clearBinding();
        store.clearPendingReplacement();
    }
}
