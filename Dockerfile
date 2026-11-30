# Build: install, run the tests, build the static app.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# The commit being built, shown in the app (scripts/update.sh passes it).
ARG GIT_SHA=""
ENV GIT_SHA=$GIT_SHA
RUN npm test && npm run build

# Serve: small nginx image with the built files only.
FROM nginx:1.27-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
