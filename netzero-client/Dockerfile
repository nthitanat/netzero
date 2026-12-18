FROM node:18-alpine AS development

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
EXPOSE 3000
CMD ["npm", "start"]

# Multi-stage build for React application

# Stage 1: Build the React application
FROM node:18-alpine AS build

WORKDIR /app

# Accept build arguments for environment variables
ARG REACT_APP_API_BASE_URL
ARG REACT_APP_CHAT_API_BASE_URL
ARG REACT_APP_USE_REAL_TREE_API
ARG REACT_APP_STATIC_ASSET_BASE_URL
ARG REACT_APP_NETZERO_ASEM_LOGIN_ENABLED=false
ARG REACT_APP_LINE_LIFF_ID

# Set environment variables from build args
ENV REACT_APP_API_BASE_URL=$REACT_APP_API_BASE_URL
ENV REACT_APP_CHAT_API_BASE_URL=$REACT_APP_CHAT_API_BASE_URL
ENV REACT_APP_USE_REAL_TREE_API=$REACT_APP_USE_REAL_TREE_API
ENV REACT_APP_NETZERO_ASEM_LOGIN_ENABLED=$REACT_APP_NETZERO_ASEM_LOGIN_ENABLED
ENV REACT_APP_STATIC_ASSET_BASE_URL=$REACT_APP_STATIC_ASSET_BASE_URL
ENV REACT_APP_LINE_LIFF_ID=$REACT_APP_LINE_LIFF_ID
# The LIFF policy has no 'unsafe-inline' for scripts, so the runtime chunk is a file (design 7.4).
ENV INLINE_RUNTIME_CHUNK=false

# Copy package files
COPY package*.json ./

# Install dependencies
RUN npm ci

# Copy source code
COPY . .

# Build the application (environment variables will be embedded)
RUN npm run build

# Stage 2: Serve with nginx
FROM nginx:alpine

# Copy built files from build stage
COPY --from=build /app/build /usr/share/nginx/html

# Copy nginx configuration. The LIFF policy names the API origin, taken from the same
# build-time REACT_APP_API_BASE_URL as the bundle; only ${LIFF_API_ORIGIN} is substituted, so
# nginx's own $variables stay. A same-origin (relative) API URL leaves it empty ('self').
ARG REACT_APP_API_BASE_URL
COPY nginx.conf /tmp/nginx.conf.template
RUN set -eu; \
    LIFF_API_ORIGIN="$(printf '%s' "${REACT_APP_API_BASE_URL:-}" | sed -nE 's|^(https?://[^/?#]+).*$|\1|p')"; \
    if [ -n "$LIFF_API_ORIGIN" ] && ! printf '%s' "$LIFF_API_ORIGIN" | grep -Eq '^https?://[A-Za-z0-9.-]+(:[0-9]+)?$'; then \
      echo "REACT_APP_API_BASE_URL has an unusable origin for the LIFF policy" >&2; exit 1; \
    fi; \
    export LIFF_API_ORIGIN; \
    envsubst '${LIFF_API_ORIGIN}' < /tmp/nginx.conf.template > /etc/nginx/conf.d/default.conf; \
    rm /tmp/nginx.conf.template

# Expose port 80
EXPOSE 80

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://localhost:80/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
