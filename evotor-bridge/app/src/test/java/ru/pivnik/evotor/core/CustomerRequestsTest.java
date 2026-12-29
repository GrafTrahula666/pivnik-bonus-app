package ru.pivnik.evotor.core;

import java.net.SocketTimeoutException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.Test;
import static org.junit.Assert.*;

public class CustomerRequestsTest {
    private static final String RECEIPT = "11111111-aaaa-4aaa-8aaa-111111111111";
    private static final ResolveResult GUEST = ResolveResult.customerReply(200,
            "{\"client\":{\"id\":\"1\"},\"wallet\":{\"balance\":1000,\"unlimited\":false}}");

    @Test public void aLookupOrAnotherReceiptsReplyCannotConfirmTheSameCustomer() {
        String customer = "\"client\":{\"id\":\"1\"}";
        String matching = "{" + customer + ",\"receiptUuid\":\"" + RECEIPT + "\"}";
        assertEquals(ResolveResult.Kind.FOUND, ResolveResult.customerReply(200, matching, RECEIPT).kind);
        for (String invalid : new String[] { "{" + customer + "}", matching.replace(RECEIPT,"other"),
                "{" + customer + ",\"receiptUuid\":null}", matching.replace(customer,customer+",\"error\":\"failed\"") }) {
            assertEquals(ResolveResult.Kind.INVALID_RESPONSE, ResolveResult.customerReply(200, invalid, RECEIPT).kind);
        }
    }

    @Test(timeout = 5000) public void stalledLookupCannotHoldTheCheckoutWorkerOrPublishALateResult() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        AtomicInteger retries = new AtomicInteger();
        try {
            ResolveResult reply = CustomerRequests.resolve(() -> {
                // Simulate an Android transport that ignores interruption until a socket read returns.
                while (true) {
                    try { if (release.await(2, TimeUnit.SECONDS)) break; }
                    catch (InterruptedException ignored) { }
                }
                return ResolveResult.unavailable();
            }, () -> { retries.incrementAndGet(); return GUEST; }, 250);
            assertSame(GUEST, reply);
            assertEquals(1, retries.get());
        } finally { release.countDown(); }
    }

    @Test public void onlyTimeoutGetsOneAlternateLookup() {
        for (ResolveResult expected : new ResolveResult[] { GUEST, ResolveResult.customerReply(401, null),
                ResolveResult.customerReply(403, null), ResolveResult.customerReply(404, null),
                ResolveResult.customerReply(429, null), ResolveResult.customerReply(503, "{}"),
                ResolveResult.customerReply(200, "{"), ResolveResult.customerReply(405,
                "{\"errors\":[{\"code\":2003,\"reason\":\"The application is not applied to this device\"}]}") }) {
            AtomicInteger retries = new AtomicInteger();
            assertSame(expected, CustomerRequests.resolve(() -> expected, () -> {
                retries.incrementAndGet(); return GUEST;
            }, 1000));
            assertEquals(0, retries.get());
        }
        AtomicInteger attempts = new AtomicInteger();
        assertEquals(ResolveResult.Kind.TIMEOUT, CustomerRequests.resolve(() -> {
            attempts.incrementAndGet(); throw new SocketTimeoutException();
        }, () -> { attempts.incrementAndGet(); throw new SocketTimeoutException(); }, 1000).kind);
        assertEquals(2, attempts.get());
        assertEquals(ResolveResult.Kind.PROXY_ERROR,
                ResolveResult.customerReply(405, "{\"errors\":[{\"code\":2003}]}").kind);
        assertEquals(ResolveResult.Kind.INVALID_RESPONSE, ResolveResult.customerReply(200, "{}").kind);
        assertEquals(ResolveResult.Kind.RATE_LIMITED, ResolveResult.customerReply(429, "{}").kind);
    }

    @Test public void noOptimisticBindingOnWrongClientInterruptedScanOrLateReply() {
        BindingPolicy policy = new BindingPolicy(new MemoryBindingStore());
        for (String failure : new String[] { "wrong", "closed", "changed", "timeout" }) {
            BindingPolicy.ScanTicket ticket = policy.beginScan(RECEIPT);
            assertEquals(BindingPolicy.Outcome.BOUND, policy.prepareBind(ticket, RECEIPT, GUEST.client, 1000));
            assertNull(policy.storedBinding());
            if ("closed".equals(failure)) policy.onReceiptFinished(RECEIPT);
            if ("timeout".equals(failure)) policy.endScan(ticket);
            assertFalse(policy.confirmBind(ticket, "changed".equals(failure) ? "other" : RECEIPT,
                    "wrong".equals(failure) ? "2" : "1"));
            assertNull(policy.storedBinding());
            policy.endScan(ticket);
        }
    }

    @Test public void confirmedBindingKeepsWalletAndReplacementStillRequiresTwoScans() {
        BindingPolicy policy = new BindingPolicy(new MemoryBindingStore());
        BindingPolicy.ScanTicket ticket = policy.beginScan(RECEIPT);
        assertEquals(BindingPolicy.Outcome.BOUND, policy.prepareBind(ticket, RECEIPT, GUEST.client, 1000));
        assertTrue(policy.confirmBind(ticket, RECEIPT, "1"));
        assertFalse(policy.confirmBind(ticket, RECEIPT, "1"));
        policy.endScan(ticket);
        assertEquals(Long.valueOf(1000), policy.bindingFor(RECEIPT, 2000).bonusBalance);
        ResolvedClient other = new ResolvedClient("2", "Other");
        ticket = policy.beginScan(RECEIPT);
        assertEquals(BindingPolicy.Outcome.REPLACE_NEEDS_CONFIRMATION, policy.prepareBind(ticket, RECEIPT, other, 3000));
        assertFalse(policy.confirmBind(ticket, RECEIPT, "2"));
        assertEquals("1", policy.storedBinding().userId);
        policy.endScan(ticket);
        ticket = policy.beginScan(RECEIPT);
        assertEquals(BindingPolicy.Outcome.REPLACED, policy.prepareBind(ticket, RECEIPT, other, 4000));
        assertNull(policy.storedBinding());
        assertTrue(policy.confirmBind(ticket, RECEIPT, "2"));
        assertEquals("2", policy.storedBinding().userId);
        policy.endScan(ticket);
    }
}
