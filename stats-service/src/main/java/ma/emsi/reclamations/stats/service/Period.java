package ma.emsi.reclamations.stats.service;

import java.time.DateTimeException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import ma.emsi.reclamations.stats.error.ApiException;

/**
 * Période de filtrage, en jours civils du fuseau des statistiques, bornes INCLUSES
 * ({@code from} 00:00 → {@code to} + 1 jour 00:00 exclu). Une borne absente = pas de limite.
 * S'applique à la date de CRÉATION des réclamations.
 */
public record Period(LocalDate from, LocalDate to, ZoneId zone) {

    static final LocalDate MIN = LocalDate.of(2000, 1, 1);
    static final LocalDate MAX = LocalDate.of(2100, 12, 31);

    /** Analyse et valide les paramètres from / to (AAAA-MM-JJ) : 400 sinon. */
    public static Period parse(String from, String to, ZoneId zone) {
        LocalDate start = date("from", from);
        LocalDate end = date("to", to);
        if (start != null && end != null && start.isAfter(end)) {
            throw ApiException.badRequest("Période invalide : « from » (" + start + ") est après « to » (" + end + ")");
        }
        return new Period(start, end, zone);
    }

    private static LocalDate date(String name, String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        LocalDate date;
        try {
            date = LocalDate.parse(value.trim());
        } catch (DateTimeException e) {
            throw ApiException.badRequest("Date « " + name + " » invalide : format attendu AAAA-MM-JJ");
        }
        if (date.isBefore(MIN) || date.isAfter(MAX)) {
            throw ApiException.badRequest("Date « " + name + " » hors limites (" + MIN + " à " + MAX + ")");
        }
        return date;
    }

    /** Début inclus, null si pas de borne. */
    public Instant startInclusive() {
        return from == null ? null : from.atStartOfDay(zone).toInstant();
    }

    /** Fin exclue (lendemain de {@code to} à 00:00), null si pas de borne. */
    public Instant endExclusive() {
        return to == null ? null : to.plusDays(1).atStartOfDay(zone).toInstant();
    }

    public boolean contains(Instant instant) {
        if (instant == null) {
            return false;
        }
        Instant start = startInclusive();
        Instant end = endExclusive();
        return (start == null || !instant.isBefore(start)) && (end == null || instant.isBefore(end));
    }
}
