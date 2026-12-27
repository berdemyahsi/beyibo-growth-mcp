FROM node:24-alpine
LABEL io.modelcontextprotocol.server.name="io.github.berdemyahsi/beyibo-growth-mcp"
LABEL org.opencontainers.image.source="https://github.com/berdemyahsi/beyibo-growth-mcp"
LABEL org.opencontainers.image.description="Hosted and offline MCP tools for app ads, pricing, reviews, ASO and paywall economics."
LABEL org.opencontainers.image.licenses="MIT"
WORKDIR /app
COPY package.json ./
COPY bin ./bin
COPY src ./src
USER node
CMD ["node", "bin/beyibo-growth-mcp.mjs"]
