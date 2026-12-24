# One image with the app (port 3000) and the sample service desk (internal, port 4010).
# See "Installing with Docker" in the README.
FROM node:22-slim
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# Dependencies first: they only change when a package.json changes.
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY packages/domain/package.json packages/domain/
COPY packages/service-desk-client/package.json packages/service-desk-client/
COPY packages/ticket-desk/package.json packages/ticket-desk/
COPY services/service-desk/package.json services/service-desk/
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build && mkdir -p /data && chown -R node:node /data apps/web/.next

# The databases live in /data, which must be a volume.
ENV NODE_ENV=production \
    PORT=3000 \
    APP_DATABASE_URL=file:/data/app.db \
    SERVICE_DESK_DATABASE_URL=file:/data/service-desk.db
VOLUME /data
EXPOSE 3000
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD node -e "fetch('http://localhost:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["npm", "start"]
