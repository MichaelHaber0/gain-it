FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
COPY data ./data
RUN mkdir -p storage && chown node:node storage
USER node
# Keep /app/storage on a persistent volume: it holds the database.
EXPOSE 3000
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
