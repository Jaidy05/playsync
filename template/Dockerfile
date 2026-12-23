FROM node:22-slim
WORKDIR /app
COPY . .
RUN npm install --omit=dev
ENV PORT=8080
EXPOSE 8080
CMD ["npx", "playsync", "start"]
