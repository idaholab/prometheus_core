{{/*
Chart name and chart label value.
*/}}
{{- define "prometheus.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Selector labels. Never change these on a live workload: a Deployment's selector
is immutable.
Usage: {{ include "prometheus.selectorLabels" (dict "ctx" . "component" "backend") }}
*/}}
{{- define "prometheus.selectorLabels" -}}
app.kubernetes.io/name: {{ .component }}
app.kubernetes.io/instance: {{ .ctx.Release.Name }}
{{- end -}}

{{/*
Labels for every object.
Usage: {{ include "prometheus.labels" (dict "ctx" . "component" "backend") }}
*/}}
{{- define "prometheus.labels" -}}
{{ include "prometheus.selectorLabels" . }}
app.kubernetes.io/part-of: prometheus
app.kubernetes.io/managed-by: {{ .ctx.Release.Service }}
app.kubernetes.io/version: {{ .ctx.Chart.AppVersion | quote }}
helm.sh/chart: {{ include "prometheus.chart" .ctx }}
{{- end -}}

{{/*
Image reference: [registry/]repository:tag[@digest].
The registry is the image's own `registry` when that key is present (an empty
string means Docker Hub, which the datastores use), otherwise global.image.registry.
The tag is the image's own, then global.image.tag, then the chart's appVersion.
Usage: {{ include "prometheus.image" (dict "ctx" . "image" .Values.backend.image) }}
*/}}
{{- define "prometheus.image" -}}
{{- $global := .ctx.Values.global.image -}}
{{- $registry := $global.registry -}}
{{- if hasKey .image "registry" -}}
{{- $registry = .image.registry -}}
{{- end -}}
{{- $tag := .image.tag | default $global.tag | default .ctx.Chart.AppVersion -}}
{{- $ref := printf "%s:%s" .image.repository $tag -}}
{{- if $registry -}}
{{- $ref = printf "%s/%s" $registry $ref -}}
{{- end -}}
{{- if .image.digest -}}
{{- $ref = printf "%s@%s" $ref .image.digest -}}
{{- end -}}
{{- $ref -}}
{{- end -}}

{{/*
Names of the Secret and ConfigMap every platform workload reads (created by
secret.yaml and configmap-common.yaml). secrets.existingSecret replaces the
Secret's name.
*/}}
{{- define "prometheus.secretName" -}}
{{- if and (not .Values.secrets.create) (not .Values.secrets.existingSecret) -}}
{{- fail "secrets.create is false, so set secrets.existingSecret to the name of your Secret" -}}
{{- end -}}
{{- .Values.secrets.existingSecret | default "prometheus" -}}
{{- end -}}

{{- define "prometheus.configMapName" -}}
prometheus-common
{{- end -}}

{{/*
One env entry read from the shared Secret.
Usage: {{ include "prometheus.secretEnv" (dict "ctx" . "name" "AGENT_SECRET") }}
Optional keys (optional: true) may be absent from the Secret.
*/}}
{{- define "prometheus.secretEnv" -}}
- name: {{ .envName | default .name }}
  valueFrom:
    secretKeyRef:
      name: {{ include "prometheus.secretName" .ctx }}
      key: {{ .name }}
      {{- if .optional }}
      optional: true
      {{- end }}
{{- end -}}

{{/*
The x-common-env block of docker-compose.yml, for every platform workload.
Non-secret settings come from the shared ConfigMap; secrets are read key by key,
so a workload only receives the secrets listed here, not backend-only ones such
as BACKEND_JWT_SECRET or ADMIN_DB_PASSWORD.

Secret keys expected in the shared Secret: AGENT_SECRET, REDIS_PASSWORD, and the
optional DEEPLYNX_KEY, DEEPLYNX_SECRET, DEEPLYNX_JWT_TOKEN, USER_IDENTITY_PUBLIC_KEY.

Usage: {{ include "prometheus.commonEnv" . | nindent 12 }}
*/}}
{{- define "prometheus.commonEnv" -}}
{{ include "prometheus.secretEnv" (dict "ctx" . "name" "AGENT_SECRET") }}
{{- /* The SDK sends LITELLM_MASTER_KEY as its registry token; the registry checks AGENT_SECRET. */}}
{{ include "prometheus.secretEnv" (dict "ctx" . "name" "AGENT_SECRET" "envName" "LITELLM_MASTER_KEY") }}
{{ include "prometheus.secretEnv" (dict "ctx" . "name" "REDIS_PASSWORD") }}
{{ include "prometheus.secretEnv" (dict "ctx" . "name" "DEEPLYNX_KEY" "optional" true) }}
{{ include "prometheus.secretEnv" (dict "ctx" . "name" "DEEPLYNX_SECRET" "optional" true) }}
{{ include "prometheus.secretEnv" (dict "ctx" . "name" "DEEPLYNX_JWT_TOKEN" "optional" true) }}
{{ include "prometheus.secretEnv" (dict "ctx" . "name" "USER_IDENTITY_PUBLIC_KEY" "optional" true) }}
- name: REGISTRY_URL
  value: http://backend:8000
- name: JWKS_URL
  value: http://backend:8000/.well-known/jwks.json
- name: REDIS_URL
  {{- if .Values.valkey.enabled }}
  value: redis://redis:6379
  {{- else }}
  value: {{ required "externalRedis.url is required when valkey.enabled is false" .Values.externalRedis.url | quote }}
  {{- end }}
{{- end -}}

{{/*
ConfigMap source for the same block (see prometheus.commonEnv).
Usage: {{ include "prometheus.commonEnvFrom" . | nindent 12 }}
*/}}
{{- define "prometheus.commonEnvFrom" -}}
- configMapRef:
    name: {{ include "prometheus.configMapName" . }}
{{- end -}}

{{/*
Effective security settings for a component: the defaults
from global.security with the component's own `security` keys on top. Set per
key, because `merge` would let a component's `false` lose to the default `true`.
Usage: {{ include "prometheus.security" (dict "ctx" . "component" .Values.backend) }}
Returns YAML.
*/}}
{{- define "prometheus.security" -}}
{{- $out := deepCopy .ctx.Values.global.security -}}
{{- range $k, $v := (.component.security | default dict) -}}
{{- $_ := set $out $k $v -}}
{{- end -}}
{{- toYaml $out -}}
{{- end -}}

{{/*
Pod-level securityContext (non-root, restricted Pod Security).
A component that must run as root sets security.runAsNonRoot: false; the user
and group IDs are then left to the image.
Usage: securityContext:
         {{- include "prometheus.podSecurity" (dict "ctx" . "component" .Values.backend) | nindent 8 }}
*/}}
{{- define "prometheus.podSecurity" -}}
{{- $s := include "prometheus.security" . | fromYaml -}}
runAsNonRoot: {{ $s.runAsNonRoot }}
{{- if $s.runAsNonRoot }}
runAsUser: {{ $s.runAsUser }}
runAsGroup: {{ $s.runAsGroup }}
fsGroup: {{ $s.fsGroup }}
{{- end }}
seccompProfile:
  type: RuntimeDefault
{{- end -}}

{{/*
Container-level securityContext. Same usage and arguments as prometheus.podSecurity.
A read-only root filesystem needs an emptyDir wherever the container writes
(for example /tmp); the workload template adds those.
*/}}
{{- define "prometheus.containerSecurity" -}}
{{- $s := include "prometheus.security" . | fromYaml -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: {{ $s.readOnlyRootFilesystem }}
capabilities:
  drop:
    - ALL
{{- end -}}

{{/*
startupProbe, livenessProbe and readinessProbe for an HTTP service.
`path` serves liveness and startup; `readyPath` (default: path) serves readiness.
`overrides` holds optional startup/liveness/readiness maps (component .probes)
that replace single fields of the defaults.
Usage: {{- include "prometheus.probes" (dict "port" 8000 "path" "/healthz" "readyPath" "/readyz" "overrides" .Values.backend.probes) | nindent 10 }}
*/}}
{{- define "prometheus.probes" -}}
{{- $o := .overrides | default dict -}}
{{- $startup := merge (deepCopy ($o.startup | default dict)) (dict "periodSeconds" 5 "failureThreshold" 36) -}}
{{- $liveness := merge (deepCopy ($o.liveness | default dict)) (dict "periodSeconds" 20 "timeoutSeconds" 5) -}}
{{- $readiness := merge (deepCopy ($o.readiness | default dict)) (dict "periodSeconds" 10 "timeoutSeconds" 5) -}}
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
    path: {{ .readyPath | default .path }}
    port: {{ .port }}
  {{- toYaml $readiness | nindent 2 }}
{{- end -}}

{{/*
Pod annotation that restarts a workload when the common ConfigMap changes.
Secrets are not part of it: generated values never change after the first
install, and a Secret you manage yourself is rolled by whatever manages it.
Usage: checksum/config: {{ include "prometheus.configChecksum" . }}
*/}}
{{- define "prometheus.configChecksum" -}}
{{- include (print $.Template.BasePath "/configmap-common.yaml") . | sha256sum -}}
{{- end -}}
