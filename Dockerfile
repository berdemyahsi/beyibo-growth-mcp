FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY bin ./bin
COPY src ./src
USER node
CMD ["node", "bin/beyibo-growth-mcp.mjs"]
