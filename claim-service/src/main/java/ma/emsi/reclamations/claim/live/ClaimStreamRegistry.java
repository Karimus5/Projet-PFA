package ma.emsi.reclamations.claim.live;

import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import ma.emsi.reclamations.claim.access.ClaimAccess;
import ma.emsi.reclamations.claim.access.ClaimAccessPolicy;
import ma.emsi.reclamations.claim.domain.Claim;
import ma.emsi.reclamations.claim.domain.ClaimRepository;
import ma.emsi.reclamations.claim.error.ApiException;
import ma.emsi.reclamations.claim.security.CurrentUser;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.SmartLifecycle;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * Flux SSE ouverts sur le détail des réclamations (étape R) : abonnement, diffusion filtrée,
 * signal de présence, expiration, nettoyage et arrêt propre.
 *
 * <p>Règles :
 * <ul>
 *   <li>Visibilité = celle de l'API : vérifiée à l'ouverture (par le contrôleur, 404) puis
 *       REVÉRIFIÉE en base à chaque événement et à chaque signal de présence ; un flux qui ne
 *       voit plus la réclamation (réaffectation, agent détaché) reçoit {@code access-revoked} et
 *       se ferme. Les événements {@link LiveUpdate.Audience#STAFF_ONLY} ne partent jamais vers
 *       un client.</li>
 *   <li>Non bloquant : tous les envois passent par UN fil dédié (ordre conservé) avec une file
 *       bornée ; une écriture qui échoue ferme seulement ce flux. Une action de l'utilisateur ne
 *       peut ni attendre ni échouer à cause d'un flux.</li>
 *   <li>Durée de vie : {@code maxDuration} (15 min), réduite à l'expiration du jeton si elle
 *       arrive avant ({@code token-expired}) ; le client se reconnecte, la gateway revérifie alors
 *       le jeton. Au plus {@code maxStreamsPerUser} flux par utilisateur (le plus ancien reçoit
 *       {@code replaced}) et {@code maxStreams} au total (503).</li>
 *   <li>Arrêt : {@link #stop()} ferme tous les flux ({@code shutdown}) AVANT l'arrêt progressif de
 *       Tomcat (phase plus haute), qui sinon attendrait ces requêtes sans fin.</li>
 *   <li>Une seule instance du service : le registre est en mémoire (limite documentée).</li>
 * </ul>
 */
@Component
public class ClaimStreamRegistry implements SmartLifecycle {

    /** Événements de contrôle : le flux est fermé juste après. */
    public static final String READY = "ready";
    public static final String ACCESS_REVOKED = "access-revoked";
    public static final String TOKEN_EXPIRED = "token-expired";
    public static final String STREAM_EXPIRED = "stream-expired";
    public static final String REPLACED = "replaced";
    public static final String SHUTDOWN = "shutdown";

    private static final Logger log = LoggerFactory.getLogger(ClaimStreamRegistry.class);

    private final ClaimRepository claims;
    private final ClaimAccess access;
    private final TransactionTemplate readOnly;
    private final LiveUpdateProperties properties;
    private final Clock clock;

    private final Map<Long, Subscription> subscriptions = new ConcurrentHashMap<>();
    private final AtomicLong ids = new AtomicLong();
    private final Object openLock = new Object();
    private final ThreadPoolExecutor sender;
    private final ScheduledExecutorService scheduler;
    private volatile boolean running;

    @Autowired
    public ClaimStreamRegistry(ClaimRepository claims, ClaimAccess access, PlatformTransactionManager transactions,
                               LiveUpdateProperties properties) {
        this(claims, access, transactions, properties, Clock.systemUTC());
    }

    ClaimStreamRegistry(ClaimRepository claims, ClaimAccess access, PlatformTransactionManager transactions,
                        LiveUpdateProperties properties, Clock clock) {
        this.claims = claims;
        this.access = access;
        this.readOnly = new TransactionTemplate(transactions);
        this.readOnly.setReadOnly(true);
        this.properties = properties;
        this.clock = clock;
        this.sender = new ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS,
                new ArrayBlockingQueue<>(properties.queueCapacity()), runnable -> {
                    Thread thread = new Thread(runnable, "claim-live-sender");
                    thread.setDaemon(true);
                    return thread;
                });
        this.scheduler = Executors.newSingleThreadScheduledExecutor(runnable -> {
            Thread thread = new Thread(runnable, "claim-live-heartbeat");
            thread.setDaemon(true);
            return thread;
        });
    }

    // --- Ouverture -------------------------------------------------------------------------------

    /**
     * Ouvre un flux pour une réclamation dont la visibilité a DÉJÀ été vérifiée par l'appelant.
     *
     * @param tokenExpiresAt expiration du jeton (en-tête X-Token-Expires-At de la gateway), null si inconnue
     */
    public SseEmitter open(CurrentUser user, Long claimId, Instant tokenExpiresAt) {
        if (!running) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Mises à jour en direct indisponibles (arrêt en cours)");
        }
        Instant now = clock.instant();
        Instant deadline = now.plus(properties.maxDuration());
        String deadlineEvent = STREAM_EXPIRED;
        if (tokenExpiresAt != null && tokenExpiresAt.isBefore(deadline)) {
            deadline = tokenExpiresAt;
            deadlineEvent = TOKEN_EXPIRED;
        }
        // Délai de secours du conteneur : la fermeture normale vient du signal de présence.
        long timeout = Math.max(1, Duration.between(now, deadline).plus(properties.heartbeat()).toMillis());
        Subscription subscription = new Subscription(ids.incrementAndGet(), user, claimId,
                new SseEmitter(timeout), now, deadline, deadlineEvent);

        List<Subscription> replaced = new ArrayList<>();
        synchronized (openLock) {
            if (subscriptions.size() >= properties.maxStreams()) {
                throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
                        "Trop de flux ouverts ; actualisation périodique conseillée");
            }
            List<Subscription> mine = subscriptions.values().stream()
                    .filter(s -> sameUser(s.user, user))
                    .sorted(Comparator.comparingLong(Subscription::id))
                    .toList();
            int excess = mine.size() - properties.maxStreamsPerUser() + 1;
            for (int i = 0; i < excess; i++) {
                replaced.add(mine.get(i));
                subscriptions.remove(mine.get(i).id);
            }
            subscriptions.put(subscription.id, subscription);
        }
        replaced.forEach(old -> execute(() -> close(old, REPLACED)));

        SseEmitter emitter = subscription.emitter;
        emitter.onCompletion(() -> forget(subscription));
        emitter.onTimeout(() -> {
            forget(subscription);
            emitter.complete();
        });
        emitter.onError(error -> forget(subscription));
        // Premier événement : confirme l'ouverture (et fait partir les en-têtes à travers la gateway).
        send(subscription, SseEmitter.event().name(READY).data(Map.of("claimId", claimId), MediaType.APPLICATION_JSON));
        if (!deadline.isAfter(now)) {
            execute(() -> close(subscription, subscription.deadlineEvent));
        }
        return emitter;
    }

    private static boolean sameUser(CurrentUser a, CurrentUser b) {
        return Objects.equals(a.id(), b.id()) && a.role() == b.role();
    }

    // --- Diffusion -------------------------------------------------------------------------------

    /** Diffuse un événement aux flux de la réclamation (asynchrone, ne lève jamais). */
    public void broadcast(LiveUpdate update) {
        execute(() -> deliver(update));
    }

    private void deliver(LiveUpdate update) {
        List<Subscription> targets = forClaim(update.claimId());
        if (targets.isEmpty()) {
            return;
        }
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("type", update.type().wireName());
        data.put("claimId", update.claimId());
        if (update.itemId() != null) {
            data.put("itemId", update.itemId());
        }
        Map<Long, Boolean> visible = visibility(update.claimId(), targets);
        for (Subscription subscription : targets) {
            if (!visible.getOrDefault(subscription.id, false)) {
                close(subscription, ACCESS_REVOKED);
            } else if (update.audience() == LiveUpdate.Audience.STAFF_ONLY && !subscription.user.role().isStaff()) {
                // commentaire interne, retour sur l'IA : jamais vers un client
            } else {
                send(subscription, SseEmitter.event().name(update.type().wireName()).data(data, MediaType.APPLICATION_JSON));
            }
        }
    }

    // --- Signal de présence, expiration, revérification de l'accès ------------------------------

    void heartbeat() {
        Instant now = clock.instant();
        Map<Long, List<Subscription>> byClaim = new LinkedHashMap<>();
        for (Subscription subscription : List.copyOf(subscriptions.values())) {
            if (!subscription.deadline.isAfter(now)) {
                close(subscription, subscription.deadlineEvent);
            } else {
                byClaim.computeIfAbsent(subscription.claimId, id -> new ArrayList<>()).add(subscription);
            }
        }
        byClaim.forEach((claimId, targets) -> {
            Map<Long, Boolean> visible = visibility(claimId, targets);
            for (Subscription subscription : targets) {
                if (visible.getOrDefault(subscription.id, false)) {
                    send(subscription, SseEmitter.event().comment("ping"));
                } else {
                    close(subscription, ACCESS_REVOKED);
                }
            }
        });
    }

    /** Visibilité actuelle (relue en base) de la réclamation pour chaque flux : id du flux → visible. */
    private Map<Long, Boolean> visibility(Long claimId, List<Subscription> targets) {
        try {
            return readOnly.execute(status -> {
                Optional<Claim> claim = claims.findById(claimId);
                Map<Long, Boolean> result = new LinkedHashMap<>();
                for (Subscription subscription : targets) {
                    result.put(subscription.id, claim.isPresent()
                            && ClaimAccessPolicy.canView(claim.get(), subscription.user, access.agentServiceIds(subscription.user)));
                }
                return result;
            });
        } catch (RuntimeException e) {
            // Base indisponible : on ne diffuse rien plutôt que de risquer une fuite.
            log.warn("Flux en direct : visibilité de la réclamation {} non vérifiable ({})", claimId, e.getMessage());
            Map<Long, Boolean> unknown = new LinkedHashMap<>();
            targets.forEach(s -> unknown.put(s.id, false));
            return unknown;
        }
    }

    // --- Envoi et fermeture ----------------------------------------------------------------------

    private void send(Subscription subscription, SseEmitter.SseEventBuilder event) {
        if (subscription.closed.get()) {
            return;
        }
        try {
            subscription.emitter.send(event);
        } catch (IOException | IllegalStateException e) {
            // Client parti (onglet fermé, réseau coupé) : nettoyage de ce flux seulement.
            forget(subscription);
            subscription.closed.set(true);
            subscription.emitter.completeWithError(e);
        }
    }

    private void close(Subscription subscription, String reason) {
        forget(subscription);
        if (subscription.closed.compareAndSet(false, true)) {
            try {
                subscription.emitter.send(SseEmitter.event().name(reason).data(Map.of("reason", reason), MediaType.APPLICATION_JSON));
            } catch (IOException | IllegalStateException e) {
                // déjà déconnecté
            }
            subscription.emitter.complete();
        }
    }

    private void forget(Subscription subscription) {
        subscriptions.remove(subscription.id, subscription);
    }

    private void execute(Runnable task) {
        try {
            sender.execute(() -> {
                try {
                    task.run();
                } catch (RuntimeException e) {
                    log.warn("Flux en direct : envoi impossible ({})", e.getMessage());
                }
            });
        } catch (RejectedExecutionException e) {
            log.warn("Flux en direct : file d'envoi pleine ou fermée, événement abandonné");
        }
    }

    private List<Subscription> forClaim(Long claimId) {
        return subscriptions.values().stream().filter(s -> s.claimId.equals(claimId)).toList();
    }

    /** Nombre de flux ouverts (tests, supervision). */
    public int openStreams() {
        return subscriptions.size();
    }

    public int openStreams(Long claimId) {
        return forClaim(claimId).size();
    }

    // --- Cycle de vie Spring ---------------------------------------------------------------------

    @Override
    public void start() {
        long period = properties.heartbeat().toMillis();
        scheduler.scheduleAtFixedRate(() -> execute(this::heartbeat), period, period, TimeUnit.MILLISECONDS);
        running = true;
    }

    @Override
    public void stop() {
        running = false;
        scheduler.shutdownNow();
        // Fermeture directe (pas par la file d'envoi, qui peut être pleine) puis arrêt du fil d'envoi.
        List.copyOf(subscriptions.values()).forEach(subscription -> close(subscription, SHUTDOWN));
        sender.shutdown();
        try {
            if (!sender.awaitTermination(2, TimeUnit.SECONDS)) {
                sender.shutdownNow();
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            sender.shutdownNow();
        }
    }

    @Override
    public boolean isRunning() {
        return running;
    }

    /** Phase la plus haute : arrêté AVANT l'arrêt progressif du serveur web. */
    @Override
    public int getPhase() {
        return SmartLifecycle.DEFAULT_PHASE;
    }

    private record Subscription(long id, CurrentUser user, Long claimId, SseEmitter emitter, Instant openedAt,
                                Instant deadline, String deadlineEvent, AtomicBoolean closed) {

        Subscription(long id, CurrentUser user, Long claimId, SseEmitter emitter, Instant openedAt,
                     Instant deadline, String deadlineEvent) {
            this(id, user, claimId, emitter, openedAt, deadline, deadlineEvent, new AtomicBoolean());
        }
    }
}
