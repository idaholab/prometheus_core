{{/*
Shared helpers. Most take a dict with "root" (the chart's top-level context)
and "name" (the component, which is also its Deployment and Service name).
*/}}

{{/*
Labels for every object of a component. "component", when given, groups
components: the client-agent and every agent are "agent", so a NetworkPolicy
can select them all without naming each one.
*/}}
{{- define "prometheus.labels" -}}
{{ include "prometheus.selectorLabels" . }}
{{- with .component }}
app.kubernetes.io/component: {{ . }}
{{- end }}
app.kubernetes.io/part-of: prometheus
app.kubernetes.io/version: {{ .root.Values.global.image.tag | quote }}
app.kubernetes.io/managed-by: {{ .root.Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .root.Chart.Name .root.Chart.Version }}
{{- end }}

{{/* Selector labels; they never change between upgrades */}}
{{- define "prometheus.selectorLabels" -}}
app.kubernetes.io/name: {{ .name }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
{{- end }}

{{/*
Image reference {registry}/{repository}:{tag}[@digest]. Takes a dict with root
and image ({registry, repository, tag, digest}). A digest pins the image the way
Compose does; the tag stays for humans. registry and tag fall back to
global.image. There is no default tag: the chart can't know which published
images exist, so a first-party image with no tag fails the render rather than
deploying one nobody can pull.
*/}}
{{- define "prometheus.image" -}}
{{- $global := .root.Values.global.image -}}
{{- $registry := .image.registry | default $global.registry -}}
{{- $tag := .image.tag | default $global.tag -}}
{{- if not $tag -}}
{{- fail (printf "No tag for image %s: set global.image.tag, to a <date>-<sha> tag that publish-images pushed (or latest), or to the tag you pushed the images under" .image.repository) -}}
{{- end -}}
{{- $ref := ternary (printf "%s/%s:%s" $registry .image.repository $tag) (printf "%s:%s" .image.repository $tag) (ne $registry "") -}}
{{- if .image.digest -}}
{{ printf "%s@%s" $ref .image.digest }}
{{- else -}}
{{ $ref }}
{{- end -}}
{{- end }}

{{/* imagePullSecrets for a pod spec, from global.image.pullSecrets */}}
{{- define "prometheus.pullSecrets" -}}
{{- with .Values.global.image.pullSecrets }}
imagePullSecrets:
  {{- range . }}
  - name: {{ . }}
  {{- end }}
{{- end }}
{{- end }}

{{/*
The x-common-env block of docker-compose.yml, for a container. Emits envFrom
(the common ConfigMap, then the shared Secret, so .env wins over chart
defaults) and env with the URLs of the fixed services. Use as:

  envFrom:
    {{- include "prometheus.commonEnvFrom" . | nindent 4 }}
  env:
    {{- include "prometheus.commonEnv" . | nindent 4 }}
*/}}
{{- define "prometheus.commonEnvFrom" -}}
- configMapRef:
    name: prometheus-common
- secretRef:
    name: {{ include "prometheus.sharedSecret" . }}
{{- end }}

{{/*
The two Secrets pods read. Where they come from depends on secrets.mode:
  env        platform/.env, copied by sync-env-secrets.sh (make cluster-deploy,
             Tilt). The chart creates nothing.
  generated  the chart creates and keeps them (templates/secret.yaml).
  existing   you manage them (External Secrets, sealed-secrets, ...).
`shared` holds what every agent and the backend read; `private` holds the keys
only the backend may see. The names are the same in every mode.
*/}}
{{- define "prometheus.sharedSecret" -}}
{{- $s := .Values.secrets -}}
{{- if and (eq $s.mode "existing") (not $s.existing.shared) -}}
{{- fail "secrets.existing.shared must name a Secret when secrets.mode is existing" -}}
{{- end -}}
{{- ternary $s.existing.shared $s.shared (eq $s.mode "existing") -}}
{{- end }}

{{- define "prometheus.privateSecret" -}}
{{- $s := .Values.secrets -}}
{{- if and (eq $s.mode "existing") (not $s.existing.private) -}}
{{- fail "secrets.existing.private must name a Secret when secrets.mode is existing" -}}
{{- end -}}
{{- $name := ternary $s.existing.private $s.private (eq $s.mode "existing") -}}
{{- /* Every agent loads the shared Secret whole, so one Secret for both would hand them the private keys */ -}}
{{- if eq $name (include "prometheus.sharedSecret" .) -}}
{{- fail (printf "the shared and private Secrets are both %q: every agent loads the shared one whole, so the backend-only keys would reach them. Name two different Secrets." $name) -}}
{{- end -}}
{{- $name -}}
{{- end }}

{{- define "prometheus.commonEnv" -}}
- name: REGISTRY_URL
  value: http://backend:8000
# The SDK sends this as its registry token; the backend registry checks AGENT_SECRET
- name: LITELLM_MASTER_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "prometheus.sharedSecret" . }}
      key: AGENT_SECRET
- name: REDIS_URL
  value: {{ include "prometheus.redisUrl" . | quote }}
- name: JWKS_URL
  value: http://backend:8000/.well-known/jwks.json
{{- end }}

{{/* env entry reading one key from the private Secret. Takes root and key. */}}
{{- define "prometheus.privateEnv" -}}
- name: {{ .key }}
  valueFrom:
    secretKeyRef:
      name: {{ include "prometheus.privateSecret" .root }}
      key: {{ .key }}
      optional: {{ .optional | default false }}
{{- end }}

{{/* env entries from a map of plain values, sorted by name */}}
{{- define "prometheus.plainEnv" -}}
{{- range $name, $value := . }}
- name: {{ $name }}
  value: {{ $value | toString | quote }}
{{- end }}
{{- end }}

{{/*
Effective security settings for one component, as YAML. Layers, last wins, set
per key because `merge` would let a later `false` lose to an earlier `true`:
podSecurity's own defaults (non-root, read-only root filesystem), then "base"
(a built-in default of the template, optional), then the component's own
`security` map. Keys: runAsNonRoot, runAsUser, runAsGroup, fsGroup,
readOnlyRootFilesystem. runAsGroup and fsGroup follow runAsUser unless set.

Takes the root context, or a dict with root, component (the component's values)
and optionally base.
*/}}
{{- define "prometheus.security" -}}
{{- $root := . -}}
{{- $comp := dict -}}
{{- $base := dict -}}
{{- if hasKey . "root" -}}
{{- $root = .root -}}
{{- $comp = .component | default dict -}}
{{- $base = .base | default dict -}}
{{- end -}}
{{- $s := dict "runAsNonRoot" true "runAsUser" $root.Values.podSecurity.runAsUser "readOnlyRootFilesystem" $root.Values.podSecurity.readOnlyRootFilesystem -}}
{{- range $k, $v := $base }}{{ $_ := set $s $k $v }}{{ end -}}
{{- range $k, $v := ($comp.security | default dict) }}{{ $_ := set $s $k $v }}{{ end -}}
{{- if not (hasKey $s "runAsGroup") }}{{ $_ := set $s "runAsGroup" $s.runAsUser }}{{ end -}}
{{- if not (hasKey $s "fsGroup") }}{{ $_ := set $s "fsGroup" $s.runAsUser }}{{ end -}}
{{- toYaml $s -}}
{{- end }}

{{/*
Pod and container security contexts. Empty while podSecurity.enabled is false.
"prometheus.podSecurity" goes in the pod spec and "prometheus.containerSecurity"
in each container; both take what "prometheus.security" takes. A component whose
image still runs as root sets security.runAsNonRoot: false, and the user and
group are then left to the image.
*/}}
{{- define "prometheus.podSecurity" -}}
{{- $root := ternary .root . (hasKey . "root") -}}
{{- if $root.Values.podSecurity.enabled }}
{{- $s := include "prometheus.security" . | fromYaml }}
securityContext:
  {{- if $s.runAsNonRoot }}
  runAsNonRoot: true
  runAsUser: {{ $s.runAsUser }}
  runAsGroup: {{ $s.runAsGroup }}
  fsGroup: {{ $s.fsGroup }}
  {{- end }}
  seccompProfile:
    type: RuntimeDefault
{{- end }}
{{- end }}

{{- define "prometheus.containerSecurity" -}}
{{- $root := ternary .root . (hasKey . "root") -}}
{{- if $root.Values.podSecurity.enabled }}
{{- $s := include "prometheus.security" . | fromYaml }}
securityContext:
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: {{ $s.readOnlyRootFilesystem }}
  capabilities:
    drop: ["ALL"]
{{- end }}
{{- end }}

{{/*
HOME for an image with no USER of its own (the SDK base image), when
podSecurity runs it as a UID with no home directory. HOME would be /, which is
read-only, and anything writing under ~ (caches) would fail. /tmp is an
emptyDir in every such pod. Takes what "prometheus.security" takes.
*/}}
{{- define "prometheus.homeEnv" -}}
{{- $root := ternary .root . (hasKey . "root") -}}
{{- if $root.Values.podSecurity.enabled }}
{{- $s := include "prometheus.security" . | fromYaml }}
{{- if $s.runAsNonRoot }}
- name: HOME
  value: /tmp
{{- end }}
{{- end }}
{{- end }}

{{/*
config.llm.configFile, mounted into the client-agent and the agents (the
backend makes no model calls). LLM_CONFIG_FILE points at it, through the common
ConfigMap. Each helper renders nothing while config.llm.configFile is empty.
*/}}
{{- define "prometheus.llmConfigPath" -}}
/etc/prometheus/llm/llm-config.yaml
{{- end }}

{{- define "prometheus.llmVolumeMounts" -}}
{{- if .Values.config.llm.configFile }}
- name: llm-config
  mountPath: /etc/prometheus/llm
  readOnly: true
{{- end }}
{{- end }}

{{- define "prometheus.llmVolumes" -}}
{{- if .Values.config.llm.configFile }}
- name: llm-config
  configMap:
    name: prometheus-llm-config
{{- end }}
{{- end }}

{{/* nodeSelector, tolerations and affinity of a component's values */}}
{{- define "prometheus.scheduling" -}}
{{- with .nodeSelector }}
nodeSelector:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .tolerations }}
tolerations:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .affinity }}
affinity:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- end }}

{{/*
startup, liveness and readiness probes. Takes a dict with path, port and
optionally readinessPath (default: path), startupSeconds (how long startup may
take, default 120) and overrides (a component's `probes`: startup, liveness and
readiness maps whose fields replace single fields of the defaults).
*/}}
{{- define "prometheus.probes" -}}
{{- $o := .overrides | default dict -}}
{{- $startup := merge (deepCopy ($o.startup | default dict)) (dict "periodSeconds" 5 "failureThreshold" (div (.startupSeconds | default 120) 5)) -}}
{{- $liveness := merge (deepCopy ($o.liveness | default dict)) (dict "periodSeconds" 15 "timeoutSeconds" 10 "failureThreshold" 5) -}}
{{- $readiness := merge (deepCopy ($o.readiness | default dict)) (dict "periodSeconds" 10 "timeoutSeconds" 5 "failureThreshold" 3) -}}
startupProbe:
  httpGet:
    path: {{ .path }}
    port: {{ .port }}
  {{- toYaml $startup | nindent 2 }}
livenessProbe:
  httpGet:
    path: {{ .path }}
    port: {{ .port }}
  {{- toYaml $liveness | nindent 2 }}
readinessProbe:
  httpGet:
    path: {{ .readinessPath | default .path }}
    port: {{ .port }}
  {{- toYaml $readiness | nindent 2 }}
{{- end }}

{{/*
Init container that waits until host:port accepts TCP connections. Takes a
dict with root, name, host and port.
*/}}
{{- define "prometheus.waitFor" -}}
{{- if not .skip }}
- name: wait-for-{{ .name }}
  image: {{ .root.Values.waitImage }}
  command:
    - sh
    - -c
    - until nc -z {{ .host }} {{ .port }}; do echo "waiting for {{ .name }}"; sleep 2; done
  {{- include "prometheus.containerSecurity" .root | nindent 2 }}
{{- end }}
{{- end }}

{{/*
Init container that waits until the backend is live. Agents register with its
agent registry at startup, and a failed first attempt only retries in the
background.
*/}}
{{- define "prometheus.waitForBackend" -}}
- name: wait-for-backend
  image: {{ .Values.waitImage }}
  command:
    - sh
    - -c
    - until wget -q -O /dev/null http://backend:8000/healthz; do echo "waiting for backend"; sleep 2; done
  {{- include "prometheus.containerSecurity" . | nindent 2 }}
{{- end }}

{{/*
BACKEND_PUBLIC_URL: backend.publicUrl, else https://<ingress.host> when
ingress.tls is set, else http://localhost:8080 (k3d). The backend takes the
session cookie's Secure flag and the OIDC redirect_uri from its scheme.

A host with no tls and no publicUrl fails the render rather than guessing
http://: TLS that ends in front of the ingress (an ALB, say) leaves tls empty,
and http:// there would drop Secure from the cookie and send OIDC providers an
http redirect_uri.
*/}}
{{- define "prometheus.backendPublicUrl" -}}
{{- if .Values.backend.publicUrl -}}
{{ .Values.backend.publicUrl }}
{{- else if .Values.ingress.host -}}
{{- if not .Values.ingress.tls -}}
{{- fail (printf "ingress.host is set with no ingress.tls, so the chart can't tell which scheme browsers use. Set backend.publicUrl: https://%s when TLS ends in front of the ingress (a load balancer such as an ALB), which keeps the session cookie Secure and OIDC redirects on https; http://%s only for an install with no TLS anywhere." .Values.ingress.host .Values.ingress.host) -}}
{{- end -}}
https://{{ .Values.ingress.host }}
{{- else -}}
http://localhost:8080
{{- end -}}
{{- end }}

{{/*
Pod annotation that rolls a pod when platform/.env changes. Pods read the
Secrets at start, so updating them alone leaves the old values running.
make cluster-deploy passes a hash of .env as envChecksum.
*/}}
{{/*
Pod annotations that roll a pod when the Secrets it reads change. env mode:
envChecksum, the .env hash make cluster-deploy and Tilt pass. generated mode: a
hash of secrets.values, the values you supply. The values the chart generates
are left out: `lookup` returns nothing under `helm template`, so their hash
would differ on every render, and once made they don't change. existing mode:
nothing, as the chart can't see your Secrets; restart the pods yourself.
*/}}
{{- define "prometheus.secretAnnotations" -}}
{{- with .Values.envChecksum }}
checksum/env: {{ . | quote }}
{{- end }}
{{- if eq .Values.secrets.mode "generated" }}
checksum/secrets: {{ .Values.secrets.values | toJson | sha256sum | quote }}
{{- end }}
{{- end }}

{{/*
Pod annotations that roll an app pod when its settings change: the Secrets
above and a hash of the common ConfigMap
*/}}
{{- define "prometheus.rollAnnotations" -}}
{{ include "prometheus.secretAnnotations" . }}
checksum/config: {{ include (print $.Template.BasePath "/configmap-common.yaml") . | sha256sum | quote }}
{{- end }}

{{/*
A pod template's annotations: podAnnotations, then the component's own
podAnnotations, then "own", the chart's annotations as YAML (the checksums),
which always win so a value can't stop pods rolling on a config change. Renders
nothing when all three are empty. Takes root, component (the component's
values) and optionally own.
*/}}
{{- define "prometheus.podAnnotations" -}}
{{- $a := dict -}}
{{- range $k, $v := (.root.Values.podAnnotations | default dict) }}{{ $_ := set $a $k $v }}{{ end -}}
{{- range $k, $v := (.component.podAnnotations | default dict) }}{{ $_ := set $a $k $v }}{{ end -}}
{{- range $k, $v := (.own | default "" | fromYaml) }}{{ $_ := set $a $k $v }}{{ end -}}
{{- with $a }}
annotations:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- end }}

{{/* The admin-db host and port a pod connects to: in-chart, or externalDatabase */}}
{{- define "prometheus.dbHost" -}}
{{- if .Values.adminDb.enabled -}}admin-db{{- else -}}{{ required "externalDatabase.host is required when adminDb.enabled is false" .Values.externalDatabase.host }}{{- end -}}
{{- end }}
{{- define "prometheus.dbPort" -}}
{{- if .Values.adminDb.enabled -}}5432{{- else -}}{{ .Values.externalDatabase.port }}{{- end -}}
{{- end }}

{{/* The backend's ADMIN_DATABASE_URL; the password comes from the private Secret */}}
{{- define "prometheus.adminDatabaseUrl" -}}
{{- if .Values.adminDb.enabled -}}
postgresql+asyncpg://admin:$(ADMIN_DB_PASSWORD)@admin-db:5432/prometheus
{{- else -}}
postgresql+asyncpg://{{ .Values.externalDatabase.user }}:$(ADMIN_DB_PASSWORD)@{{ include "prometheus.dbHost" . }}:{{ include "prometheus.dbPort" . }}/{{ .Values.externalDatabase.database }}
{{- end -}}
{{- end }}

{{/* REDIS_URL: the in-chart Valkey, or externalRedis.url. The password is REDIS_PASSWORD, not part of the URL */}}
{{- define "prometheus.redisUrl" -}}
{{- if .Values.redis.enabled -}}redis://redis:6379{{- else -}}{{ required "externalRedis.url is required when redis.enabled is false" .Values.externalRedis.url }}{{- end -}}
{{- end }}

{{/* Fail early when a component another one needs is disabled */}}
{{- define "prometheus.requires" -}}
{{- range .needs }}
{{- $external := dict "adminDb" "externalDatabase.host" "redis" "externalRedis.url" }}
{{- $have := index $.root.Values . "enabled" }}
{{- if and (not $have) (not (hasKey $external .)) }}
{{- fail (printf "%s needs %s.enabled=true" $.name .) }}
{{- end }}
{{- /* Disabled in-chart datastores need their connection details; the URL helpers fail when missing */}}
{{- if and (not $have) (eq . "adminDb") }}{{ $_ := include "prometheus.dbHost" $.root }}{{ end }}
{{- if and (not $have) (eq . "redis") }}{{ $_ := include "prometheus.redisUrl" $.root }}{{ end }}
{{- end }}
{{- end }}

{{/*
Extra CA certificate, opt in, for networks behind a TLS-inspecting proxy.
When extraCaCert.configMap names a ConfigMap with a ca.crt key, an init
container running the component's own image appends it to that image's CA
bundle in an emptyDir, and SSL_CERT_FILE and REQUESTS_CA_BUNDLE point there.
Every helper renders nothing while extraCaCert.configMap is empty.

"prometheus.caInit" takes a dict with root and image; the others take root.
*/}}
{{- define "prometheus.caInit" -}}
{{- if .root.Values.extraCaCert.configMap }}
- name: ca-bundle
  image: {{ .image }}
  command:
    - sh
    - -c
    - |
      set -e
      base=""
      for f in "$SSL_CERT_FILE" /etc/ssl/certs/ca-certificates.crt /etc/ssl/cert.pem; do
        if [ -n "$f" ] && [ -s "$f" ]; then base="$f"; break; fi
      done
      cat $base /extra-ca/ca.crt > /ca-bundle/ca-bundle.pem
  volumeMounts:
    - name: extra-ca
      mountPath: /extra-ca
      readOnly: true
    - name: ca-bundle
      mountPath: /ca-bundle
  {{- include "prometheus.containerSecurity" .root | nindent 2 }}
{{- end }}
{{- end }}

{{- define "prometheus.caEnv" -}}
{{- if .Values.extraCaCert.configMap }}
- name: SSL_CERT_FILE
  value: /ca-bundle/ca-bundle.pem
- name: REQUESTS_CA_BUNDLE
  value: /ca-bundle/ca-bundle.pem
{{- end }}
{{- end }}

{{- define "prometheus.caVolumeMounts" -}}
{{- if .Values.extraCaCert.configMap }}
- name: ca-bundle
  mountPath: /ca-bundle
  readOnly: true
{{- end }}
{{- end }}

{{- define "prometheus.caVolumes" -}}
{{- if .Values.extraCaCert.configMap }}
- name: extra-ca
  configMap:
    name: {{ .Values.extraCaCert.configMap }}
- name: ca-bundle
  emptyDir: {}
{{- end }}
{{- end }}
