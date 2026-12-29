package ru.pivnik.evotor.core;

import java.io.IOException;
import java.net.SocketTimeoutException;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** Bounds time on the serial checkout worker even during DNS, writes or a trickling response. */
public final class CustomerRequests {
    // At most a stalled lookup, its read-only retry and one bind. Never queue a stale POST.
    private static final ThreadPoolExecutor IO = new ThreadPoolExecutor(0, 3, 15, TimeUnit.SECONDS,
            new SynchronousQueue<>(), task -> {
                Thread thread = new Thread(task, "PivnikCustomerIO");
                thread.setDaemon(true);
                return thread;
            });

    private CustomerRequests() {}

    /** Only an unanswered lookup may use the second read. Never retry a refusal or a write. */
    public static ResolveResult resolve(Callable<ResolveResult> primary, Callable<ResolveResult> alternate, int timeoutMs) {
        ResolveResult first = request(primary, timeoutMs);
        return first.kind == ResolveResult.Kind.TIMEOUT ? request(alternate, timeoutMs) : first;
    }

    public static ResolveResult request(Callable<ResolveResult> exchange, int timeoutMs) {
        try {
            return await(exchange, timeoutMs);
        } catch (SocketTimeoutException timeout) {
            return ResolveResult.timeout();
        } catch (Exception unavailable) {
            return ResolveResult.unavailable();
        }
    }

    /** The submitted operation only returns data. Binding and UI changes stay on the caller. */
    public static <T> T await(Callable<T> exchange, int timeoutMs) throws Exception {
        Future<T> pending;
        try {
            pending = IO.submit(exchange);
        } catch (RejectedExecutionException busy) {
            throw new IOException("Сервис занят. Повторите проверку позже.");
        }
        try {
            return pending.get(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (TimeoutException timeout) {
            pending.cancel(true);
            throw new SocketTimeoutException("Время ожидания ответа кассы истекло.");
        } catch (InterruptedException stopped) {
            pending.cancel(true);
            Thread.currentThread().interrupt();
            throw stopped;
        } catch (ExecutionException failed) {
            Throwable cause = failed.getCause();
            if (cause instanceof Exception) throw (Exception) cause;
            throw new IOException("Не удалось проверить ответ кассы.", cause);
        }
    }
}
