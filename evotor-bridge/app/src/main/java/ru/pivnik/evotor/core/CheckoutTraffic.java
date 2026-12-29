package ru.pivnik.evotor.core;

import java.util.concurrent.TimeUnit;

/** Give checkout priority between recovery items. Never hold the monitor during I/O. */
public final class CheckoutTraffic {
    public interface Turn extends AutoCloseable {
        @Override void close();
    }

    private int checkouts;
    private boolean recovering;

    /** A single stalled recovery must not block a new sale indefinitely. Worker threads only. */
    public synchronized Turn checkout(long graceMillis) throws InterruptedException {
        checkouts++;
        long remaining = TimeUnit.MILLISECONDS.toNanos(graceMillis);
        long deadline = System.nanoTime() + remaining;
        try {
            while (recovering && remaining > 0) {
                TimeUnit.NANOSECONDS.timedWait(this, remaining);
                remaining = deadline - System.nanoTime();
            }
        } catch (InterruptedException stopped) {
            finishCheckout();
            throw stopped;
        }
        return this::finishCheckout;
    }

    public synchronized Turn recoveryItem() throws InterruptedException {
        while (checkouts > 0 || recovering) wait();
        recovering = true;
        return this::finishRecovery;
    }

    private synchronized void finishCheckout() {
        checkouts--;
        notifyAll();
    }

    private synchronized void finishRecovery() {
        recovering = false;
        notifyAll();
    }
}
