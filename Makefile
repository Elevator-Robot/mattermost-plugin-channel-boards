GO ?= go
ID = com.elevatorrobot.channel-boards

.PHONY: test dist
test:
	$(GO) test ./server/...
	cd webapp && npm run test:browser

dist:
	cd webapp && npm ci && npm run build
	mkdir -p server/dist dist/$(ID)/server/dist dist/$(ID)/webapp/dist
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 $(GO) build -trimpath -o server/dist/plugin-linux-amd64 ./server
	CGO_ENABLED=0 GOOS=linux GOARCH=arm64 $(GO) build -trimpath -o server/dist/plugin-linux-arm64 ./server
	cp plugin.json dist/$(ID)/
	cp server/dist/plugin-linux-* dist/$(ID)/server/dist/
	cp webapp/dist/main.js dist/$(ID)/webapp/dist/
	tar -czf dist/$(ID)-0.1.1.tar.gz -C dist $(ID)
