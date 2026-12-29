FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY server.js ./
COPY lib ./lib
COPY public ./public
ENV NODE_ENV=production PORT=8080 DATA_DIR=/app/data
RUN mkdir -p /app/data
# Runs as root so a mounted disk (e.g. Render) is always writable.
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost:8080/api/health || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
