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

/**
 * The ids of the inputs that can be wrong, so a turned-away Save can move
 * focus to the first one. NameCard gives its inputs these ids.
 */
export const PROJECT_BRANDING_FIELD_IDS = {
  projectName: "branding-project-name",
  projectShortName: "branding-project-short-name",
} as const;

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

/** A preview made from a chosen file, which has to be freed once nothing shows it. */
const isObjectUrl = (url: string | null): url is string => !!url?.startsWith("blob:");

/**
 * The edit state of Project settings › Branding & customization. The saved
 * values are the branding store's, the draft is what the fields show, and the
 * changed fields come from comparing the two, so undoing an edit by hand
 * drops it from the save bar. Save writes the draft to the branding store, so
 * the sidebar header and the browser tab show it. It doesn't guard leaving:
 * the tab holds this and the Theme card's draft and guards once for both.
 *
 * Errors show once a Save is turned away, and follow the typing from then on
 * until the save goes through or the changes are discarded. A turned-away
 * Save also moves focus to the first field that's wrong, so a keyboard or
 * screen reader user lands on it and hears its error.
 *
 * A chosen logo previews through an object URL. The hook keeps a list of
 * the ones it knows (the saved logo, if it's one, and every file chosen
 * here), and after each render frees any that neither the draft nor the saved
 * branding shows: one replaced, discarded or saved over. Closing the tab frees
 * all but the saved one, which the sidebar keeps showing for the session.
 * Working from what was rendered, rather than from the draft an event
 * handler saw, means two changes in one batch (a drop, then "Use the org
 * logo") can't leave one unfreed. Every draft update is functional for the
 * same reason.
 */
export function useProjectBrandingDraft() {
  const branding = useBranding();
  const saved = valuesOf(branding);
  const [draft, setDraft] = useState(saved);
  const [showErrors, setShowErrors] = useState(false);
  // The field a turned-away Save sends focus to, once its error shows. A new object each time, so each Save moves it
  const [focusRequest, setFocusRequest] = useState<{ field: keyof ProjectBrandingErrors }>();

  const changedFields = FIELDS.filter(([key]) => draft[key] !== saved[key]).map(([, label]) => label);
  const valid = Object.keys(validate(draft)).length === 0;

  // The object URLs this hook may free: the saved logo it started with, and every file chosen here
  const owned = useRef<Set<string> | null>(null);
  owned.current ??= new Set(isObjectUrl(saved.projectLogoUrl) ? [saved.projectLogoUrl] : []);

  // After each change, free the previews nothing shows anymore
  const shown = [draft.projectLogoUrl, saved.projectLogoUrl];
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
  const savedLogo = useRef(saved.projectLogoUrl);
  useEffect(() => {
    savedLogo.current = saved.projectLogoUrl;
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

  useEffect(() => {
    if (focusRequest) document.getElementById(PROJECT_BRANDING_FIELD_IDS[focusRequest.field])?.focus();
  }, [focusRequest]);

  const setLogo = (projectLogoUrl: string | null) => setDraft((current) => ({ ...current, projectLogoUrl }));

  return {
    /** The draft over the rest of the branding: what the preview and the Logo card show. */
    branding: { ...branding, ...draft },
    changedFields,
    /** Whether Save would go through: the name and short name pass. */
    valid,
    errors: showErrors ? validate(draft) : {},
    onChange: (field: ProjectBrandingTextField, value: string) =>
      setDraft((current) => ({ ...current, [field]: value })),
    onLogoFile: (file: File) => {
      const url = URL.createObjectURL(file);
      owned.current!.add(url);
      setLogo(url);
    },
    onUseOrgLogo: () => setLogo(null),
    onDiscard: () => {
      setDraft(saved);
      setShowErrors(false);
    },
    onSave: () => {
      const errors = validate(draft);
      // In the order the card shows them
      const first = (Object.keys(PROJECT_BRANDING_FIELD_IDS) as (keyof ProjectBrandingErrors)[]).find(
        (key) => errors[key],
      );
      if (first) {
        setShowErrors(true);
        setFocusRequest({ field: first });
        return;
      }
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
