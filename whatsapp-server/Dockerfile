FROM node:22-alpine
WORKDIR /app
COPY package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund
COPY . .
ENV WHATSAPP_SERVER_MODE=true
USER node
CMD ["node", "whatsapp-server/server.js"]
