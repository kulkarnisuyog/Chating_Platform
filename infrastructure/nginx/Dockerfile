FROM nginx:stable-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce
COPY nginx.conf /etc/nginx/nginx.conf
RUN chmod 700 /root
RUN echo 'location = /_next/hmr { return 404; }' > /etc/nginx/hmr.conf
COPY listen.conf docs.conf /etc/nginx/
COPY --chmod=755 load-key.sh /docker-entrypoint.d/15-load-key.sh
