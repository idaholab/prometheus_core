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

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { FormFieldControl, initialValues } from "@/components/ui/FormFieldControl";
import type { WorkflowInputField, WorkflowInputs } from "@/lib/api/types";
import { inputErrors, toWorkflowInputs } from "./runInputs";

/** The field's label with its unit, as "Coolant temperature (C)". */
const labelOf = (f: WorkflowInputField) => (f.unit ? `${f.label} (${f.unit})` : f.label);

/** Shown in an empty field: its placeholder, else its example. */
function withPlaceholder(f: WorkflowInputField): WorkflowInputField {
  if (f.placeholder || f.example === null || f.example === undefined) return f;
  return { ...f, placeholder: `e.g. ${String(f.example)}` };
}

/**
 * The inputs of one run, asked for before it starts: the required ones, then
 * the optional ones under "More options". The fields are the chat follow-up
 * form's (FormFieldControl). Run stays pressable: a Run with a field that
 * fails its check (runInputs.ts) doesn't run, shows each field's error under
 * it and moves focus to the first one, opening More options if it's there.
 * From then on the errors follow the typing. Its first field takes focus when
 * it opens. An optional input goes with the run only once the user has changed
 * it, so a select's first option or an unchecked box nobody touched isn't sent
 * as if they had chosen it.
 */
export function RunInputsForm({
  inputs,
  busy,
  onRun,
  onCancel,
}: {
  inputs: WorkflowInputs;
  /** The run is starting: Run shows it, and neither button can be pressed. */
  busy: boolean;
  /** The values given, by field id. */
  onRun: (values: Record<string, unknown>) => void;
  onCancel: () => void;
}) {
  const uid = useId();
  const all = [...inputs.required, ...inputs.optional];
  const [values, setValues] = useState(() => initialValues(all));
  // The ids of the fields the user has changed
  const [changed, setChanged] = useState<ReadonlySet<string>>(() => new Set());
  const [showErrors, setShowErrors] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // The field a turned-away Run sends focus to, once its error shows. A new object each time, so each Run moves it
  const [focusRequest, setFocusRequest] = useState<{ id: string }>();
  const formRef = useRef<HTMLFormElement>(null);

  // Prefixed, so they can't clash with a chat follow-up form asking for the same inputs on Home
  const elementId = (f: WorkflowInputField) => `${uid}-${f.id}`;
  const errors = showErrors ? inputErrors(all, values) : {};
  const moreId = `${uid}-more`;

  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>("input, select, textarea")?.focus();
  }, []);

  useEffect(() => {
    if (focusRequest) document.getElementById(focusRequest.id)?.focus();
  }, [focusRequest]);

  const field = (f: WorkflowInputField) => {
    const id = elementId(f);
    const error = errors[f.id];
    const describedBy = [error && `${id}-error`, f.help && `${id}-help`].filter(Boolean).join(" ");
    return (
      <div key={f.id} className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-xs leading-4 font-medium text-base-content">
          {labelOf(f)}
        </label>
        <FormFieldControl
          field={withPlaceholder(f)}
          id={id}
          value={values[f.id]}
          disabled={busy}
          invalid={Boolean(error)}
          describedBy={describedBy}
          onChange={(value) => {
            setValues((current) => ({ ...current, [f.id]: value }));
            setChanged((current) => new Set(current).add(f.id));
          }}
        />
        {/* Always there, so a screen reader reads out an error as it comes and goes */}
        <p
          id={`${id}-error`}
          aria-live="polite"
          // Visually hidden while empty, but still in the accessibility tree, so it stays a live region
          className="m-0 text-xs leading-4 text-error-ink empty:sr-only"
        >
          {error}
        </p>
        {f.help && (
          <p id={`${id}-help`} className="m-0 text-xs leading-4 text-content-subtle">
            {f.help}
          </p>
        )}
      </div>
    );
  };

  return (
    <form
      ref={formRef}
      aria-label="Run inputs"
      // The checks are ours, so the browser's own (a number's min and max) don't block Run
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        // While busy, Run and the fields are disabled, so nothing submits again
        event.preventDefault();
        const found = inputErrors(all, values);
        const first = all.find((f) => found[f.id]);
        if (first) {
          setShowErrors(true);
          if (inputs.optional.includes(first)) setMoreOpen(true);
          setFocusRequest({ id: elementId(first) });
          return;
        }
        onRun(
          toWorkflowInputs(
            all.filter((f) => f.required || changed.has(f.id)),
            values,
          ),
        );
      }}
    >
      <SectionLabel as="h3">Run Inputs</SectionLabel>
      {inputs.required.map(field)}
      {inputs.optional.length > 0 && (
        <>
          <Button
            label="More options"
            icon={<ChevronDown className={moreOpen ? "rotate-180" : undefined} />}
            iconPosition="right"
            variant="ghost"
            size="sm"
            ariaExpanded={moreOpen}
            ariaControls={moreId}
            onClick={() => setMoreOpen((open) => !open)}
            className="self-start"
          />
          <div id={moreId} hidden={!moreOpen} className="flex flex-col gap-3">
            {inputs.optional.map(field)}
          </div>
        </>
      )}
      <div className="grid grid-cols-2 gap-2.5">
        <Button label="Cancel" outline wide disabled={busy} onClick={onCancel} />
        <Button label="Run" variant="primary" wide type="submit" loading={busy} />
      </div>
    </form>
  );
}
