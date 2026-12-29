# Pipeline CI/CD (GitHub Actions)

À chaque pull request et à chaque arrivée de code sur `main`, GitHub teste le projet, puis construit
les images Docker. Sur `main`, il publie aussi ces images sur **GHCR** (`ghcr.io`, le registre
d'images de GitHub).

Il s'agit de **livraison continue** : les images sont prêtes à l'emploi, mais **rien n'est déployé
automatiquement sur un serveur**. Le démarrage reste une action manuelle.

- Fichier du pipeline : [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)
- Exécutions : <https://github.com/Karimus5/Projet-PFA/actions>

## Schéma

```mermaid
flowchart LR
  PR[Pull request] --> T
  M[Push sur main] --> T
  subgraph T[Tests en parallèle]
    B[backend<br/>Java 17, Maven]
    I[ia<br/>Python 3.12, pytest]
    F[frontend<br/>npm ci, Vitest, build]
  end
  T -->|tout est vert, pull request| C[images<br/>9 images construites,<br/>non publiées]
  T -->|tout est vert, main| P[publication<br/>9 images construites<br/>et publiées]
  P --> G[(ghcr.io<br/>latest + SHA)]
```

Si un seul job de test échoue, aucune image n'est construite ni publiée.

## Rôle de chaque job

| Job | Ce qu'il fait | Quand |
|---|---|---|
| `backend` | Compile et teste les 7 services Spring Boot : `./mvnw clean verify` | toujours |
| `ia` | Installe `requirements.txt`, puis lance `pytest` | toujours |
| `frontend` | `npm ci`, tests Vitest, puis `npm run build` | toujours |
| `images` | Construit les 9 images pour vérifier les Dockerfiles | pull request |
| `publication` | Construit les 9 images et les publie sur GHCR | `main` |

Chaque job de test affiche son nombre de tests dans le résumé de l'exécution et conserve ses
rapports JUnit pendant 14 jours (section « Artifacts »).

**Pas de PostgreSQL ni de RabbitMQ dans le pipeline** : les tests n'en ont pas besoin. Ils utilisent
H2 (base en mémoire) et un broker simulé ou volontairement arrêté.

**Caches** : Maven, npm, pip et les couches Docker (un cache par image).

## Sécurité

- Droits par défaut : lecture du code seulement (`contents: read`). Seul le job `publication` peut
  écrire des images (`packages: write`).
- La connexion à GHCR utilise `GITHUB_TOKEN`, un jeton temporaire créé par GitHub pour chaque
  exécution. Il n'y a aucun secret à configurer.
- Les clés utilisées par les tests sont fictives et propres aux tests.
- Les images ne contiennent ni `.env`, ni clé, ni mot de passe : ces valeurs sont fournies au
  démarrage des conteneurs.
- Les actions GitHub sont figées par leur SHA, pour qu'une version modifiée ne soit pas utilisée
  sans qu'on le sache.

## Récupérer les images

Nom : `ghcr.io/karimus5/projet-pfa/<service>`, avec `<service>` parmi `config-server`,
`discovery-service`, `api-gateway`, `auth-service`, `claim-service`, `notification-service`,
`stats-service`, `ai-classifier-service` et `frontend`.

```powershell
# Dernière version publiée depuis main
docker pull ghcr.io/karimus5/projet-pfa/claim-service:latest

# Version exacte d'un commit (SHA complet, 40 caractères)
docker pull ghcr.io/karimus5/projet-pfa/claim-service:<sha-du-commit>
```

Si une image est **privée**, il faut d'abord se connecter avec un jeton GitHub (classique) qui a le
droit `read:packages`. Docker demande le jeton sans l'afficher :

```powershell
docker login ghcr.io -u <compte-github>
```

`docker-compose.yml` construit toujours les images localement : il n'utilise pas celles de GHCR.
L'image `frontend` est construite avec des adresses relatives (`/api/...`) : elle doit tourner avec
la gateway, comme dans [`DOCKER.md`](DOCKER.md).

## Lancer les mêmes vérifications en local

```powershell
# Backend (depuis la racine, JAVA_HOME valide, services arrêtés)
.\mvnw.cmd clean verify

# Service IA
cd services\ai-classifier-service
.\venv\Scripts\python.exe -m pytest

# Frontend
cd frontend
npm ci
npm test
npm run build
```

## Limites

- **Migrations testées seulement sur H2.** Les scripts Flyway ne sont pas exécutés sur un vrai
  PostgreSQL 16 dans le pipeline. Une différence entre les deux bases ne serait pas détectée.
- **Pas de lint.** Le frontend n'a pas de script `lint` ; le style du code n'est pas contrôlé.
- **Playwright et les scripts PowerShell de plateforme restent hors du pipeline** : ils demandent
  toute la plateforme démarrée. Ils se lancent en local avec `scripts/run-all-tests.ps1`.
- **Pas de déploiement automatique.** Le pipeline s'arrête à la publication des images.
- **Images construites mais pas démarrées** : le pipeline ne vérifie pas que les conteneurs
  fonctionnent ensemble.
- Pas d'analyse des vulnérabilités. Images pour `linux/amd64` seulement.
