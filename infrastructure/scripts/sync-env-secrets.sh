#!/usr/bin/env bash
# Copy platform/.env into the two Secrets the Helm chart reads:
#
#   prometheus-env          every agent and the backend (envFrom)
#   prometheus-env-private  keys only some pods may see (secretKeyRef):
#                           the backend's signing and admin-plane keys and the
#                           database passwords
#
# Only the keys named below are copied; every other .env key stays on the host.
# The shared Secret holds exactly what Compose gives the agents from .env
# (x-common-env and the agents' own environment), less what the chart sets
# itself (REGISTRY_URL, REDIS_URL, JWKS_URL). So no pod sees the local
# DeepLynx's secrets, the proxy and its credentials, ADMIN_DATABASE_URL or
# anything else Compose keeps off the agents. A key an agent gets from .env in
# Compose goes in shared_keys too; test_cluster_scripts.py checks the two agree.
#
# Re-running updates both Secrets in place; values never pass through Helm.
#
# With --check it changes nothing and runs no kubectl: it reads the file the
# same way and exits 1, saying what to set, if the DeepLynx credentials every
# agent refuses to start without are incomplete. The cluster never runs
# DeepLynx, so nothing fills them in as `make up` does with LOCAL_DEEPLYNX=true.
# make cluster-dev and cluster-deploy run it before their slow steps.
#
# Usage: sync-env-secrets.sh <env-file> <kube-context> <namespace>
#        sync-env-secrets.sh --check <env-file>
set -euo pipefail

check=false
if [ "${1:-}" = --check ]; then
  check=true
  shift
fi
env_file="$1"
context="${2:-}"
namespace="${3:-}"

# Space-separated, for the " $key " matches below; a \ at the end of a line
# inside the quotes joins it to the next
shared_keys="AGENT_SECRET AGENT_SECRET_REQUIRED REDIS_PASSWORD \
  ARTIFACT_REGISTRY_TTL_SECONDS CREDENTIAL_BROKER PROMETHEUS_MAX_UPLOAD_BYTES \
  ORCHESTRATOR_TASK_PLAN \
  ORCHESTRATOR_COMPACTION ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS \
  LLM_CONFIG_PROFILE LLM_CONFIG_FILE LLM_API_KEY EMBEDDING_API_KEY \
  DEEPLYNX_BASE_URL DEEPLYNX_KEY DEEPLYNX_SECRET DEEPLYNX_JWT_TOKEN \
  DEEPLYNX_ORG_ID DEEPLYNX_PROJECT_ID DEEPLYNX_DATA_SOURCE_ID \
  USER_IDENTITY_PUBLIC_KEY USER_IDENTITY_ISS USER_IDENTITY_AUD USER_IDENTITY_REQUIRED"
private_keys="BACKEND_JWT_SECRET USER_IDENTITY_PRIVATE_KEY ADMIN_DB_ENCRYPTION_KEY ADMIN_DB_PASSWORD"

# One file per key, named after it, which kubectl's --from-file=<dir> copies
# into the Secret byte for byte. Not an env file: a value can hold a newline
# (a PEM key), and --from-env-file takes one line per key
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
shared="$tmp/shared"
private="$tmp/private"
mkdir "$shared" "$private"

# Sets $unescaped to $1 with the escapes Compose expands inside double quotes:
# \n \r \t \a \b \f \v, and \\ \" \$ for the character itself. Any other
# backslash stays as it is, as in Compose. prometheus-identity-keygen prints
# its PEMs this way, as "-----BEGIN ...-----\n...". A variable, not $(...),
# which would drop the PEM's final newline. Indexes the string rather than
# cutting it down, which would copy it once per character
unescape() {
  local in="$1" out="" i=0 c
  while [ "$i" -lt "${#in}" ]; do
    c="${in:$i:1}"
    i=$((i + 1))
    if [ "$c" = "\\" ] && [ "$i" -lt "${#in}" ]; then
      c="${in:$i:1}"
      i=$((i + 1))
      case "$c" in
        n) c=$'\n' ;;
        r) c=$'\r' ;;
        t) c=$'\t' ;;
        a) c=$'\a' ;;
        b) c=$'\b' ;;
        f) c=$'\f' ;;
        v) c=$'\v' ;;
        "\\" | '"' | '$') ;;
        *) c="\\$c" ;;
      esac
    fi
    out="$out$c"
  done
  unescaped="$out"
}

# KEY=value lines only; comments and blanks are dropped. An empty value is
# skipped, so optional keys stay unset in the pod as they are in Compose.
#
# Each line is read the way Compose reads .env: an optional `export `, spaces
# around the = and the value, one pair of quotes with anything after the
# closing quote dropped, the escapes above inside double quotes only, and a
# comment from the first " #" of an unquoted value (`K=x # note` is x,
# `K=x#y` is x#y). A later line for the same key wins, as in Compose.
line_re='^[[:space:]]*(export[[:space:]]+)?([A-Z][A-Z0-9_]*)[[:space:]]*=[[:space:]]*(.*)$'
double_re='^"((\\.|[^"\\])*)"'
single_re="^'([^']*)'"
while IFS= read -r line || [ -n "$line" ]; do
  line="${line%$'\r'}"
  [[ "$line" =~ $line_re ]] || continue
  key="${BASH_REMATCH[2]}"
  value="${BASH_REMATCH[3]}"
  if [[ "$value" =~ $double_re ]]; then
    unescape "${BASH_REMATCH[1]}"
    value="$unescaped"
  elif [[ "$value" =~ $single_re ]]; then
    value="${BASH_REMATCH[1]}"
  else
    value="${value%% #*}"
    value="${value%"${value##*[![:space:]]}"}"
  fi
  [ -n "$value" ] || continue
  if [[ " $private_keys " == *" $key "* ]]; then
    printf '%s' "$value" > "$private/$key"
  elif [[ " $shared_keys " == *" $key "* ]]; then
    printf '%s' "$value" > "$shared/$key"
  fi
done < "$env_file"

# The rule the SDK applies at startup (_validate_deeplynx_configuration):
# a JWT, or a key and a secret, but not both, plus an org and a project.
# A value of only spaces counts as blank, as the SDK strips it
if [ "$check" = true ]; then
  have() { [ -f "$shared/$1" ] && grep -q '[^[:space:]]' "$shared/$1"; }
  problems=""
  if have DEEPLYNX_JWT_TOKEN && { have DEEPLYNX_KEY || have DEEPLYNX_SECRET; }; then
    problems="Set DEEPLYNX_JWT_TOKEN or DEEPLYNX_KEY and DEEPLYNX_SECRET, not both."
  elif ! have DEEPLYNX_JWT_TOKEN && ! { have DEEPLYNX_KEY && have DEEPLYNX_SECRET; }; then
    problems="Set DEEPLYNX_JWT_TOKEN, or both DEEPLYNX_KEY and DEEPLYNX_SECRET."
  fi
  for key in DEEPLYNX_ORG_ID DEEPLYNX_PROJECT_ID; do
    have "$key" || problems="$problems${problems:+$'\n'}Set $key."
  done
  if [ -n "$problems" ]; then
    {
      printf '[ERROR] %s has incomplete DeepLynx settings, and no agent starts without them:\n' "$env_file"
      printf '%s\n' "$problems" | sed 's/^/          /'
      printf "        The cluster doesn't run DeepLynx. Point DEEPLYNX_BASE_URL and these at a\n"
      printf '        DeepLynx its pods can reach; see "DeepLynx" in platform/README.md.\n'
    } >&2
    exit 1
  fi
  exit 0
fi

apply() {
  kubectl --context "$context" -n "$namespace" create secret generic "$1" \
    --from-file="$2" --dry-run=client -o yaml \
    | kubectl --context "$context" -n "$namespace" apply -f -
}
apply prometheus-env "$shared"
apply prometheus-env-private "$private"
