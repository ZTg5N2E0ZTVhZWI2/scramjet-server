FROM node:20-alpine
ENV NODE_ENV=production
EXPOSE 8080/tcp
WORKDIR /app

RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# package.json now uses libcurl-transport 2.0.x.
# Refresh the lockfile during image build so the old 1.5.2 entry is not frozen.
RUN pnpm install --prod --no-frozen-lockfile

COPY . .
CMD ["node", "src/index.js"]
