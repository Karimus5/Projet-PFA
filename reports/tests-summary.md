# Résumé des tests

Généré par `scripts/run-all-tests.ps1` le 2026-12-02 22:54 (heure du PC, fuseau Windows « Morocco Standard Time », UTC+00:00 ; soit 22:54 UTC) ; durée totale : 9 min 10 s.

**Résultat global : TOUT VERT** — 494 tests, 494 réussis, 0 en échec, 0 ignorés.

| Suite | Tests | Réussis | Échecs | Ignorés | Durée | Statut |
|---|---:|---:|---:|---:|---:|---|
| Maven (JUnit, 7 modules) | 225 | 225 | 0 | 0 | 204 s | OK |
| pytest (service IA) | 58 | 58 | 0 | 0 | 8 s | OK |
| Vitest (frontend) | 127 | 127 | 0 | 0 | 18 s | OK |
| Intégration : test-notifications.ps1 | 27 | 27 | 0 | 0 | 7 s | OK |
| Intégration : test-live-updates.ps1 | 26 | 26 | 0 | 0 | 30 s | OK |
| Intégration : test-stats.ps1 | 20 | 20 | 0 | 0 | 5 s | OK |
| Playwright (bout en bout) | 11 | 11 | 0 | 0 | 26 s | OK |

## Détail Maven par module

| Module | Tests | Échecs | Ignorés |
|---|---:|---:|---:|
| api-gateway | 37 | 0 | 0 |
| auth-service | 25 | 0 | 0 |
| claim-service | 101 | 0 | 0 |
| config-server | 3 | 0 | 0 |
| discovery-service | 2 | 0 | 0 |
| notification-service | 33 | 0 | 0 |
| stats-service | 24 | 0 | 0 |

## Environnement

- Système : Microsoft Windows 11 Famille 10.0.26300
- PowerShell : 5.1.26100.9818
- Java : openjdk version "25" 2025-09-16
- Maven (wrapper) : 3.9.16
- Python : Python 3.12.10
- pytest : pytest 9.2.0
- Node.js : v22.20.0
- npm : 10.9.3
- Playwright : Version 1.65.2
- Docker : 29.6.1
- Commit Git : 9a9cc38 (modifications non commitées)

## Remarques

- Les scripts d'intégration et Playwright tournent contre la plateforme de DÉMONSTRATION (profil `demo`, bases `*_db_demo`) ; ils créent leurs propres comptes.
- Intégration : un « test » = une vérification OK/ECHEC du script. `test-claim-service.ps1` n'est pas inclus (résultats à lire, sans verdict automatique).
- Journaux complets : `reports/logs/` (non versionné) ; rapport Playwright : `frontend/playwright-report/`.
- Services arrêtés avant Maven (accord : option -Yes).
- Plateforme de démonstration démarrée en 182 s.
- Fuseau : Java (base IANA) calcule UTC+01:00 alors que Windows calcule UTC+00:00 : les heures des journaux Maven / Spring (reports/logs/) diffèrent de l'heure du PC. Les heures de ce résumé sont celles du PC.
