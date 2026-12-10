##@
##@ Frontend React
##@

.PHONY: dev build storybook build-storybook test-storybook lint format format-check typecheck test test-coverage e2e-browsers test-e2e test-e2e-full check install

dev: ##@ Start Vite dev server
	npm run dev -- --port 5150

build: ##@ Build for production
	npm run build

storybook: ##@ Start the Storybook dev server on port 6006 (runs until stopped; build-storybook is the one-shot check)
	npm run storybook

build-storybook: ##@ Build Storybook as a static site, into dist-storybook/ (as CI does)
	npm run build-storybook

test-storybook: e2e-browsers ##@ Render every story in Chromium and check it for WCAG 2.1 AA problems, in both themes
	npm run test:storybook

lint: ##@ Run eslint
	npm run lint

format: ##@ Format the code with Prettier
	npm run format

format-check: ##@ Fail if any file isn't formatted with Prettier
	npm run format:check

typecheck: ##@ Run TypeScript type checker
	npm run typecheck

test: e2e-browsers ##@ Run the unit, component and browser tests (vitest)
	npm test

test-coverage: e2e-browsers ##@ Run the unit, component and browser tests with a coverage report (as CI does)
	npm run test:coverage

# The browser build Playwright needs changes with its version, so a Playwright
# bump leaves every e2e test failing with "Executable doesn't exist". This
# fetches the build the installed Playwright wants, or returns at once if it's
# already there. CI installs its own (with --with-deps, for Linux packages).
e2e-browsers: ##@ Install the browser the browser and end-to-end tests run in (quick when it's already there)
	npx playwright install --only-shell chromium

test-e2e: e2e-browsers ##@ Run the end-to-end tests (Playwright, headless Chromium)
	npm run test:e2e

test-e2e-full: e2e-browsers ##@ Run the end-to-end tests against the e2e stack (start the stack first: make up-e2e in platform/)
	npm run test:e2e:full

check: ##@ Run format-check + lint + typecheck + test; the end-to-end tests are separate (make test-e2e)
check: format-check lint typecheck test

install: ##@ Install dependencies
	npm install
	