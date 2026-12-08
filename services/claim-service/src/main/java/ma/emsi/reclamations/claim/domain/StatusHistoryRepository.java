package ma.emsi.reclamations.claim.domain;

import java.util.Collection;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface StatusHistoryRepository extends JpaRepository<StatusHistory, Long> {

    List<StatusHistory> findByClaimIdOrderByChangedAtAscIdAsc(Long claimId);

    /** Historique de plusieurs réclamations (instantané des statistiques, une page à la fois). */
    List<StatusHistory> findByClaimIdInOrderByChangedAtAscIdAsc(Collection<Long> claimIds);
}
