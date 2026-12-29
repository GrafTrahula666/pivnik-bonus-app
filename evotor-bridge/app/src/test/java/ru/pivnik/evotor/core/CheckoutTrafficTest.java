package ru.pivnik.evotor.core;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import static org.junit.Assert.*;

public class CheckoutTrafficTest {
    @Test(timeout = 5000) public void checkoutYieldsOnlyToTheCurrentItemAndResumesRecoveryOnFailure() throws Exception {
        CheckoutTraffic traffic = new CheckoutTraffic();
        ExecutorService worker = Executors.newSingleThreadExecutor();
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch joined = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        try {
            Future<?> checkout;
            try (CheckoutTraffic.Turn first = traffic.recoveryItem()) {
                checkout = worker.submit(() -> {
                    started.countDown();
                    try (CheckoutTraffic.Turn turn = traffic.checkout(3000)) {
                        joined.countDown();
                        release.await();
                        throw new java.io.IOException("proxy unavailable");
                    } catch (java.io.IOException expected) {
                        return null;
                    }
                });
                assertTrue(started.await(1, TimeUnit.SECONDS));
                assertFalse(joined.await(100, TimeUnit.MILLISECONDS));
            }
            assertTrue(joined.await(1, TimeUnit.SECONDS));
            release.countDown();
            checkout.get(1, TimeUnit.SECONDS);
            try (CheckoutTraffic.Turn resumed = traffic.recoveryItem()) { assertNotNull(resumed); }
        } finally {
            release.countDown();
            worker.shutdownNow();
        }
    }

    @Test(timeout = 5000) public void hungStatusCannotHoldScanAndNoSecondStatusStartsWhileScanning() throws Exception {
        CheckoutTraffic traffic = new CheckoutTraffic();
        ExecutorService worker = Executors.newSingleThreadExecutor();
        CountDownLatch ready = new CountDownLatch(1), sent = new CountDownLatch(1);
        try {
            CheckoutTraffic.Turn hung = traffic.recoveryItem();
            Future<?> next;
            try (CheckoutTraffic.Turn scan = traffic.checkout(50)) {
                hung.close();
                next = worker.submit(() -> {
                    ready.countDown();
                    try (CheckoutTraffic.Turn item = traffic.recoveryItem()) { sent.countDown(); }
                    return null;
                });
                assertTrue(ready.await(1, TimeUnit.SECONDS));
                assertFalse(sent.await(100, TimeUnit.MILLISECONDS));
            }
            next.get(1, TimeUnit.SECONDS);
            assertEquals(0, sent.getCount());
        } finally { worker.shutdownNow(); }
    }
}
