FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json index.html ./
COPY src ./src
COPY *.test.mjs ./
RUN node --test *.test.mjs
RUN VITE_CONSOLE_PROXY=true npm run build

FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY default.conf.template /etc/nginx/templates/
COPY --chmod=755 15-upstream.envsh /docker-entrypoint.d/
ENV DB_HOST=db DB_PORT=8000 DB_SCHEME=http
HEALTHCHECK --interval=10s --timeout=3s CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
