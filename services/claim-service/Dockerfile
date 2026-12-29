# syntax=docker/dockerfile:1
# Image de claim-service (port 8082). Mode Docker FACULTATIF : le lancement local (mvnw) reste la référence.
# Contexte de build = RACINE du dépôt (le pom parent est nécessaire) ; fichiers envoyés filtrés par
# services/claim-service/Dockerfile.dockerignore. Construction seule :
#   docker build -f services/claim-service/Dockerfile -t reclamations-claim-service .

# --- Étape 1 : compilation Maven (JDK 17 = cible du projet) -----------------------------------
FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /build
# Tous les pom.xml : le pom parent déclare les 7 modules, Maven doit pouvoir les lire.
COPY pom.xml ./
COPY services/config-server/pom.xml services/config-server/
COPY services/discovery-service/pom.xml services/discovery-service/
COPY services/api-gateway/pom.xml services/api-gateway/
COPY services/auth-service/pom.xml services/auth-service/
COPY services/claim-service/pom.xml services/claim-service/
COPY services/notification-service/pom.xml services/notification-service/
COPY services/stats-service/pom.xml services/stats-service/
COPY services/claim-service/src/main services/claim-service/src/main
# Dépôt Maven en cache BuildKit (partagé entre les images, verrouillé : pas d'écritures concurrentes).
# Les tests ne sont pas compilés ici : ils se lancent hors image (mvnw clean verify).
RUN --mount=type=cache,target=/root/.m2,sharing=locked \
    mvn -B -q -pl services/claim-service -am -Dmaven.test.skip=true package

# --- Étape 2 : exécution (JRE 17 seul, Alpine) -------------------------------------------------
FROM eclipse-temurin:17-jre-alpine
# Utilisateur sans privilèges (jamais root à l'exécution).
RUN addgroup -S app && adduser -S -G app -H -h /app app \
    # Dossier des pièces jointes (volume monté par docker-compose.yml), accessible à app.
    && mkdir -p /data/attachments && chown app:app /data/attachments
WORKDIR /app
COPY --from=build --chown=app:app /build/services/claim-service/target/claim-service.jar app.jar
USER app
EXPOSE 8082
# Mémoire JVM proportionnelle à la limite du conteneur (mem_limit dans docker-compose.yml).
# Surchargeable : JAVA_OPTS dans l'environnement du conteneur.
ENV JAVA_OPTS="-XX:MaxRAMPercentage=75 -XX:+ExitOnOutOfMemoryError"
ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar /app/app.jar"]
