# syntax=docker/dockerfile:1
# Image du service IA (FastAPI + scikit-learn, port 8000). Mode Docker FACULTATIF : le lancement
# local (venv, python -m api) reste la référence. Contexte de build = ce dossier.
#   docker build -t reclamations-ai-classifier-service services/ai-classifier-service
# Le modèle versionné (model/classifier.joblib + metadata.json) est INCLUS dans l'image.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

# Dépendances figées (versions exactes de requirements.txt), couche mise en cache séparément.
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Code et modèle uniquement (données, rapports, tests et venv exclus par .dockerignore).
COPY api ./api
COPY classifier ./classifier
COPY model ./model

# Utilisateur sans privilèges.
RUN useradd --system --no-create-home --home-dir /app app
USER app

# Dans un conteneur, écoute sur toutes les interfaces du RÉSEAU INTERNE Docker (le port n'est pas
# publié sur l'hôte : seul claim-service l'appelle). AI_SERVICE_API_KEY vient de l'environnement.
ENV AI_SERVICE_HOST=0.0.0.0 \
    AI_SERVICE_PORT=8000
EXPOSE 8000

# python -m api lance uvicorn (api/__main__.py) et refuse de démarrer sans clé valide.
CMD ["python", "-m", "api"]
