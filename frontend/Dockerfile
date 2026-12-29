# syntax=docker/dockerfile:1
# Image du frontend : build Vite puis nginx (non root). Mode Docker FACULTATIF : le lancement
# local (npm run dev) reste la référence. Contexte de build = ce dossier.
#   docker build -t reclamations-frontend frontend

# --- Étape 1 : build Vite ---------------------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.js ./
COPY public ./public
COPY src ./src
# "/" → URLs RELATIVES (/api/...) : nginx (même origine) relaie vers api-gateway. config.js retire
# la barre finale, donc API_URL = "". Surchargeable : --build-arg VITE_API_URL=http://...
ARG VITE_API_URL=/
ENV VITE_API_URL=${VITE_API_URL}
RUN npm run build

# --- Étape 2 : nginx sans privilèges (écoute sur 8080 dans le conteneur) ----------------------
FROM nginxinc/nginx-unprivileged:stable-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
