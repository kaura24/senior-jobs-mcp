# Build context: builder/internal-mcp. No package manager in the service image.
FROM node:24-alpine AS deps
WORKDIR /app
COPY --chown=1000:1000 package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-alpine
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/corepack
WORKDIR /app
COPY --chown=1000:1000 . ./
COPY --from=deps --chown=1000:1000 /app/node_modules ./node_modules
USER 1000:1000
ENV MODE=official
EXPOSE 8000
CMD ["node", "server.js"]
