package ma.emsi.reclamations.stats.service;

import java.util.List;
import java.util.Locale;
import ma.emsi.reclamations.stats.security.CurrentUser;
import ma.emsi.reclamations.stats.web.dto.Dtos.AgentStats;
import ma.emsi.reclamations.stats.web.dto.Dtos.AgentsResponse;
import ma.emsi.reclamations.stats.web.dto.Dtos.BreakdownResponse;
import ma.emsi.reclamations.stats.web.dto.Dtos.GroupCount;
import ma.emsi.reclamations.stats.web.dto.Dtos.OverviewResponse;
import ma.emsi.reclamations.stats.web.dto.Dtos.StatusCount;
import org.springframework.stereotype.Service;

/**
 * Export CSV des statistiques (BF26) : vue d'ensemble, répartitions, agents, pour la période.
 * RFC 4180 (UTF-8, séparateur virgule, champs entre guillemets), colonnes
 * {@code section,element,indicateur,valeur}. Protégé contre l'injection de formules (comme
 * l'export IA de claim-service). AUCUNE donnée personnelle : les agents sont désignés par leur
 * numéro (« Agent n° 12 »), jamais par leur nom ni leur e-mail ; aucun client, aucun titre.
 */
@Service
public class StatsCsvExporter {

    public static final List<String> COLUMNS = List.of("section", "element", "indicateur", "valeur");

    private final StatsQueryService queries;

    public StatsCsvExporter(StatsQueryService queries) {
        this.queries = queries;
    }

    public String export(CurrentUser user, Period period) {
        StatsQueryService.requireAdmin(user);
        OverviewResponse overview = queries.overview(user, period);
        BreakdownResponse breakdown = queries.breakdown(user, period);
        AgentsResponse agents = queries.agents(user, period);

        StringBuilder csv = new StringBuilder();
        row(csv, COLUMNS.toArray(String[]::new));
        row(csv, "periode", "", "du", period.from() == null ? "" : period.from().toString());
        row(csv, "periode", "", "au", period.to() == null ? "" : period.to().toString());
        row(csv, "vue_ensemble", "", "total", number(overview.total()));
        row(csv, "vue_ensemble", "", "ouvertes", number(overview.open()));
        row(csv, "vue_ensemble", "", "resolues", number(overview.resolved()));
        row(csv, "vue_ensemble", "", "cloturees", number(overview.closed()));
        row(csv, "vue_ensemble", "", "rejetees", number(overview.rejected()));
        row(csv, "vue_ensemble", "", "delai_moyen_prise_en_charge_heures", decimal(overview.averageTakeChargeHours()));
        row(csv, "vue_ensemble", "", "delai_moyen_resolution_heures", decimal(overview.averageResolutionHours()));
        row(csv, "vue_ensemble", "", "taux_resolution", decimal(overview.resolutionRate()));
        for (StatusCount status : breakdown.byStatus()) {
            row(csv, "statut", status.status(), "reclamations", number(status.count()));
        }
        for (GroupCount category : breakdown.byCategory()) {
            row(csv, "categorie", category.name(), "reclamations", number(category.count()));
        }
        for (GroupCount service : breakdown.byService()) {
            row(csv, "service", service.name(), "reclamations", number(service.count()));
        }
        for (AgentStats agent : agents.agents()) {
            String label = "Agent n° " + agent.agentId();
            row(csv, "agent", label, "affectees", number(agent.assigned()));
            row(csv, "agent", label, "ouvertes_actuellement", number(agent.openNow()));
            agent.byStatus().forEach((status, count) -> {
                if (count > 0) {
                    row(csv, "agent", label, "statut_" + status, number(count));
                }
            });
            row(csv, "agent", label, "delai_moyen_resolution_heures", decimal(agent.averageResolutionHours()));
        }
        return csv.toString();
    }

    private static void row(StringBuilder csv, String... values) {
        for (int i = 0; i < values.length; i++) {
            if (i > 0) {
                csv.append(',');
            }
            csv.append(field(values[i]));
        }
        csv.append("\r\n");
    }

    /**
     * Champ CSV entre guillemets ; une valeur qui commence par = + - @ tabulation ou retour chariot
     * est préfixée d'une apostrophe : un tableur ne l'exécutera pas comme une formule.
     */
    static String field(String value) {
        if (value == null) {
            return "\"\"";
        }
        String safe = !value.isEmpty() && "=+-@\t\r".indexOf(value.charAt(0)) >= 0 ? "'" + value : value;
        return "\"" + safe.replace("\"", "\"\"") + "\"";
    }

    private static String number(long value) {
        return String.valueOf(value);
    }

    private static String decimal(Double value) {
        return value == null ? "" : String.format(Locale.ROOT, "%s", value);
    }
}
