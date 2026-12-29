package ru.pivnik.evotor.core;

/** Short one-line notices for the bartender. Only the normal case is "PIVNIK ✓ <name>". */
public final class IndicatorText {
    private IndicatorText() {}

    public static String forBinding(BindingPolicy.Outcome outcome, ResolvedClient client, String boundName) {
        switch (outcome) {
            case BOUND:
            case ALREADY_BOUND:
                return "PIVNIK ✓ " + client.displayName + balance(client);
            case REPLACED:
                return "PIVNIK ✓ " + client.displayName + " (замена)" + balance(client);
            case REPLACE_NEEDS_CONFIRMATION:
                return "PIVNIK: чек уже за " + boundName + ". Для замены отсканируйте QR ещё раз";
            case RECEIPT_CHANGED:
            default:
                return "PIVNIK: чек сменился — отсканируйте QR снова";
        }
    }

    private static String balance(ResolvedClient client) {
        if (client.bonusBalance == null) return " • баланс недоступен";
        return client.unlimitedBonus ? " • баллы: без лимита" : " • баллы: " + client.bonusBalance;
    }

    public static String forFailure(ResolveResult.Kind kind) {
        switch (kind) {
            case NOT_FOUND:
                return "PIVNIK: поиск вернул HTTP 404. Проверьте код клиента и подключение кассы.";
            case UNAUTHORIZED:
                return "PIVNIK: касса не авторизована. Проверьте подключение.";
            case RATE_LIMITED:
                return "PIVNIK: слишком часто — повторите позже";
            case TIMEOUT:
                return "PIVNIK: истекло время поиска клиента. Повторите сканирование.";
            case PROXY_ERROR:
                return "PIVNIK: ошибка шлюза Эвотора. Проверьте подключение кассы.";
            case INVALID_RESPONSE:
                return "PIVNIK: получен некорректный ответ при поиске клиента.";
            case CONFLICT:
                return "PIVNIK: данные изменились или чек принадлежит другому клиенту. Проверьте QR.";
            case UNAVAILABLE:
            default:
                return "PIVNIK: нет связи. Проверьте клиента в этом чеке.";
        }
    }

    public static String noOpenReceipt() {
        return "PIVNIK: сначала добавьте товар в чек";
    }

    public static String bindFailed(ResolveResult.Kind kind) {
        if (kind == ResolveResult.Kind.CONFLICT || kind == ResolveResult.Kind.RATE_LIMITED
                || kind == ResolveResult.Kind.PROXY_ERROR || kind == ResolveResult.Kind.UNAUTHORIZED) return forFailure(kind);
        return "PIVNIK: привязка не подтверждена. Проверьте клиента ещё раз в этом чеке. Не повторяйте оплату.";
    }

    public static String notConfigured() {
        return "PIVNIK: мост не настроен — продажа без привязки";
    }
}
