FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
    && install -d -m 700 -o node -g node /app/config
COPY server.cjs .
USER node
EXPOSE 7000
CMD ["node", "server.cjs"]
