FROM node:24-bookworm-slim AS deps
WORKDIR /srv
ENV NEXT_TELEMETRY_DISABLED=1
COPY package*.json ./
RUN npm ci

FROM deps AS test
COPY . .
CMD ["npm", "test"]

FROM test AS build
ENV API_ORIGIN=http://api:8000
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /srv
ENV NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /srv/.next/standalone ./
COPY --from=build --chown=node:node /srv/.next/static ./.next/static
USER node
CMD ["node", "server.js"]
