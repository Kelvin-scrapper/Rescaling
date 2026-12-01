FROM node:22-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY db ./db

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000
USER node

# Apply the schema, create/refresh the admin account, then start the API (and
# its 5-minute Rescaling sync). Both DB steps are safe on every restart; a
# failed seed is logged but doesn't stop the API from starting.
CMD ["sh", "-c", "node db/setup.js && { node db/seed.js || echo 'Account seed failed - see the error above. Starting the API anyway.'; } && exec node src/index.js"]
