// This file is part of Prometheus
// https://inl.gov/super-intelligence/prometheus/
//
// Copyright 2026 Battelle Energy Alliance, LLC
// All rights reserved, see NOTICE.txt for full restrictions
// https://github.com/idaholab/prometheus_core/blob/main/NOTICE.txt
//
// Licensed under the MIT License, please see LICENSE for details
// https://github.com/idaholab/prometheus_core/blob/main/LICENSE
//
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Plus } from "lucide-react";
import type { SigningKey } from "@/lib/api/types";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { StatusPill, type StatusPillTone } from "@/components/ui/StatusPill";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  useActivateSigningKeyMutation,
  useGenerateSigningKeyMutation,
  useListSigningKeysQuery,
  useRetireSigningKeyMutation,
  LIST_MAX_AGE_SECONDS,
} from "./adminApi";

/** An inactive key is waiting to be activated, so it warns; a retired key is done. */
const KEY_STATUS_TONE: Record<"active" | "inactive" | "retired", StatusPillTone> = {
  active: "success",
  inactive: "warning",
  retired: "neutral",
};

function keyStatus(key: SigningKey): keyof typeof KEY_STATUS_TONE {
  return key.retired_at ? "retired" : key.is_active ? "active" : "inactive";
}

/**
 * Org settings > Signing keys. Generate/activate/retire RS256 keys for the identity
 * plane (app/identity.py::mint_for_user() -- see backend/app/routers/admin_keys.py).
 * No modal needed here (unlike AdminUsers) -- generate takes no input, and
 * activate/retire are one-click actions on an existing row.
 *
 * Server data comes from RTK Query (adminApi.ts); each action invalidates the
 * list, so it refetches.
 */
export function AdminSigningKeys() {
  const list = useListSigningKeysQuery(undefined, { refetchOnMountOrArgChange: LIST_MAX_AGE_SECONDS });
  // A failed load shows its error in place of the table, never rows from before
  // it. RTK keeps the error while the list refetches, so it stays up until a load succeeds
  const loadError = list.error ? apiErrorMessage(list.error, "Could not load signing keys") : "";
  const keys = list.error ? null : (list.data ?? null);
  const [generateKey] = useGenerateSigningKeyMutation();
  const [activateKey] = useActivateSigningKeyMutation();
  const [retireKey] = useRetireSigningKeyMutation();
  const [actionError, setActionError] = useState("");
  const [generating, setGenerating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const handleGenerate = async () => {
    setGenerating(true);
    setActionError("");
    try {
      await generateKey().unwrap();
    } catch (err) {
      setActionError(apiErrorMessage(err, "Could not generate key"));
    } finally {
      setGenerating(false);
    }
  };

  const handleActivate = async (key: SigningKey) => {
    setBusyId(key.id);
    setActionError("");
    try {
      await activateKey(key.id).unwrap();
    } catch (err) {
      setActionError(apiErrorMessage(err, "Could not activate key"));
    } finally {
      setBusyId(null);
    }
  };

  const handleRetire = async (key: SigningKey) => {
    setBusyId(key.id);
    setActionError("");
    try {
      await retireKey(key.id).unwrap();
    } catch (err) {
      setActionError(apiErrorMessage(err, "Could not retire key"));
    } finally {
      setBusyId(null);
    }
  };

  const handleCopy = async (key: SigningKey) => {
    try {
      await navigator.clipboard.writeText(key.public_key_pem);
      setCopiedId(key.id);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopiedId(null), 1500);
    } catch {
      /* clipboard access denied -- not worth surfacing as an error banner */
    }
  };

  const columns: DataTableColumn<SigningKey>[] = [
    { id: "kid", header: "Key ID", value: (key) => key.kid, className: "font-mono text-xs" },
    {
      id: "status",
      header: "Status",
      cell: (key) => <StatusPill label={keyStatus(key)} tone={KEY_STATUS_TONE[keyStatus(key)]} />,
    },
    {
      id: "created",
      header: "Created",
      value: (key) => new Date(key.created_at).toLocaleString(),
      className: "text-content-subtle",
    },
    {
      id: "retired",
      header: "Retired",
      value: (key) => (key.retired_at ? new Date(key.retired_at).toLocaleString() : "—"),
      className: "text-content-subtle",
    },
    {
      id: "actions",
      header: "Actions",
      cell: (key) => (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="xs"
            icon={copiedId === key.id ? <Check /> : <Copy />}
            ariaLabel={copiedId === key.id ? "Copied key" : "Copy key"}
            srLabel={key.kid}
            onClick={() => handleCopy(key)}
          />
          {!key.is_active && !key.retired_at && (
            <Button
              size="xs"
              outline
              label="Activate"
              srLabel={key.kid}
              disabled={busyId === key.id}
              onClick={() => handleActivate(key)}
            />
          )}
          {!key.retired_at && (
            <Button
              size="xs"
              variant="error"
              outline
              label="Retire"
              srLabel={key.kid}
              disabled={busyId === key.id}
              onClick={() => handleRetire(key)}
            />
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4 p-4 flex-1 overflow-y-auto">
      <div className="flex items-center justify-between">
        <div>
          <h3>Signing keys</h3>
          <p className="text-xs text-content-subtle">
            Point every agent's <code>JWKS_URL</code> at this backend's <code>/.well-known/jwks.json</code>{" "}
            instead of distributing a public key by hand.
          </p>
        </div>
        <Button
          variant="primary"
          size="sm"
          icon={<Plus />}
          label={generating ? "Generating..." : "Generate key"}
          loading={generating}
          onClick={handleGenerate}
        />
      </div>

      {actionError && <Alert tone="error">{actionError}</Alert>}

      {loadError ? (
        <Alert tone="error">{loadError}</Alert>
      ) : keys === null ? (
        <div className="text-sm text-content-subtle">Loading...</div>
      ) : (
        <DataTable
          data={keys}
          columns={columns}
          rowId={(key) => key.id}
          label="Signing keys"
          empty="No signing keys yet -- generate one, then activate it."
        />
      )}
    </div>
  );
}
