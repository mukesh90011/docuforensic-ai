# Stage 1: Build React + Vite SaaS frontend
FROM node:24-alpine AS client-build
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci --include=dev
COPY client/ ./
RUN npm run build

# Stage 2: Production runtime image
FROM node:24-alpine

# Set application directory
WORKDIR /app

# Install production backend dependencies first (leverages Docker layer cache)
COPY package*.json ./
RUN npm ci --omit=dev

# Copy application source code and built SaaS frontend
COPY . .
COPY --from=client-build /app/public/saas ./public/saas

# Expose port (Google Cloud Run automatically sets PORT=8080)
ENV PORT=8080
EXPOSE 8080

# Run DocuForensic AI application
CMD ["node", "server.js"]

