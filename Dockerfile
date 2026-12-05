FROM node:20-alpine
ENV NODE_ENV=production
EXPOSE 8080/tcp
WORKDIR /app

RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --no-frozen-lockfile
COPY . .
CMD ["node", "src/index.js"]
