# Prometheus Platform — Makefile
#
# Specialist agents live in agents/*/docker-compose.yml.
# Any agent directory that contains a docker-compose.yml is included automatically.
# To exclude an agent, remove its directory.

# Load variables from .env. Lets settings like DEBUG_AGENTS live alongside the
# rest of the project config.
#
# Every goal except those in NO_ENV_GOALS first creates or completes .env with
# scripts/init_env.py (the rule below). Make runs it before any target, and
# then reads the Makefile again (the rule depends on FORCE, so it counts as
# remade on every run, not only when the script changed .env), so what the script
# saved (LOCAL_SDK, LOCAL_DEEPLYNX, the LLM profile) counts in this same run.
# MAKE_RESTARTS keeps it from running a second time on that reread. FORCE is also
# what lets the script fill in a blank secret in an .env that exists. Plain
# `include`, so a failing script stops make. The goals in NO_ENV_GOALS don't need
# .env, or need one that a running stack was started with: they only read it if
# it is there.
NO_ENV_GOALS := help generate clean-generated regenerate test-static check-markings \
	check-prerequisites base-image cluster-up cluster-stop cluster-down cluster-reset \
	cluster-push cluster-status cluster-logs \
	react-dev react-build react-check react-test-e2e react-storybook react-test-storybook \
	down down-v down-e2e logs ps clear-agent-registry clobber clear-admin-users \
	oidc-down oidc-reset \
	check test-system test-integration test-infra
#
# `make -n` (dry run) leaves .env alone: Make would run the rule anyway, since it
# always remakes included makefiles, so it is skipped and .env is read only if it
# exists. INIT_ENV_ON_DRY_RUN=true runs it under -n (the tests need that).
# Only the short flags count (a word of MAKEFLAGS like n, kn or -n): not --long
# flags such as --no-print-directory, and not variable assignments such as
# CHECK=n, which Make 4.x lists after "--". (A % pattern can't drop the
# assignments: only its first % is a wildcard.)
INIT_ENV_ON_DRY_RUN ?= false
DRY_RUN := $(strip $(foreach w,$(filter-out --% -O% -I%,$(MAKEFLAGS)),$(if $(findstring =,$(w)),,$(findstring n,$(w)))))
# ENV_READY=true: an outer make (up-e2e) already prepared .env, so only read it
ENV_READY ?= false
NEEDS_ENV := $(if $(filter true,$(ENV_READY)),,$(filter-out $(NO_ENV_GOALS),$(or $(MAKECMDGOALS),help)))
ifneq ($(and $(NEEDS_ENV),$(if $(DRY_RUN),$(filter true,$(INIT_ENV_ON_DRY_RUN)),x)),)
ifeq ($(MAKE_RESTARTS),)
# Without this, Ctrl-C while the script runs makes Make delete .env, with the
# secrets and answers already saved in it.
.PRECIOUS: .env
.env: FORCE
	@$(if $(filter up-e2e,$(MAKECMDGOALS)),$(E2E_INIT_ENV) )python3 scripts/init_env.py
# Make 3.81 (macOS) warns "No such file or directory" for the include below
# before it runs the rule above. It can't be silenced (-include would also hide
# a failing script), so say first that it is expected.
$(if $(wildcard .env),,$(info Creating .env. (On macOS, a "No such file or directory" line for .env next is expected.)))
endif
include .env
else
-include .env
endif

COMPOSE_PROJECT_NAME ?= prometheus_platform
export COMPOSE_PROJECT_NAME

# Browsers share cookies across ports on one host, so two platforms on localhost
# need different session cookie names or each sign-in replaces the other's. A
# platform started under another project name therefore gets
# prometheus_session_<project> unless BACKEND_COOKIE_NAME is already set (in .env,
# the environment or on the command line). The default platform keeps
# prometheus_session. Keep in step with _session_cookie() in
# tests/infrastructure/test_integration_backend.py.
ifeq ($(strip $(BACKEND_COOKIE_NAME)),)
ifneq ($(COMPOSE_PROJECT_NAME),prometheus_platform)
BACKEND_COOKIE_NAME := prometheus_session_$(COMPOSE_PROJECT_NAME)
export BACKEND_COOKIE_NAME
endif
endif

COMPOSE := docker compose -p $(COMPOSE_PROJECT_NAME)

# frontend-dev runs as the developer's UID/GID so the Vite dev server can write
# into the bind-mounted ./frontend (see docker-compose.yml). Not UID/GID: bash
# has a read-only, unexported UID.
HOST_UID ?= $(shell id -u)
HOST_GID ?= $(shell id -g)
export HOST_UID HOST_GID

COMPOSE_BASE   := docker-compose.yml
COMPOSE_AGENTS := docker-compose.agents.yml

# Set LOCAL_SDK=true (in .env or on the command line) to build the
# prometheus_api base image from ../sdk into the local Docker store and build
# all services FROM it, instead of pulling the published image. Use it to run
# against the SDK checked out in ../sdk. Default: false. `make up` asks, in
# a terminal, until .env has a LOCAL_SDK line (Enter = true).
LOCAL_SDK ?= false

ifeq ($(LOCAL_SDK),true)
PROMETHEUS_API_BASE_IMAGE_REPO := prometheus_api
PROMETHEUS_API_BASE_IMAGE_HASH := local
BASE_IMAGE_DEP := base-image
else
# Override these to pin a specific prometheus_api base image. The default is
# the SDK image that publish-images pushes to ghcr.io; its tags are
# <commit date>-<7 char sha>. Keep in step with platformctl's
# DEFAULT_BASE_IMAGE_* in ctl/platformctl/config.py.
PROMETHEUS_API_BASE_IMAGE_REPO ?= ghcr.io/idaholab/prometheus_core/prometheus_sdk-devel
PROMETHEUS_API_BASE_IMAGE_HASH ?= 20261223-9dc4f95
BASE_IMAGE_DEP :=
endif
export PROMETHEUS_API_BASE_IMAGE_REPO
export PROMETHEUS_API_BASE_IMAGE_HASH

# Path to the platform's common/certs/ directory, passed to embedded agent
# builds that install their own CAs (those building FROM a non-prometheus_api
# base). Default assumes the agent compose lives under platform/agents/<name>/,
# i.e. three levels below the platform root. Override in .env or on the make
# command line if your layout differs.
CERTS_CONTEXT ?= $(CURDIR)/../common/certs
export CERTS_CONTEXT

# Set DEBUG_AGENTS=true (in .env or on the command line) to also include
# agents/debug-agents/*/docker-compose.yml (one extra directory level deep).
# Default: false.
DEBUG_AGENTS ?= false

# Set OPTIONAL_AGENTS=true to also include agents/optional/*/docker-compose.yml:
# heavy agents most setups don't need (OSTI research pulls in PDF/ML
# dependencies and dominates the build time). Default: false.
OPTIONAL_AGENTS ?= false

# Set LOCAL_DEEPLYNX=true to also run DeepLynx (docker-compose.deeplynx.yml)
# from its published images, and point the platform at it: every start target
# first starts DeepLynx and runs `make deeplynx-setup`, which writes the
# DEEPLYNX_* settings to .env. Its web UI is at http://localhost:3000.
# Default: false. `make up` asks, in a terminal, until .env has a LOCAL_DEEPLYNX
# line (Enter = true).
LOCAL_DEEPLYNX ?= false
DEEPLYNX_SERVER_PORT ?= 5000
DEEPLYNX_DEP := $(if $(filter true,$(LOCAL_DEEPLYNX)),deeplynx-setup,)

# Set LOCAL_OIDC=true to also run a local Keycloak (docker-compose.oidc.yml)
# for the login page's "Sign in with ..." button. Only for local use: the
# realm, its client secret and its test user are fixed in the repository, and
# Keycloak listens on loopback only. Default: false. Set it in .env or on the
# command line, like LOCAL_DEEPLYNX.
LOCAL_OIDC ?= false
KEYCLOAK_PORT ?= 8180
export KEYCLOAK_PORT
KEYCLOAK_ADMIN ?= admin
export KEYCLOAK_ADMIN
KEYCLOAK_ADMIN_PASSWORD ?= admin
export KEYCLOAK_ADMIN_PASSWORD
KEYCLOAK_DB_PASSWORD ?= keycloak
export KEYCLOAK_DB_PASSWORD


# Set DEEPLYNX_INSIGHT=true to also start the DeepLynx Insight stack
# (docker-compose.deeplynx-insight.yml), which provides document ingestion and
# RAG query on top of the local DeepLynx. Requires LOCAL_DEEPLYNX=true: Insight
# builds from ./deeplynx.insight and connects to the DeepLynx database and
# server. Only for local use and CI. Default: false.
DEEPLYNX_INSIGHT ?= false

# Publish the client-agent port for host-driven full-system tests without
# changing the runtime API surface. The system-test suite itself never starts
# or reconfigures Docker.
PROMETHEUS_SYSTEM_TESTING ?= false
CLIENT_AGENT_PORT ?= 8001
PROMETHEUS_SYSTEM_TEST_URL ?= http://localhost:$(CLIENT_AGENT_PORT)

# E2E_TESTING=true adds docker-compose.e2e.yml, which points the backend at
# e2e/stub-client-agent: it answers chat turns with a fixed reply, so the
# frontend's full-stack tests need no LLM key. `make up-e2e` sets it.
E2E_TESTING ?= false

# Set PROFILE=prod to bring up the React frontend in production mode instead,
# or PROFILE= (empty) to exclude the React frontend entirely. Default: dev.
PROFILE ?= dev
PROFILE_FLAGS := $(if $(PROFILE),--profile $(PROFILE),)

# Extra flags for `docker compose up` in `make up`.
UP_ARGS ?=

# frontend-dev's node_modules is an anonymous volume, filled from the image when it
# is created. Compose keeps it across `up` (it only ever has the dependencies from
# the first image), and neither `up --renew-anon-volumes` nor compose's own `down`
# delete it, so each recreation leaves ~550 MB behind. So make down and
# clear-agent-registry (which every start target runs first) remove the container
# together with its volume, so it is refilled on every start (a few seconds): a
# rebuilt image's dependencies always show up and a root-owned copy from an older
# image can't break the dev server.
# A no-op when frontend-dev isn't running (e.g. PROFILE=prod).
RM_FRONTEND_DEV = $(COMPOSE) $(COMPOSE_FILES_NG) --profile dev rm -fsv frontend-dev

# That volume is refilled from whatever image frontend-dev already has, and the
# restart targets don't pass --build (unlike up), so they rebuild just this image
# first. Otherwise the first restart after an image change would refill it from the
# old image: root-owned files the dev server can't write to, or the previous
# dependencies. Every layer is cached unless package.json, the lockfile or the
# Dockerfile changed. Empty (no build) unless PROFILE=dev.
BUILD_FRONTEND_DEV = $(if $(filter dev,$(PROFILE)),$(COMPOSE) $(COMPOSE_FILES_NG) --profile dev build frontend-dev)

# The detached start targets (up, restart, ng-up, ng-restart) wait for every
# service with a healthcheck to report healthy (`docker compose up --wait`),
# then run `make check`. Set CHECK=false to return as soon as the containers
# are started instead.
CHECK ?= true
WAIT_TIMEOUT ?= 600
CHECK_TIMEOUT ?= 300
UP_WAIT := $(if $(filter true,$(CHECK)),--wait --wait-timeout $(WAIT_TIMEOUT),)
RUN_CHECK := $(if $(filter true,$(CHECK)),$(MAKE) --no-print-directory check,)

# Host ports that `make check` probes. The defaults must match the ones in the
# ports of backend, frontend-dev and frontend-prod in docker-compose.yml.
BACKEND_PORT ?= 8600
FRONTEND_DEV_PORT ?= 5150
FRONTEND_PROD_PORT ?= 8080
FRONTEND_PORT := $(if $(filter dev,$(PROFILE)),$(FRONTEND_DEV_PORT),$(if $(filter prod,$(PROFILE)),$(FRONTEND_PROD_PORT),))

# All per-agent compose files found on disk (checked-out submodules only).
# -L follows symlinks so symlinked agent directories are included.
AGENT_COMPOSE_FILES := $(shell find -L agents -mindepth 2 -maxdepth 2 -name docker-compose.yml 2>/dev/null | sort)
ifeq ($(DEBUG_AGENTS),true)
AGENT_COMPOSE_FILES += $(shell find -L agents/debug-agents -mindepth 2 -maxdepth 2 -name docker-compose.yml 2>/dev/null | sort)
endif
ifeq ($(OPTIONAL_AGENTS),true)
AGENT_COMPOSE_FILES += $(shell find -L agents/optional -mindepth 2 -maxdepth 2 -name docker-compose.yml 2>/dev/null | sort)
endif

# Warn if insight is included but local deeplynx is false
ifneq ($(filter true,$(DEEPLYNX_INSIGHT)),)
ifneq ($(LOCAL_DEEPLYNX),true)
$(warning DEEPLYNX_INSIGHT=true but LOCAL_DEEPLYNX is not true; DeepLynx Insight will not be included. Set LOCAL_DEEPLYNX=true to enable it.)
endif
endif

# Build the -f flags for docker compose.
COMPOSE_FILES := -f $(COMPOSE_BASE)
ifeq ($(PROMETHEUS_SYSTEM_TESTING),true)
COMPOSE_FILES += -f docker-compose.system-test.yml
endif
ifeq ($(E2E_TESTING),true)
COMPOSE_FILES += -f docker-compose.e2e.yml
endif
ifneq ($(AGENT_COMPOSE_FILES),)
COMPOSE_FILES += -f $(COMPOSE_AGENTS)
endif
ifeq ($(LOCAL_DEEPLYNX),true)
COMPOSE_FILES += -f docker-compose.deeplynx.yml
# Include the Insight stack only when both LOCAL_DEEPLYNX and DEEPLYNX_INSIGHT
# are true: Insight extends the DeepLynx services (database, server, volumes).
ifneq ($(filter true,$(DEEPLYNX_INSIGHT)),)
COMPOSE_FILES += -f docker-compose.deeplynx-insight.yml
endif
endif
ifeq ($(LOCAL_OIDC),true)
COMPOSE_FILES += -f docker-compose.oidc.yml
endif
# Automatically include docker-compose.override.yml if present (local dev overrides).
ifneq ($(wildcard docker-compose.override.yml),)
COMPOSE_FILES += -f docker-compose.override.yml
endif

# No-generate compose flags: include agents compose only if it already exists on disk.
COMPOSE_FILES_NG := -f $(COMPOSE_BASE)
ifeq ($(PROMETHEUS_SYSTEM_TESTING),true)
COMPOSE_FILES_NG += -f docker-compose.system-test.yml
endif
ifeq ($(E2E_TESTING),true)
COMPOSE_FILES_NG += -f docker-compose.e2e.yml
endif
ifneq ($(wildcard $(COMPOSE_AGENTS)),)
COMPOSE_FILES_NG += -f $(COMPOSE_AGENTS)
endif
ifeq ($(LOCAL_DEEPLYNX),true)
COMPOSE_FILES_NG += -f docker-compose.deeplynx.yml
ifneq ($(filter true,$(DEEPLYNX_INSIGHT)),)
COMPOSE_FILES_NG += -f docker-compose.deeplynx-insight.yml
endif
endif
ifeq ($(LOCAL_OIDC),true)
COMPOSE_FILES_NG += -f docker-compose.oidc.yml
endif
ifneq ($(wildcard docker-compose.override.yml),)
COMPOSE_FILES_NG += -f docker-compose.override.yml
endif

# The builds of the sdk base image, backend and frontend import the registry
# cache that publish-images writes. BUILD_CACHE is its prefix (one package per
# image); a fork can point it at its own. The tag is the host's platform. The
# agent images aren't published, so they build uncached. Importing a registry
# cache needs the containerd image store (Docker Desktop's default). Set
# USE_BUILD_CACHE=false (in .env or on the command line) to build without it,
# e.g. when offline. Default: true.
USE_BUILD_CACHE ?= true
BUILD_CACHE ?= ghcr.io/idaholab/prometheus_core/buildcache-prometheus
ifeq ($(USE_BUILD_CACHE),true)
BUILD_CACHE_PLATFORM ?= $(if $(filter arm64 aarch64,$(shell uname -m)),arm64,amd64)
export BUILD_CACHE
export BUILD_CACHE_PLATFORM
COMPOSE_FILES += -f docker-compose.build-cache.yml
COMPOSE_FILES_NG += -f docker-compose.build-cache.yml
endif

CLEAR_COMPOSE_FILES ?= $(COMPOSE_FILES_NG)

##@
##@ Help
##@

.PHONY: help
help: ##@ (Default) Print listing of key targets with their descriptions
	@printf "\nUsage: make <command>\n"
	@grep -F -h "##@" $(MAKEFILE_LIST) | grep -F -v grep -F | sed -e 's/\\$$//' | awk 'BEGIN {FS = ":*[[:space:]]*##@[[:space:]]*"}; \
	{ \
			if($$2 == "") \
					next; \
			else if($$0 ~ /^#/) \
					printf "\n\n%s\n", $$2; \
			else if($$1 == "") \
					printf "     %-20s%s\n", "", $$2; \
			else \
					printf "\n    \033[34m%-20s\033[0m %s", $$1, $$2; \
	}'
	@printf "\n\n"

##@
##@ Prerequisites
##@

# Shared with the repo-root infrastructure/ (local k3d cluster).
INFRA_SCRIPTS := ../infrastructure/scripts

.PHONY: check-prerequisites
check-prerequisites: ##@ Verify Docker before running platform tasks
	@SKIP_PREREQUISITES=$(SKIP_PREREQUISITES) $(INFRA_SCRIPTS)/check-local-prereqs.sh --compose

# These targets require the platform runtime prerequisites. Static tests,
# frontend-only tasks, help, and compose-file generation are intentionally
# excluded because they do not require certificates or Docker.
PREREQUISITE_TARGETS := \
	test-integration \
	test-infra \
	up \
	up-fg \
	restart \
	restart-fg \
	ng-up \
	ng-up-fg \
	ng-restart \
	ng-restart-fg \
	clear-agent-registry \
	deeplynx-setup \
	oidc-up \
	down \
	down-v \
	base-image \
	build \
	build-plain \
	logs \
	ps

$(PREREQUISITE_TARGETS): check-prerequisites

.PHONY: all up up-fg down down-v build base-image build-plain logs ps generate clean-generated regenerate restart restart-fg up-e2e down-e2e ng-up ng-up-fg ng-restart ng-restart-fg init-env clear-agent-registry deeplynx-setup oidc-up oidc-down oidc-reset clear-admin-users clobber help

FORCE:

## Generate the agents compose file from discovered agent compose files.
generate: $(COMPOSE_AGENTS)

# Generate a merged compose file with project-root-relative paths and shared
# build args. Docker Compose YAML anchors do not cross included files.
$(COMPOSE_AGENTS): FORCE $(AGENT_COMPOSE_FILES)
	@echo "# Auto-generated by 'make generate' - do not edit by hand."> $@
	@echo "# Re-run 'make generate' after checking out or removing agent submodules." >> $@
	@echo "" >> $@
	@echo "include:" >> $@
	@for f in $(AGENT_COMPOSE_FILES); do echo "  - $$f"; done >> $@
	@echo "Generated $(COMPOSE_AGENTS) with $(words $(AGENT_COMPOSE_FILES)) agent(s):"
	@for f in $(AGENT_COMPOSE_FILES); do echo "  $$f"; done

##@
##@ Tests
##@

.PHONY: test-static test-integration test-infra test-system

test-static: ##@ Run static infrastructure tests (no Docker needed)
	cd tests && uv run python -m pytest -m "not integration" -v

test-integration: ##@ Run integration tests (containers must be running)
	cd tests && uv run python -m pytest -m integration -v

test-infra: ##@ Run all infrastructure tests
	cd tests && uv run python -m pytest -v

.PHONY: check-markings
check-markings: ##@ Fail if a tracked .py/.ts/.tsx/.jsx file lacks the copyright marking
	python3 scripts/add_markings.py --check

test-system: export AGENT_SECRET := $(AGENT_SECRET)
test-system: export LLM_CONFIG_PROFILE := $(LLM_CONFIG_PROFILE)
test-system: export LLM_API_KEY := $(LLM_API_KEY)
test-system: export EMBEDDING_API_KEY := $(EMBEDDING_API_KEY)
test-system: export DEEPLYNX_BASE_URL := $(DEEPLYNX_BASE_URL)
test-system: export DEEPLYNX_KEY := $(DEEPLYNX_KEY)
test-system: export DEEPLYNX_SECRET := $(DEEPLYNX_SECRET)
test-system: export DEEPLYNX_ORG_ID := $(DEEPLYNX_ORG_ID)
test-system: export DEEPLYNX_PROJECT_ID := $(DEEPLYNX_PROJECT_ID)
test-system: export PROMETHEUS_SYSTEM_TEST_URL := $(PROMETHEUS_SYSTEM_TEST_URL)
test-system: ##@ Test the user experience on an already-running platform (start with PROMETHEUS_SYSTEM_TESTING=true)
	cd tests && uv run python -m pytest -m system system -v

# The agents come from the generated compose file at run time, so the ng-*
# targets check the agents they actually started.
.PHONY: check
check: ##@ Wait until the running platform answers on its host ports and every agent is registered with the backend
	python3 -u scripts/check_platform.py --timeout $(CHECK_TIMEOUT) \
		--backend-port $(BACKEND_PORT) \
		$(if $(FRONTEND_PORT),--frontend-port $(FRONTEND_PORT),) \
		agents/client-agent $$(sed -n 's#^  - \(.*\)/docker-compose.yml$$#\1#p' $(COMPOSE_AGENTS) 2>/dev/null)

##@
##@ Compose
##@

up: ##@ Clear agent registrations, build and start all services (detached), then wait until they are up (CHECK=false to skip). Set PROFILE=dev|prod to include the React frontend.
up: CLEAR_COMPOSE_FILES := $(COMPOSE_FILES) $(PROFILE_FLAGS)
up: $(BASE_IMAGE_DEP) generate clear-agent-registry $(DEEPLYNX_DEP)
	$(COMPOSE) $(COMPOSE_FILES) $(PROFILE_FLAGS) up --build -d $(UP_WAIT) $(UP_ARGS)
	$(RUN_CHECK)

up-fg: ##@ Clear agent registrations, then build and start all services (foreground). Set PROFILE=dev|prod to include the React frontend.
up-fg: CLEAR_COMPOSE_FILES := $(COMPOSE_FILES) $(PROFILE_FLAGS)
up-fg: $(BASE_IMAGE_DEP) generate clear-agent-registry $(DEEPLYNX_DEP)
	$(COMPOSE) $(COMPOSE_FILES) $(PROFILE_FLAGS) up --build

restart: ##@ Clear agent registrations, then restart all services without rebuilding (except the dev frontend image).
restart: CLEAR_COMPOSE_FILES := $(COMPOSE_FILES) $(PROFILE_FLAGS)
restart: generate clear-agent-registry $(DEEPLYNX_DEP)
	$(BUILD_FRONTEND_DEV)
	$(COMPOSE) $(COMPOSE_FILES) $(PROFILE_FLAGS) up -d $(UP_WAIT)
	$(RUN_CHECK)

restart-fg: ##@ Clear agent registrations, then restart all services without rebuilding (except the dev frontend image) (foreground).
restart-fg: CLEAR_COMPOSE_FILES := $(COMPOSE_FILES) $(PROFILE_FLAGS)
restart-fg: generate clear-agent-registry $(DEEPLYNX_DEP)
	$(BUILD_FRONTEND_DEV)
	$(COMPOSE) $(COMPOSE_FILES) $(PROFILE_FLAGS) up

ng-up: ##@ Clear agent registrations, then start without regenerating agents compose.
ng-up: $(BASE_IMAGE_DEP) clear-agent-registry $(DEEPLYNX_DEP)
	$(COMPOSE) $(COMPOSE_FILES_NG) $(PROFILE_FLAGS) up --build -d $(UP_WAIT)
	$(RUN_CHECK)

ng-up-fg: ##@ Clear agent registrations, then start without regenerating (foreground).
ng-up-fg: $(BASE_IMAGE_DEP) clear-agent-registry $(DEEPLYNX_DEP)
	$(COMPOSE) $(COMPOSE_FILES_NG) $(PROFILE_FLAGS) up --build

ng-restart: ##@ Clear agent registrations, then restart without rebuilding (except the dev frontend image) or regenerating.
ng-restart: clear-agent-registry $(DEEPLYNX_DEP)
	$(BUILD_FRONTEND_DEV)
	$(COMPOSE) $(COMPOSE_FILES_NG) $(PROFILE_FLAGS) up -d $(UP_WAIT)
	$(RUN_CHECK)

ng-restart-fg: ##@ Clear agent registrations, then restart without rebuilding (except the dev frontend image) or regenerating (foreground).
ng-restart-fg: clear-agent-registry $(DEEPLYNX_DEP)
	$(BUILD_FRONTEND_DEV)
	$(COMPOSE) $(COMPOSE_FILES_NG) $(PROFILE_FLAGS) up

# The work is done by the .env rule at the top, which runs for this goal as for
# every start target; this target only gives it a name.
init-env: ##@ Create .env from .env.example if missing (asking about the local SDK and DeepLynx), generate blank secrets, check the LLM API key
	@:

# Agents register with the backend at startup and the registry lives in Valkey,
# which persists across restarts. Clearing it on every launch keeps an agent that
# was removed (or renamed) from lingering as a tool. Valkey must be up to clear
# it, so this starts only redis; the start target that follows reuses it.
clear-agent-registry: ##@ Stop services (removing the dev frontend container and its node_modules) and delete the agent registrations from Valkey
	$(RM_FRONTEND_DEV)
	$(COMPOSE) $(CLEAR_COMPOSE_FILES) down --remove-orphans
	$(COMPOSE) $(CLEAR_COMPOSE_FILES) up -d redis
	@$(COMPOSE) $(CLEAR_COMPOSE_FILES) exec -T redis sh -c '\
		cli="valkey-cli --no-auth-warning -a $$REDIS_PASSWORD"; \
		for i in $$(seq 1 30); do $$cli ping >/dev/null 2>&1 && break; sleep 1; done; \
		printf "Cleared %s agent registration key(s).\n" "$$($$cli DEL prometheus:agent-registry prometheus:agent-registry:spiffe)"'

# The agents read DEEPLYNX_* when they start, so DeepLynx has to be up and its
# key in .env before the rest of the stack starts. Only the DeepLynx services
# start here, from just the files they need, so the ng-* targets still don't
# regenerate the agents compose file; the start target that follows reuses them.
deeplynx-setup: ##@ Start the local DeepLynx (LOCAL_DEEPLYNX=true) and save a project and API key for it in .env
	@if [ "$(LOCAL_DEEPLYNX)" != true ]; then \
		printf "LOCAL_DEEPLYNX is not true; set it (in .env or on the command line) to run DeepLynx locally.\n"; \
		exit 1; \
	fi
	$(COMPOSE) -f $(COMPOSE_BASE) -f docker-compose.deeplynx.yml up -d --wait --wait-timeout $(WAIT_TIMEOUT) deeplynx-postgres deeplynx-server deeplynx-ui
	@python3 scripts/deeplynx_setup.py --port $(DEEPLYNX_SERVER_PORT)

# A local Keycloak for the login page's "Sign in with ..." button. Included in
# the platform project when LOCAL_OIDC=true (like LOCAL_DEEPLYNX), so it shares
# the platform's agent-network and lifecycle. See docs/docs/local-oidc.md.

oidc-up: ##@ Start the local Keycloak (needs LOCAL_OIDC=true; see docs/docs/local-oidc.md)
	@if [ "$(LOCAL_OIDC)" != true ]; then \
		printf "LOCAL_OIDC is not true; set it (in .env or on the command line) to run Keycloak locally.\n"; \
		exit 1; \
	fi
	$(COMPOSE) $(COMPOSE_FILES) $(PROFILE_FLAGS) up -d --wait --wait-timeout $(WAIT_TIMEOUT) keycloak-db keycloak
	@printf "Keycloak is up at http://localhost:%s (admin user: %s).\n" "$(KEYCLOAK_PORT)" "$(KEYCLOAK_ADMIN)"
	@printf "Register it once under Admin -> Identity Providers; see docs/docs/local-oidc.md.\n"

# oidc-down and oidc-reset name the compose file themselves (like deeplynx-setup),
# so they also work after LOCAL_OIDC was switched off again.
oidc-down: ##@ Stop the local Keycloak, keeping its realm (use oidc-reset to discard it)
	$(COMPOSE) -f $(COMPOSE_BASE) -f docker-compose.oidc.yml rm --stop --force keycloak keycloak-db

oidc-reset: ##@ Stop the local Keycloak and delete its database, so the realm is re-imported next start
	$(COMPOSE) -f $(COMPOSE_BASE) -f docker-compose.oidc.yml rm --stop --force keycloak keycloak-db
	@volume=$$(docker volume ls -q --filter "label=com.docker.compose.project=$(COMPOSE_PROJECT_NAME)" --filter "label=com.docker.compose.volume=keycloak-db-data"); \
	if [ -n "$$volume" ]; then docker volume rm -f $$volume; else printf "Volume keycloak-db-data does not exist; nothing to remove.\n"; fi

clear-admin-users: ##@ Delete all rows from admin-db's users table (re-triggers the first-run setup wizard)
	@if ! $(COMPOSE) $(COMPOSE_FILES) $(PROFILE_FLAGS) ps --status running --services 2>/dev/null | grep -qx admin-db; then \
		printf "admin-db is not running; start the platform first ('make up') before running this target.\n"; \
		exit 1; \
	fi
	$(COMPOSE) $(COMPOSE_FILES) $(PROFILE_FLAGS) exec -T admin-db psql -U admin -d prometheus -c "TRUNCATE TABLE users;"
	@printf "Deleted all rows from admin-db's users table -- the platform will show the first-run setup wizard again.\n"

# Volumes whose contents are tied to secrets generated into .env: admin-db's
# Postgres data dir (its password is fixed at first init, admin rows are
# encrypted with ADMIN_DB_ENCRYPTION_KEY) and Valkey (sessions and history of
# users that live in admin-db). Caches (mesh-cache, model caches) are kept.
CLOBBER_VOLUMES := admin-db-data valkey-data

clobber: ##@ Stop services and delete the DB and Valkey volumes (users, keys, history). For reinstalling after .env was lost.
	@printf "This deletes ALL users, signing keys, OIDC config, and chat history of\n"
	@printf "compose project '%s' (volumes: %s).\n" "$(COMPOSE_PROJECT_NAME)" "$(CLOBBER_VOLUMES)"
	@printf "The setup wizard runs again on the next 'make up'. Type 'clobber' to confirm: "; \
	read answer; \
	if [ "$$answer" != "clobber" ]; then printf "Aborted.\n"; exit 1; fi
	$(COMPOSE) $(COMPOSE_FILES_NG) $(PROFILE_FLAGS) down --remove-orphans
	@set -e; \
	for v in $(CLOBBER_VOLUMES); do \
		volume=$$(docker volume ls -q \
			--filter "label=com.docker.compose.project=$(COMPOSE_PROJECT_NAME)" \
			--filter "label=com.docker.compose.volume=$$v"); \
		if [ -n "$$volume" ]; then \
			docker volume rm -f $$volume; \
		else \
			printf "Volume %s does not exist; nothing to remove.\n" "$$v"; \
		fi; \
	done

down: ##@ Stop all services
	$(RM_FRONTEND_DEV)
	$(COMPOSE) $(COMPOSE_FILES) $(PROFILE_FLAGS) down

# The e2e stack: the platform for the frontend's full-stack tests
# (frontend/e2e/full/), served by nginx (PROFILE=prod), with a stub agent
# answering chat turns (E2E_TESTING=true). It's its own compose
# project on its own host ports, so it runs beside a dev stack without touching
# it, and it skips DeepLynx and the debug and optional agents. Those agent
# settings change which agents `generate` lists, so the stack gets its own
# generated agents file: a dev stack in the same checkout keeps
# docker-compose.agents.yml, with its debug agents. up-e2e prepares .env itself,
# so the make it starts only reads it (ENV_READY=true).
# Every SDK agent checks at startup that DeepLynx has credentials and a project,
# and exits if not, but .env.example leaves them blank. The tests never reach
# DeepLynx, so the stack sets made-up ones (a command-line value beats .env), and
# blanks the JWT token, which the check refuses to combine with a key. A
# developer's real DeepLynx credentials stay out of this stack.
# The same for the LLM: compose needs a profile, but a model is only called
# while an agent handles a chat turn, and here the stub agent answers every turn
# without one (E2E_TESTING=true, docker-compose.e2e.yml). So the stack sets a
# profile with a made-up key, and blanks a custom LLM_CONFIG_FILE (which would
# replace the profile) and the embedding key. A developer's real LLM key stays out
# of this stack, and a fresh clone needs none.
# Its ports are on loopback only (PUBLISH_ADDR): its admin, e2e-admin, has the
# password in the repo, and Docker Engine's port rules bypass ufw and firewalld,
# so on 0.0.0.0 anyone on the network could sign in as it.
# Its host ports default to ones a dev stack doesn't use. If one is taken on your
# machine, move it with its E2E_ name, for example
# `make up-e2e E2E_ADMIN_DB_LOCAL_PORT=5452`. The plain name, such as
# ADMIN_DB_LOCAL_PORT, is the dev stack's and doesn't reach this stack. A moved
# frontend port also needs E2E_BASE_URL for the tests (playwright.full.config.ts).
E2E_ADMIN_DB_LOCAL_PORT ?= 5442
E2E_REDIS_LOCAL_PORT ?= 6390
E2E_BACKEND_PORT ?= 8610
E2E_FRONTEND_PROD_PORT ?= 8090
E2E_STACK := COMPOSE_PROJECT_NAME=prometheus_e2e PROFILE=prod E2E_TESTING=true \
	COMPOSE_AGENTS=docker-compose.agents.e2e.yml \
	LOCAL_DEEPLYNX=false DEBUG_AGENTS=false OPTIONAL_AGENTS=false \
	DEEPLYNX_KEY=e2e-not-real DEEPLYNX_SECRET=e2e-not-real DEEPLYNX_JWT_TOKEN= \
	DEEPLYNX_ORG_ID=1 DEEPLYNX_PROJECT_ID=1 \
	LLM_CONFIG_PROFILE=anthropic LLM_CONFIG_FILE= LLM_API_KEY=e2e-not-real EMBEDDING_API_KEY= \
	PUBLISH_ADDR=127.0.0.1 ADMIN_DB_LOCAL_PORT=$(E2E_ADMIN_DB_LOCAL_PORT) \
	REDIS_LOCAL_PORT=$(E2E_REDIS_LOCAL_PORT) BACKEND_PORT=$(E2E_BACKEND_PORT) \
	FRONTEND_PROD_PORT=$(E2E_FRONTEND_PROD_PORT)

# What the .env rule at the top passes to init_env.py when the goal is up-e2e
# (E2E_STACK only reaches the make that up-e2e starts, after .env is ready). The
# stack never runs DeepLynx, so it doesn't ask whether to. A variable set in the
# script's environment is neither asked about nor saved, so a later `make up`
# still asks. The stack brings its own LLM profile and key, so the script doesn't
# ask for, save or require one either (INIT_ENV_SKIP_LLM): a placeholder key typed
# here would end up in .env and break chat on the next `make up`.
E2E_INIT_ENV := LOCAL_DEEPLYNX=false INIT_ENV_SKIP_LLM=true

up-e2e: ##@ Start the e2e stack for the frontend's full-stack tests (nginx on http://localhost:8090), beside any dev stack
	$(MAKE) --no-print-directory up $(E2E_STACK) ENV_READY=true

down-e2e: ##@ Stop the e2e stack and delete its data, so the next run starts fresh
	$(MAKE) --no-print-directory down-v $(E2E_STACK)

down-v: ##@ Stop all services and remove volumes
	$(COMPOSE) $(COMPOSE_FILES) $(PROFILE_FLAGS) down -v

base-image: ##@ Build the prometheus_api base image from ../sdk (automatic before builds when LOCAL_SDK=true)
	$(MAKE) -C ../sdk build-local LOCAL_IMAGE=$(PROMETHEUS_API_BASE_IMAGE_REPO):$(PROMETHEUS_API_BASE_IMAGE_HASH) \
		$(if $(filter true,$(USE_BUILD_CACHE)),CACHE_FROM=$(BUILD_CACHE)_sdk-devel:$(BUILD_CACHE_PLATFORM))

build: ##@ Build images without starting
build: $(BASE_IMAGE_DEP) generate
	$(COMPOSE) $(COMPOSE_FILES) $(PROFILE_FLAGS) build

build-plain: ##@ Build images with plain (verbose) progress output
build-plain: $(BASE_IMAGE_DEP) generate
	$(CONTAINER_RUNTIME) $(COMPOSE_FILES) $(PROFILE_FLAGS) build --progress=plain

logs: ##@ Tail logs for all services (SERVICE=<name> to filter)
	$(COMPOSE) $(COMPOSE_FILES) logs -f $(SERVICE)

ps: ##@ Show running service status
	$(COMPOSE) $(COMPOSE_FILES) ps

clean-generated: ##@ Remove the generated agents compose file.
	rm -f $(COMPOSE_AGENTS)

regenerate: ##@ Regenerate the agents compose file
regenerate: clean-generated generate

##@
##@ Local Kubernetes cluster (k3d)
##@

.PHONY: cluster-deeplynx-check cluster-dev-preflight cluster-up cluster-dev cluster-stop cluster-down cluster-reset cluster-push cluster-deploy cluster-status cluster-logs

# Images cluster-deploy pulls: $(PROMETHEUS_IMAGE_REGISTRY)/prometheus_<name>-devel:$(PROMETHEUS_IMAGE_TAG),
# as published by .github/workflows/publish.yml. latest until publish-images has pushed
# the client-agent and synthesis-agent images, then a pinned <date>-<sha> tag again,
# bumped deliberately. With latest the pods pull on every start, so they don't keep
# whichever latest a node pulled first
PROMETHEUS_IMAGE_REGISTRY ?= ghcr.io/idaholab/prometheus_core
PROMETHEUS_IMAGE_TAG      ?= latest
CLUSTER_NAMESPACE         ?= prometheus
HELM_CHART                := ../infrastructure/helm/prometheus
# Every agent's helm-values.yaml, plus values-debug.yaml with DEBUG_AGENTS=true
# and the optional agents with OPTIONAL_AGENTS=true (they ship disabled)
HELM_AGENT_VALUES         := $(foreach f,$(sort $(shell find agents -name helm-values.yaml 2>/dev/null)),-f $(f))
HELM_AGENT_VALUES         += $(if $(filter true,$(DEBUG_AGENTS)),-f $(HELM_CHART)/values-debug.yaml)
HELM_AGENT_VALUES         += $(if $(filter true,$(OPTIONAL_AGENTS)),$(foreach f,$(sort $(shell find agents/optional -name helm-values.yaml 2>/dev/null)),--set agents.$(notdir $(patsubst %/,%,$(dir $(f)))).enabled=true))
# Extra helm upgrade flags, e.g. HELM_ARGS="--set global.image.registry=k3d-prometheus-registry.localhost:5001"
HELM_ARGS                 ?=
KUBE_CONTEXT              := k3d-prometheus
# Set EXTRA_CA_CERT=/path/to/ca.pem behind a TLS-inspecting proxy, so the backend
# and the agents trust it for outbound HTTPS. Unset by default.
EXTRA_CA_CERT             ?=
KUBECTL                   := kubectl --context $(KUBE_CONTEXT) -n $(CLUSTER_NAMESPACE)
# The first 16 hex digits of .env's SHA-256, the envChecksum that restarts the pods
# when .env changes. The Tiltfile runs the same command. python3, which init-env
# already needs, rather than sha256sum, which macOS before 15 and minimal Linux lack
ENV_CHECKSUM              := python3 -c 'import hashlib, pathlib, sys; print(hashlib.sha256(pathlib.Path(sys.argv[1]).read_bytes()).hexdigest()[:16])' .env

cluster-up: ##@ Create (or start) the local k3d cluster with its image registry on localhost:5001
	@SKIP_PREREQUISITES=$(SKIP_PREREQUISITES) $(INFRA_SCRIPTS)/check-local-prereqs.sh --cluster
	@# Make doesn't export what it reads from .env, so the proxy is passed on by hand.
	@# The line is silent (@) because the proxy URL can hold a password
	@HTTP_PROXY='$(HTTP_PROXY)' HTTPS_PROXY='$(HTTPS_PROXY)' NO_PROXY='$(NO_PROXY)' \
		$(INFRA_SCRIPTS)/cluster-up.sh

# The agents won't start without DeepLynx credentials, and the cluster doesn't
# run DeepLynx, so nothing fills them in. Stop before the base image build and
# helm's 10-minute --wait, which is where a blank one showed up before
cluster-deeplynx-check: init-env
	@$(INFRA_SCRIPTS)/sync-env-secrets.sh --check .env

# Before the base image build, which takes minutes: a missing tool or cluster
# should stop cluster-dev at once
cluster-dev-preflight: init-env
	@SKIP_PREREQUISITES=$(SKIP_PREREQUISITES) $(INFRA_SCRIPTS)/check-local-prereqs.sh --cluster-dev
	@k3d cluster get prometheus >/dev/null 2>&1 || { echo "[ERROR] No k3d cluster. Run make cluster-up first." >&2; exit 1; }

cluster-dev: ##@ Run the stack on the k3d cluster with hot reload, through Tilt (after cluster-up)
cluster-dev: init-env cluster-dev-preflight cluster-deeplynx-check $(BASE_IMAGE_DEP)
	@# Silent (@) because the proxy URL can hold a password, as in cluster-up
	@DEBUG_AGENTS=$(DEBUG_AGENTS) OPTIONAL_AGENTS=$(OPTIONAL_AGENTS) EXTRA_CA_CERT=$(EXTRA_CA_CERT) \
		HTTP_PROXY='$(HTTP_PROXY)' HTTPS_PROXY='$(HTTPS_PROXY)' NO_PROXY='$(NO_PROXY)' \
		tilt up --context $(KUBE_CONTEXT)

cluster-stop: ##@ Stop the local k3d cluster and keep its data (make cluster-up starts it again)
	k3d cluster stop prometheus

cluster-down: ##@ Delete the local k3d cluster and its registry (pushed images are lost)
	k3d cluster delete prometheus

cluster-reset: ##@ Delete and recreate the local k3d cluster, for a clean start
	@$(MAKE) --no-print-directory cluster-down
	@$(MAKE) --no-print-directory cluster-up

cluster-push: ##@ Push the images make build made to the k3d registry (then cluster-deploy PROMETHEUS_IMAGE_REGISTRY=k3d-prometheus-registry.localhost:5001 PROMETHEUS_IMAGE_TAG=local)
	@$(INFRA_SCRIPTS)/cluster-push-images.sh $(COMPOSE_PROJECT_NAME) $(or $(PUSH_TAG),local)

cluster-deploy: ##@ Deploy the stack to the k3d cluster from the published images (PROMETHEUS_IMAGE_TAG=...)
cluster-deploy: init-env cluster-deeplynx-check
	@# The sync below makes the Secrets, so the chart must not: in generated
	@# mode helm would refuse to take over the Secrets the sync made
	$(if $(findstring secrets.mode,$(HELM_ARGS)),$(error cluster-deploy copies .env into the Secrets (env mode) and can't take secrets.mode in HELM_ARGS. For generated or existing, run helm upgrade --install yourself; see "Secrets modes" in docs/docs/dev-docs/configuration-reference.md))
	@SKIP_PREREQUISITES=$(SKIP_PREREQUISITES) $(INFRA_SCRIPTS)/check-local-prereqs.sh --cluster
	kubectl --context $(KUBE_CONTEXT) create namespace $(CLUSTER_NAMESPACE) --dry-run=client -o yaml \
		| kubectl --context $(KUBE_CONTEXT) apply -f -
	@# .env stays the one source of secrets, for Compose and the cluster alike
	$(INFRA_SCRIPTS)/sync-env-secrets.sh .env $(KUBE_CONTEXT) $(CLUSTER_NAMESPACE)
ifneq ($(EXTRA_CA_CERT),)
	$(KUBECTL) create configmap prometheus-extra-ca --from-file=ca.crt=$(EXTRA_CA_CERT) --dry-run=client -o yaml \
		| $(KUBECTL) apply -f -
endif
	@# Hashed first, so a failure stops here instead of deploying with no envChecksum
	checksum=$$($(ENV_CHECKSUM)) && \
	helm upgrade --install prometheus $(HELM_CHART) \
		--kube-context $(KUBE_CONTEXT) --namespace $(CLUSTER_NAMESPACE) \
		-f $(HELM_CHART)/values-dev.yaml $(HELM_AGENT_VALUES) \
		--set global.image.registry=$(PROMETHEUS_IMAGE_REGISTRY) \
		--set global.image.tag=$(PROMETHEUS_IMAGE_TAG) \
		$(if $(filter latest,$(PROMETHEUS_IMAGE_TAG)),--set global.image.pullPolicy=Always) \
		$(if $(EXTRA_CA_CERT),--set extraCaCert.configMap=prometheus-extra-ca) \
		--set-string envChecksum=$$checksum \
		--wait --timeout 10m $(HELM_ARGS)
ifeq ($(CHECK),true)
	@# Like make up: return only once the ingress answers and every agent is registered
	$(INFRA_SCRIPTS)/cluster-check.sh $(KUBE_CONTEXT) $(CLUSTER_NAMESPACE) $(CHECK_TIMEOUT) \
		agents/client-agent $$(find agents -name helm-values.yaml -exec dirname {} \; | sort)
endif

cluster-status: ##@ Show the stack's pods, services and ingress in the k3d cluster
	$(KUBECTL) get pods,svc,ingress,pvc

# SERVICE, as for make logs; SVC too, its first name. redis and admin-db are
# StatefulSets, so the name is looked up among both kinds
cluster-logs: ##@ Follow one service's logs in the k3d cluster (SERVICE=backend; SVC= also works)
	@name='$(or $(SERVICE),$(SVC),backend)'; \
	workloads=$$($(KUBECTL) get deployments,statefulsets -o name) || exit 1; \
	workload=$$(printf '%s\n' "$$workloads" | awk -F/ -v n="$$name" '$$2 == n'); \
	if [ -z "$$workload" ]; then \
		echo "[ERROR] No service $$name in the cluster. Its services:" >&2; \
		printf '%s\n' "$$workloads" | sed 's|.*/|  |' >&2; \
		exit 1; \
	fi; \
	$(KUBECTL) logs -f "$$workload" --all-containers

##@
##@ Frontend (React)
##@

.PHONY: react-dev react-build react-check react-test-e2e react-storybook react-test-storybook

react-dev: ##@ Run React frontend dev server on host, no Docker (frontend/)
	$(MAKE) -C frontend dev

react-build: ##@ Build React frontend for production (frontend/)
	$(MAKE) -C frontend build

react-check: ##@ Run React frontend lint + typecheck + unit and component tests (frontend/)
	$(MAKE) -C frontend check

react-test-e2e: ##@ Run React frontend end-to-end tests in headless Chromium (frontend/)
	$(MAKE) -C frontend test-e2e

react-storybook: ##@ Run the Storybook dev server for the shared React components on port 6006, until stopped (frontend/)
	$(MAKE) -C frontend storybook

react-test-storybook: ##@ Check every Storybook story for WCAG 2.1 AA problems in Chromium, both themes (frontend/)
	$(MAKE) -C frontend test-storybook
