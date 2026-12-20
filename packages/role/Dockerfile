# Meanval Cep rölesi (mobil-uygulama §6). Bağlam repo kökü:
#   docker build -f packages/role/Dockerfile -t meanval-cep-role .
# Sırlar imaja girmez; çalışırken ortam değişkeniyle verilir (README).

FROM node:24-slim AS derleme
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1
RUN corepack enable && corepack prepare pnpm@12.21.0 --activate
WORKDIR /repo
# Önce manifestler: bağımlılık katmanı kaynak değişince yeniden kurulmaz.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.build.base.json ./
COPY packages/mobil-protokol/package.json packages/mobil-protokol/
COPY packages/role/package.json packages/role/
COPY apps/cep/package.json apps/cep/
RUN pnpm install --frozen-lockfile --filter meanval-ofis --filter "@ofis/role..." --filter "@ofis/cep..."
COPY packages/mobil-protokol packages/mobil-protokol
COPY packages/role packages/role
COPY apps/cep apps/cep
RUN pnpm --filter @ofis/mobil-protokol build \
 && pnpm --filter @ofis/role build \
 && pnpm --filter @ofis/cep build \
 && pnpm --filter @ofis/role deploy --prod /out

FROM node:24-slim AS calisma
ENV NODE_ENV=production \
    ROLE_ADRES=0.0.0.0 \
    ROLE_PORT=8787 \
    ROLE_VERI_DIZINI=/veri \
    ROLE_PWA_DIZINI=/app/pwa
WORKDIR /app
COPY --from=derleme --chown=node:node /out /app
COPY --from=derleme --chown=node:node /repo/apps/cep/dist /app/pwa
RUN mkdir -p /veri && chown node:node /veri
USER node
VOLUME /veri
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/v1/saglik').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/main.js"]
