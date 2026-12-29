package ru.pivnik.evotor.core;

import org.json.JSONException;
import org.json.JSONObject;

/** Outcome of asking the PIVNIK backend who a scanned code belongs to. */
public final class ResolveResult {
    public enum Kind {
        /** Backend confirmed a customer. */
        FOUND,
        /** Backend answered: no such (or revoked) code. */
        NOT_FOUND,
        /** The till's credential was refused (401/403/428). */
        UNAUTHORIZED,
        /** Rate limited (429). */
        RATE_LIMITED,
        /** The receipt was already settled for another client (409). */
        CONFLICT,
        TIMEOUT,
        PROXY_ERROR,
        INVALID_RESPONSE,
        /** No connection, timeout, 5xx or an unreadable answer. Sale continues without PIVNIK. */
        UNAVAILABLE
    }

    public final Kind kind;
    public final ResolvedClient client;

    private ResolveResult(Kind kind, ResolvedClient client) {
        this.kind = kind;
        this.client = client;
    }

    public static ResolveResult unavailable() {
        return new ResolveResult(Kind.UNAVAILABLE, null);
    }

    public static ResolveResult timeout() {
        return new ResolveResult(Kind.TIMEOUT, null);
    }

    public static ResolveResult proxyError() {
        return new ResolveResult(Kind.PROXY_ERROR, null);
    }

    public static ResolveResult customerReply(int status, String body) {
        return customerReply(status, body, null);
    }

    public static ResolveResult customerReply(int status, String body, String expectedReceipt) {
        if (status != 429 && !ProxyDiagnostic.hint(body).isEmpty()) return proxyError();
        ResolveResult result = parse(status, body, expectedReceipt);
        if (status == 200 && result.kind != Kind.FOUND) return new ResolveResult(Kind.INVALID_RESPONSE, null);
        return result;
    }

    /**
     * Interprets the device resolve/bind answer:
     * {@code {"qrToken","shortCode","client":{"id","firstName",...}}} on 200, {@code {"error"}} otherwise.
     */
    public static ResolveResult fromHttp(int status, String body) {
        return parse(status, body, null);
    }

    private static ResolveResult parse(int status, String body, String expectedReceipt) {
        if (status == 404) return new ResolveResult(Kind.NOT_FOUND, null);
        if (status == 401 || status == 403 || status == 428) return new ResolveResult(Kind.UNAUTHORIZED, null);
        if (status == 429) return new ResolveResult(Kind.RATE_LIMITED, null);
        if (status == 409) return new ResolveResult(Kind.CONFLICT, null);
        if (status != 200 || body == null) return unavailable();
        try {
            JSONObject answer = new JSONObject(body);
            if (answer.has("error") || answer.has("errors")) return unavailable();
            if (expectedReceipt != null && !expectedReceipt.equals(answer.opt("receiptUuid"))) return unavailable();
            JSONObject client = answer.optJSONObject("client");
            if (client == null) return unavailable();
            String id = client.optString("id", "");
            String name = client.optString("firstName", "");
            JSONObject wallet = answer.optJSONObject("wallet");
            Long balance = null;
            boolean unlimited = false;
            if (answer.has("wallet")) {
                if (wallet == null || !wallet.has("balance") || !wallet.has("unlimited")
                        || !(wallet.get("unlimited") instanceof Boolean)) return unavailable();
                String rawBalance = String.valueOf(wallet.get("balance"));
                if (!rawBalance.matches("[0-9]{1,16}")) return unavailable();
                balance = Long.parseLong(rawBalance);
                unlimited = wallet.getBoolean("unlimited");
            }
            return new ResolveResult(Kind.FOUND, new ResolvedClient(id, name, balance, unlimited));
        } catch (JSONException | IllegalArgumentException error) {
            return unavailable();
        }
    }
}
