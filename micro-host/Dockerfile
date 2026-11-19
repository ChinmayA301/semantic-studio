FROM node:24-bookworm-slim
WORKDIR /srv/micro-host
COPY --chown=node:node service.mjs start.mjs bridge.js client.js ./
RUN mkdir /data && chown node:node /data
USER node
ENV MICRO_HOST_BIND=0.0.0.0 PORT=4747 MICRO_HOST_DB=/data/apps.sqlite
VOLUME ["/data"]
EXPOSE 4747
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","start.mjs"]
