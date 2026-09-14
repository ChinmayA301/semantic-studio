.PHONY: install test benchmark verify
install:
	npm ci
test:
	npm test
benchmark:
	npm run benchmark
verify:
	npm run verify
