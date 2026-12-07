# Build context: this Dockerfile directory (builder/internal-mcp).
FROM node:24-alpine
WORKDIR /app
COPY --chown=1000:1000 package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY --chown=1000:1000 . ./
USER 1000:1000
ENV MODE=official
EXPOSE 8000
CMD ["node", "server.js"]
