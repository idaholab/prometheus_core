COMPOSE := docker compose

COMPOSE_BASE := docker-compose.yml
COMPOSE_NET_INTERNAL := docker-compose.net_internal.yml
COMPOSE_NET_EXTERNAL := docker-compose.net_external.yml

# Read only the external-mode selectors from .env. Docker Compose still reads
# .env itself for service configuration interpolation.
define read_dotenv
$(strip $(shell if [ -f .env ]; then sed -n 's/^[[:space:]]*$(1)[[:space:]]*=[[:space:]]*//p' .env | tail -n 1; fi))
endef

# Like read_dotenv, but returns the value the way Docker Compose reads it: a
# trailing " # comment" and one pair of surrounding quotes are removed. Make,
# the recipe and Compose then all see the same value.
define read_dotenv_value
$(strip $(shell if [ -f .env ]; then sed -n 's/^[[:space:]]*$(1)[[:space:]]*=[[:space:]]*//p' .env | tail -n 1 | sed -e 's/[[:space:]][[:space:]]*\#.*$$//' -e 's/[[:space:]]*$$//' -e 's/^"\(.*\)"$$/\1/' -e "s/^'\(.*\)'$$/\1/"; fi))
endef

EXTERNAL_AGENT_HOST ?= $(call read_dotenv,EXTERNAL_AGENT_HOST)
EXTERNAL_AGENT_PORT ?= $(call read_dotenv,EXTERNAL_AGENT_PORT)
export EXTERNAL_AGENT_HOST EXTERNAL_AGENT_PORT

# Compose project of the platform whose Docker network internal mode joins. The
# platform names that network <COMPOSE_PROJECT_NAME>_agent-network, so set
# PROMETHEUS_PLATFORM_PROJECT (in .env or on the command line) to the project
# name of a platform started under another COMPOSE_PROJECT_NAME. Must match
# docker-compose.net_internal.yml.
PROMETHEUS_PLATFORM_PROJECT ?= $(call read_dotenv_value,PROMETHEUS_PLATFORM_PROJECT)
ifeq ($(strip $(PROMETHEUS_PLATFORM_PROJECT)),)
PROMETHEUS_PLATFORM_PROJECT := prometheus_platform
endif
export PROMETHEUS_PLATFORM_PROJECT

# Set LOCAL_SDK=true (in .env or on the command line) to build FROM the
# prometheus_api base image the platform built locally (`make base-image` in
# platform/) instead of pulling from the registry. Must match platform/Makefile.
LOCAL_SDK ?= $(call read_dotenv,LOCAL_SDK)
LOCAL_SDK_IMAGE := prometheus_api:local

ifeq ($(LOCAL_SDK),true)
export PROMETHEUS_API_BASE_IMAGE_REPO := prometheus_api
export PROMETHEUS_API_BASE_IMAGE_HASH := local
endif

HAS_EXTERNAL_AGENT_HOST := $(if $(strip $(EXTERNAL_AGENT_HOST)),yes,no)
HAS_EXTERNAL_AGENT_PORT := $(if $(strip $(EXTERNAL_AGENT_PORT)),yes,no)

ifeq ($(HAS_EXTERNAL_AGENT_HOST)-$(HAS_EXTERNAL_AGENT_PORT),no-no)
NETWORK_MODE := internal
COMPOSE_NET := -f $(COMPOSE_NET_INTERNAL)
else ifeq ($(HAS_EXTERNAL_AGENT_HOST)-$(HAS_EXTERNAL_AGENT_PORT),yes-yes)
NETWORK_MODE := external
COMPOSE_NET := -f $(COMPOSE_NET_EXTERNAL)
else
NETWORK_MODE := invalid
COMPOSE_NET :=
endif

COMPOSE_FILES := $(strip -f $(COMPOSE_BASE) $(COMPOSE_NET))

.PHONY: help validate-mode validate-network check-base-image up up-fg down logs

help: ##@ (Default) Print listing of key targets with their descriptions
	@printf "\nUsage: make <command>\n"
	@grep -F -h "##@" $(MAKEFILE_LIST) | grep -Fv grep | grep -Fv 'FS =' | sed 's/\\$$//' | \
	awk 'BEGIN {FS = ":*[[:space:]]*##@[[:space:]]*"}; \
	{ \
		if ($$2 == "") next; \
		else if ($$0 ~ /^#/) printf "\n\n%s\n", $$2; \
		else if ($$1 == "") printf "     %-20s%s\n", "", $$2; \
		else printf "\n    \033[34m%-20s\033[0m %s", $$1, $$2; \
	}'
	@printf "\n\n"

##@
##@ Compose
##@

validate-mode:
ifeq ($(NETWORK_MODE),invalid)
	$(error EXTERNAL_AGENT_HOST and EXTERNAL_AGENT_PORT must be set together, or neither set)
endif

# Only the goals that start the agent need the platform's network to exist;
# down and logs work on an agent whose platform has already stopped.
validate-network: validate-mode
ifeq ($(NETWORK_MODE),internal)
	@p="$$PROMETHEUS_PLATFORM_PROJECT"; \
	if ! printf '%s\n' "$$p" | grep -Eq '^[a-z0-9][a-z0-9_-]*$$'; then \
		echo "PROMETHEUS_PLATFORM_PROJECT must be a Docker Compose project name ([a-z0-9][a-z0-9_-]*), got: $$p"; \
		exit 1; \
	fi; \
	nets=$$(docker network ls --format '{{.Name}}') || { echo "Could not list Docker networks (is the Docker daemon running and reachable?)"; exit 1; }; \
	if ! printf '%s\n' "$$nets" | grep -Fxq -- "$${p}_agent-network"; then \
		printf '\nThe Prometheus Platform must be launched first when internal network mode is selected.\n'; \
		printf "(Looking for the Docker network '%s_agent-network'; set PROMETHEUS_PLATFORM_PROJECT to use another platform.)\n" "$$p"; \
		others=$$(printf '%s\n' "$$nets" | sed -n 's/_agent-network$$//p' | sort); \
		if [ -n "$$others" ]; then \
			echo "Platforms running now (set PROMETHEUS_PLATFORM_PROJECT to one of these):"; \
			printf '%s\n' "$$others" | sed 's/^/  /'; \
		fi; \
		echo "For standalone agent testing/debugging launch with:"; \
		printf 'EXTERNAL_AGENT_HOST=localhost EXTERNAL_AGENT_PORT=8000 make %s\n\n' "$(MAKECMDGOALS)"; \
		exit 1; \
	fi; \
	printf "Joining the Docker network '%s_agent-network' (platform project '%s').\n" "$$p" "$$p"
endif

check-base-image:
ifeq ($(LOCAL_SDK),true)
	@if ! docker image inspect $(LOCAL_SDK_IMAGE) >/dev/null 2>&1; then \
		echo "\nLOCAL_SDK=true but the $(LOCAL_SDK_IMAGE) base image does not exist."; \
		echo "Build it from the monorepo first:"; \
		echo "  make -C <monorepo>/platform base-image\n"; \
		exit 1; \
	fi
endif

up: ##@ Build and start the agent (detached)
up: validate-network check-base-image
	$(COMPOSE) $(COMPOSE_FILES) up --build -d

up-fg: ##@ Build and start the agent (foreground)
up-fg: validate-network check-base-image
	$(COMPOSE) $(COMPOSE_FILES) up --build

down: ##@ Stop and remove the agent
down: validate-mode
	$(COMPOSE) $(COMPOSE_FILES) down

logs: ##@ Tail agent logs (SERVICE=name for one service)
logs: validate-mode
	$(COMPOSE) $(COMPOSE_FILES) logs -f $(SERVICE)
