FROM node:22-alpine AS builder

# Set working directory
WORKDIR /app

# Install dependencies
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

# Copy source code
COPY src/ ./src/
COPY tests/ ./tests/
COPY .github/ ./.github/

# Build stage: optional optimization
# (Node modules are typically used ESM directly, so no build step needed)

# ============================================================
# Runtime stage
# ============================================================

FROM node:22-alpine AS runtime

WORKDIR /app

# Copy built artifacts from builder
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/src ./src
COPY --from=builder /app/tests ./tests
COPY --from=builder /app/.github ./github
COPY package.json ./

# Expose the port the Web UI will run on
EXPOSE 8080

# Set environment variables
ENV NODE_ENV=production
ENV CHEMFLOW_PORT=8080
ENV CHEMFLOW_HOST=0.0.0.0

# Set the command to start the server
# The server.mjs should expose an Express/HTTP server on the specified port
CMD ["node", "server.mjs"]

# Health check
HEALTHCHECK --interval=30s --timeout=10s CMD node -e "require('http').get('http://localhost:8080/health', r => { r.resume(); r.resume(); process.exit(r.statusCode === 200 ? 0 : 1) }).on('error', () => process.exit(1))"