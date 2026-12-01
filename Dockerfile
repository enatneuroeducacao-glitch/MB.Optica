FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json ./
COPY prisma/schema.prisma ./prisma/schema.prisma
COPY prisma/migrations ./prisma/migrations
RUN npm install --no-audit --no-fund

FROM deps AS migrator
WORKDIR /app
COPY . .
CMD ["npx","prisma","migrate","deploy"]

FROM deps AS builder
WORKDIR /app
COPY . .
ENV DIRECT_URL=postgresql://postgres:postgres@localhost:5432/mb_optica?schema=public
RUN npx prisma generate
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=10000
ENV HOSTNAME=0.0.0.0
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/prisma/schema.prisma ./prisma/schema.prisma
COPY --from=deps /app/prisma/migrations ./prisma/migrations
EXPOSE 3000
CMD ["sh","-c","NEON_URL=\"${NEON_DATABASE_URL:-${DATABASE_URL:-}}\"; test -n \"$NEON_URL\" || { echo NEON_DATABASE_URL_or_DATABASE_URL_is_required; exit 1; }; export DATABASE_URL=\"$NEON_URL\" DIRECT_URL=\"$NEON_URL\"; npx prisma migrate deploy && node server.js"]
