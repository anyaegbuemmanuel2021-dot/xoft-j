FROM node:22-alpine
ARG INSTALL_CHROMIUM=false
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev --no-fund --no-audit && npm cache clean --force
RUN if [ "$INSTALL_CHROMIUM" = "true" ]; then apk add --no-cache chromium; fi
COPY src ./src
COPY public ./public
COPY scripts ./scripts
ENV HOST=0.0.0.0 PORT=3000 XOFT_DATA_DIR=/app/data
# With Chromium installed, the container itself is the sandbox, so Chromium runs with --no-sandbox:
RUN if [ "$INSTALL_CHROMIUM" = "true" ]; then echo "export XOFT_BROWSER_PATH=/usr/bin/chromium XOFT_BROWSER_ARGS=--no-sandbox" > /etc/profile.d/xoft.sh; fi
RUN mkdir -p /app/data && chown -R node:node /app
USER node
VOLUME /app/data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", ". /etc/profile.d/xoft.sh 2>/dev/null; exec node src/server.js"]
