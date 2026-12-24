FROM node:24-alpine AS book
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY scripts/book-3d.js scripts/
RUN npm run build

FROM python:3.12-slim AS python-base
WORKDIR /build
COPY scripts/requirements-menu.txt scripts/
RUN python -m pip install --no-cache-dir -r scripts/requirements-menu.txt

FROM python-base AS photos
COPY assets/menu assets/menu
COPY delivery/index.html delivery/
COPY scripts/dish_thumbnails.py scripts/
RUN python scripts/dish_thumbnails.py

FROM python-base AS menu-pages
COPY scripts/render_menu_pages.py scripts/
COPY files/menu-banquet.pdf files/menu-delivery.pdf files/
RUN python scripts/render_menu_pages.py

FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html 404.html styles.css robots.txt sitemap.xml favicon.ico favicon.svg apple-touch-icon.png /usr/share/nginx/html/
COPY assets /usr/share/nginx/html/assets
COPY --from=book /build/assets/book-3d.js /usr/share/nginx/html/assets/
COPY files /usr/share/nginx/html/files
COPY --from=menu-pages /build/files/pages/ /usr/share/nginx/html/files/pages/
COPY delivery /usr/share/nginx/html/delivery
COPY --from=photos /build/output/assets/thumbs/ /usr/share/nginx/html/assets/thumbs/
COPY --from=photos /build/output/index.html /usr/share/nginx/html/delivery/index.html
