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
import { useBranding } from "@/features/shell";
import { useLeaveGuard } from "@/lib/useLeaveGuard";
import type { OrgThemePreset } from "./orgBrandingPlaceholders";
import { type OrgBrandingValues, saveOrgBranding, savedOrgBranding } from "./orgBrandingSession";

/** Each field's label as the save bar names it, in the order the cards show. */
const FIELDS: [keyof OrgBrandingValues, string][] = [
  ["name", "Org name"],
  ["logoUrl", "Org logo"],
  ["preset", "Default theme"],
];

export const EMPTY_NAME_ERROR = "Enter the org's name.";

/** A preview made from a chosen file, which this hook made and has to free. */
const isObjectUrl = (url: string | undefined): url is string => !!url?.startsWith("blob:");

/** Frees a preview unless it's `keep`, the one still shown. */
function release(url: string | undefined, keep: string | undefined) {
  if (isObjectUrl(url) && url !== keep) URL.revokeObjectURL(url);
}

/**
 * The edit state of Org settings › Branding & customization: the saved values,
 * the draft being edited, the fields that differ between them, and the name
 * error. The changed fields come from comparing the draft with the saved
 * values, so undoing an edit by hand drops it from the list. While anything
 * is unsaved, leaving the page asks first.
 *
 * A chosen logo previews through an object URL. It's freed once it's
 * replaced, discarded or the tab unmounts, unless it was saved: then the
 * sidebar shows it for the rest of the session.
 */
export function useOrgBrandingDraft() {
  const branding = useBranding();
  const [saved, setSaved] = useState(() => savedOrgBranding(branding));
  const [draft, setDraft] = useState(saved);
  const [nameError, setNameError] = useState<string>();

  const changedFields = FIELDS.filter(([key]) => draft[key] !== saved[key]).map(([, label]) => label);
  useLeaveGuard(changedFields.length > 0);

  // The latest values, so unmounting frees an unsaved preview
  const latest = useRef({ draft, saved });
  useEffect(() => {
    latest.current = { draft, saved };
  });
  useEffect(
    () => () => {
      const { draft, saved } = latest.current;
      release(draft.logoUrl, saved.logoUrl);
    },
    [],
  );

  const setLogo = (logoUrl: string | undefined) => {
    release(draft.logoUrl, saved.logoUrl);
    setDraft({ ...draft, logoUrl });
  };

  return {
    values: draft,
    changedFields,
    nameError,
    onNameChange: (name: string) => {
      setDraft({ ...draft, name });
      if (name.trim()) setNameError(undefined);
    },
    onLogoFile: (file: File) => setLogo(URL.createObjectURL(file)),
    onUseDefaultLogo: () => setLogo(undefined),
    onPresetChange: (preset: OrgThemePreset) => setDraft({ ...draft, preset }),
    onDiscard: () => {
      release(draft.logoUrl, saved.logoUrl);
      setDraft(saved);
      setNameError(undefined);
    },
    onSave: () => {
      const name = draft.name.trim();
      if (!name) {
        setNameError(EMPTY_NAME_ERROR);
        return;
      }
      // The saved logo this replaces isn't shown anywhere anymore
      release(saved.logoUrl, draft.logoUrl);
      const next = { ...draft, name };
      saveOrgBranding(next);
      setSaved(next);
      setDraft(next);
    },
  };
}
