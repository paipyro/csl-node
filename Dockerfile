FROM node:24.22.1-alpine@sha256:06d7adf3e0ef61a13f1d28682726366f97a15aa1888c934d3ecec86c33918b53
WORKDIR /app

# 🔴 GP4 F9 (19 Eki): `npm ci` + kilit dosyası — imaj derlemesi kilitteki sürümleri AYNEN kurar.
# Eskiden `npm install` + .dockerignore kilidi DIŞARIDA bırakıyordu → her derleme `^0.7.x` aralığından o günün
# en yeni (denetlenmemiş) sürümünü çekiyordu; kilit dosyası ile package.json uyuşmazsa `npm ci` DURUR.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.mjs ./
COPY styles ./styles

# 🔒 Root DEĞİL: node imajının hazır `node` kullanıcısı (uid 1000). Servis yalnız okur (styles), yazacağı yer yok.
USER node

EXPOSE 3040
CMD ["node", "server.mjs"]
