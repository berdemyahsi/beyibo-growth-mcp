FROM node:24-alpine
LABEL io.modelcontextprotocol.server.name="io.github.berdemyahsi/beyibo-growth-mcp"
LABEL org.opencontainers.image.source="https://github.com/berdemyahsi/beyibo-growth-mcp"
LABEL org.opencontainers.image.description="Offline app-growth tools for ads, pricing, reviews, ASO, creative research and paywall economics."
LABEL org.opencontainers.image.licenses="MIT"
WORKDIR /app
COPY package.json ./
COPY bin ./bin
COPY src ./src
USER node
CMD ["node", "bin/beyibo-growth-mcp.mjs"]
