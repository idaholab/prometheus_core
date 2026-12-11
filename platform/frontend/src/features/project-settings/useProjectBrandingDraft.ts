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
import { type Branding, setBranding, useBranding } from "@/features/shell";
import { useLeaveGuard } from "@/lib/useLeaveGuard";

/** What Project settings › Branding & customization edits: the project's part of the branding. */
export type ProjectBrandingValues = Pick<
  Branding,
  "projectName" | "projectShortName" | "projectTagline" | "projectLogoUrl"
>;

/** The fields typed into on the Name card. */
export type ProjectBrandingTextField = "projectName" | "projectShortName" | "projectTagline";

/** The fields that can be wrong, and what's wrong with each. */
export type ProjectBrandingErrors = Partial<Record<"projectName" | "projectShortName", string>>;

/**
 * The most characters a short name can have. It's for where space is tight:
 * the browser tab, and the collapsed rail, which is 64px wide with 8px
 * padding each side, so 48px inside. In the sidebar's org label style (10px
 * bold, widest tracking) a capital takes about 8px, so 6 fit.
 */
export const SHORT_NAME_MAX = 6;

export const EMPTY_NAME_ERROR = "Enter the project's name.";
export const EMPTY_SHORT_NAME_ERROR = "Enter a short name.";
export const LONG_SHORT_NAME_ERROR = `Keep the short name to ${SHORT_NAME_MAX} characters or fewer.`;

/** Each field's label as the save bar names it, in the order the cards show. */
const FIELDS: [keyof ProjectBrandingValues, string][] = [
  ["projectName", "Project name"],
  ["projectShortName", "Short name"],
  ["projectTagline", "Tagline"],
  ["projectLogoUrl", "Logo"],
];

const valuesOf = (branding: Branding): ProjectBrandingValues => ({
  projectName: branding.projectName,
  projectShortName: branding.projectShortName,
  projectTagline: branding.projectTagline,
  projectLogoUrl: branding.projectLogoUrl,
});

function validate({ projectName, projectShortName }: ProjectBrandingValues): ProjectBrandingErrors {
  const errors: ProjectBrandingErrors = {};
  if (!projectName.trim()) errors.projectName = EMPTY_NAME_ERROR;
  const shortName = projectShortName.trim();
  if (!shortName) errors.projectShortName = EMPTY_SHORT_NAME_ERROR;
  else if (shortName.length > SHORT_NAME_MAX) errors.projectShortName = LONG_SHORT_NAME_ERROR;
  return errors;
}

/** A preview made from a chosen file, which this hook made and has to free. */
const isObjectUrl = (url: string | null): url is string => !!url?.startsWith("blob:");

/** Frees a preview unless it's `keep`, the one still shown. */
function release(url: string | null, keep: string | null) {
  if (isObjectUrl(url) && url !== keep) URL.revokeObjectURL(url);
}

/**
 * The edit state of Project settings › Branding & customization. The saved
 * values are the branding store's, the draft is what the fields show, and the
 * changed fields come from comparing the two, so undoing an edit by hand
 * drops it from the save bar. Save writes the draft to the branding store, so
 * the sidebar header and the browser tab show it. While anything is unsaved,
 * leaving the page asks first.
 *
 * Errors show once a Save is turned away, and follow the typing from then on
 * until the save goes through or the changes are discarded.
 *
 * A chosen logo previews through an object URL. It's freed once it's
 * replaced, discarded or the tab unmounts, unless it was saved: then the
 * sidebar shows it for the rest of the session.
 */
export function useProjectBrandingDraft() {
  const branding = useBranding();
  const saved = valuesOf(branding);
  const [draft, setDraft] = useState(saved);
  const [showErrors, setShowErrors] = useState(false);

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
      release(draft.projectLogoUrl, saved.projectLogoUrl);
    },
    [],
  );

  const setLogo = (projectLogoUrl: string | null) => {
    release(draft.projectLogoUrl, saved.projectLogoUrl);
    setDraft({ ...draft, projectLogoUrl });
  };

  return {
    /** The draft over the rest of the branding: what the preview and the Logo card show. */
    branding: { ...branding, ...draft },
    changedFields,
    errors: showErrors ? validate(draft) : {},
    onChange: (field: ProjectBrandingTextField, value: string) => setDraft({ ...draft, [field]: value }),
    onLogoFile: (file: File) => setLogo(URL.createObjectURL(file)),
    onUseOrgLogo: () => setLogo(null),
    onDiscard: () => {
      release(draft.projectLogoUrl, saved.projectLogoUrl);
      setDraft(saved);
      setShowErrors(false);
    },
    onSave: () => {
      if (Object.keys(validate(draft)).length > 0) {
        setShowErrors(true);
        return;
      }
      // The saved logo this replaces isn't shown anywhere anymore
      release(saved.projectLogoUrl, draft.projectLogoUrl);
      const next = {
        ...draft,
        projectName: draft.projectName.trim(),
        projectShortName: draft.projectShortName.trim(),
        projectTagline: draft.projectTagline.trim(),
      };
      setBranding(next);
      setDraft(next);
      setShowErrors(false);
    },
  };
}
