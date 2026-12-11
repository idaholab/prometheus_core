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

/** A preview made from a chosen file, which has to be freed once nothing shows it. */
const isObjectUrl = (url: string | undefined): url is string => !!url?.startsWith("blob:");

/**
 * The edit state of Org settings › Branding & customization: the saved values,
 * the draft being edited, the fields that differ between them, and the name
 * error. The changed fields come from comparing the draft with the saved
 * values, so undoing an edit by hand drops it from the list. While anything
 * is unsaved, leaving the page asks first.
 *
 * A chosen logo previews through an object URL. The hook keeps the ones it
 * knows (the saved logo, if it's one, and every file chosen here), and after
 * each render frees any that neither the draft nor the saved values show.
 * Closing the tab frees all but the saved one, which the sidebar keeps
 * showing. Working from what was rendered, and updating the draft
 * functionally, means two changes in one batch can't leave one unfreed.
 */
export function useOrgBrandingDraft() {
  const branding = useBranding();
  const [saved, setSaved] = useState(() => savedOrgBranding(branding));
  const [draft, setDraft] = useState(saved);
  const [nameError, setNameError] = useState<string>();

  const changedFields = FIELDS.filter(([key]) => draft[key] !== saved[key]).map(([, label]) => label);
  useLeaveGuard(changedFields.length > 0);

  // The object URLs this hook may free: the saved logo it started with, and every file chosen here
  const owned = useRef<Set<string> | null>(null);
  owned.current ??= new Set(isObjectUrl(saved.logoUrl) ? [saved.logoUrl] : []);

  // After each change, free the previews nothing shows anymore
  const shown = [draft.logoUrl, saved.logoUrl];
  useEffect(() => {
    const urls = owned.current!;
    for (const url of urls) {
      if (url !== shown[0] && url !== shown[1]) {
        URL.revokeObjectURL(url);
        urls.delete(url);
      }
    }
  });

  // The saved logo when the tab closes, which stays shown in the sidebar
  const savedLogo = useRef(saved.logoUrl);
  useEffect(() => {
    savedLogo.current = saved.logoUrl;
  });
  useEffect(() => {
    const urls = owned.current!;
    return () => {
      for (const url of urls) {
        if (url !== savedLogo.current) {
          URL.revokeObjectURL(url);
          urls.delete(url);
        }
      }
    };
  }, []);

  const setLogo = (logoUrl: string | undefined) => setDraft((current) => ({ ...current, logoUrl }));

  return {
    values: draft,
    changedFields,
    nameError,
    onNameChange: (name: string) => {
      setDraft((current) => ({ ...current, name }));
      if (name.trim()) setNameError(undefined);
    },
    onLogoFile: (file: File) => {
      const url = URL.createObjectURL(file);
      owned.current!.add(url);
      setLogo(url);
    },
    onUseDefaultLogo: () => setLogo(undefined),
    onPresetChange: (preset: OrgThemePreset) => setDraft((current) => ({ ...current, preset })),
    onDiscard: () => {
      setDraft(saved);
      setNameError(undefined);
    },
    onSave: () => {
      const name = draft.name.trim();
      if (!name) {
        setNameError(EMPTY_NAME_ERROR);
        return;
      }
      const next = { ...draft, name };
      saveOrgBranding(next);
      setSaved(next);
      setDraft(next);
    },
  };
}
