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

import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import { buttonClassName, type ButtonSize, type ButtonStyle } from "./buttonStyle";

export type { ButtonSize, ButtonStyle, ButtonVariant } from "./buttonStyle";

/** Icon and spinner box per button size. The icon's SVG is stretched to fill
 * it (a class beats lucide's width/height attributes), so callers needn't
 * pass `size` to the icon. */
const ICON_SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: "size-3",
  sm: "size-4.5",
  md: "size-5",
  lg: "size-6",
};

/** Padding on the icon side of an icon-and-text button, about 3/4 of DaisyUI's
 * `--btn-p`. Even padding looks wider next to an icon than next to text, since
 * the icon is lighter and its SVG has empty space at its edges. */
const ICON_SIDE_PADDING_CLASSES: Record<ButtonSize, { left: string; right: string }> = {
  xs: { left: "ps-1.5", right: "pe-1.5" },
  sm: { left: "ps-2.5", right: "pe-2.5" },
  md: { left: "ps-3", right: "pe-3" },
  lg: { left: "ps-4", right: "pe-4" },
};

const TOOLTIP_PLACEMENT_CLASSES = {
  top: "tooltip-top",
  bottom: "tooltip-bottom",
  left: "tooltip-left",
  right: "tooltip-right",
} as const;

export type ButtonTooltipPlacement = keyof typeof TOOLTIP_PLACEMENT_CLASSES;

interface ButtonCommonProps extends ButtonStyle {
  onClick?: () => void;
  /**
   * Route to open on click, after `onClick` if both are set. Use a path from
   * app/paths.ts. A button with `navTo` must render inside the router.
   */
  navTo?: string;
  /**
   * Makes it a download: a real link to `href` with the `download` attribute,
   * saved as `filename`, so the browser's own link actions (Save link as, copy
   * link) work too. Not with `navTo`, `type`, `loading` or `disabled`.
   */
  download?: { href: string; filename: string };
  disabled?: boolean;
  /** Swaps the icon (or, with no icon, leads the label) for a spinner. */
  loading?: boolean;
  type?: "button" | "submit" | "reset";
  /** Layout only (margins, positioning); styling comes from the props above. */
  className?: string;
  /** For a button that shows and hides a panel: whether it is open, and the panel's id. */
  ariaExpanded?: boolean;
  ariaControls?: string;
}

interface TextButtonProps extends ButtonCommonProps {
  /** Visible text, which starts the accessible name unless `ariaLabel` overrides it. */
  label: string;
  /**
   * Read after `label` by screen readers only, e.g. the row the button acts
   * on. The one way to add context to a text button's name.
   */
  srLabel?: string;
  icon?: ReactNode;
  iconPosition?: "left" | "right";
  /**
   * Overrides the name when the label alone is ambiguous ("Copy" beside a
   * JSON file). Keep the label's words in it.
   */
  ariaLabel?: string;
  shape?: never;
  tooltipPlacement?: never;
  tooltip?: never;
  muted?: never;
}

interface IconButtonProps extends ButtonCommonProps {
  label?: never;
  icon: ReactNode;
  iconPosition?: never;
  /**
   * The button's name, also shown as the hover/focus tooltip unless
   * `tooltip={false}`. With `srLabel` the name is `${ariaLabel} ${srLabel}`
   * and the tooltip stays `ariaLabel`.
   */
  ariaLabel: string;
  /** Read after `ariaLabel` by screen readers only, e.g. the row the button acts on. */
  srLabel?: string;
  shape?: "square" | "circle";
  tooltipPlacement?: ButtonTooltipPlacement;
  /**
   * Show ariaLabel as a hover and focus tooltip. Default true. Pass false when
   * the button sits beside the value it acts on (Figma F.3 key copy). No app
   * code passes it yet; the Signing keys Key ID cell (PPLT-291) is the first
   * planned caller.
   */
  tooltip?: boolean;
  /**
   * Ghost only: dim the icon to 60% until hover (default). Pass `false` for a
   * one-off button outside an icon toolbar, e.g. the header bell.
   */
  muted?: boolean;
}

type ButtonProps = TextButtonProps | IconButtonProps;

/**
 * App-wide button on DaisyUI's `btn`. Pass `label` for a text button (with an
 * optional `icon`), or `icon` + `ariaLabel` for an icon-only one, which gets
 * a tooltip so its meaning isn't hidden from sighted users.
 *
 * Ghost icon buttons follow the rail style: muted until hovered (unless
 * `muted={false}`), primary only when `active`.
 *
 * With `download`, it renders as a download link that looks the same.
 */
export function Button(props: ButtonProps) {
  // Only a button with navTo uses the router, so the rest render anywhere
  // (tests, the dev review pages) without one.
  if (props.navTo) return <NavButton {...props} navTo={props.navTo} />;
  return <ButtonView {...props} />;
}

function NavButton(props: ButtonProps & { navTo: string }) {
  const navigate = useNavigate();
  const { onClick, navTo } = props;
  return (
    <ButtonView
      {...props}
      onClick={() => {
        onClick?.();
        void navigate(navTo);
      }}
    />
  );
}

function ButtonView(props: ButtonProps) {
  const {
    label,
    srLabel,
    icon,
    variant,
    size = "md",
    onClick,
    active = false,
    wide = false,
    disabled = false,
    loading = false,
    type = "button",
    className = "",
    ariaExpanded,
    ariaControls,
    download,
  } = props;
  const iconOnly = label === undefined;

  const iconSize = ICON_SIZE_CLASSES[size];
  const iconSlot = loading ? (
    <span className={`loading loading-spinner ${iconSize}`} aria-hidden />
  ) : icon ? (
    <span className={`flex shrink-0 [&>svg]:size-full ${iconSize}`} aria-hidden>
      {icon}
    </span>
  ) : null;

  // Ghost icon buttons use the rail style in place of btn-active
  const ghostState =
    iconOnly && variant === "ghost"
      ? active
        ? "bg-tint-primary-strong text-primary-ink"
        : props.muted === false
          ? ""
          : "text-content-subtle hover:text-base-content"
      : undefined;

  const shape = iconOnly
    ? props.shape === "circle"
      ? "btn-circle"
      : "btn-square"
    : iconSlot && ICON_SIDE_PADDING_CLASSES[size][props.iconPosition ?? "left"];

  const classes = [buttonClassName(props, { shape, state: ghostState }), className].filter(Boolean).join(" ");

  // The visible label, or the tooltip's ariaLabel, always starts the accessible
  // name (WCAG 2.5.3, label in name). aria-label overrides content, so an icon
  // button's srLabel goes into it rather than into an sr-only span.
  const text = (
    <>
      {label}
      {!iconOnly && srLabel && <span className="sr-only"> {srLabel}</span>}
    </>
  );
  const name = iconOnly && srLabel ? `${props.ariaLabel} ${srLabel}` : props.ariaLabel;

  const content =
    props.iconPosition === "right" ? (
      <>
        {text}
        {iconSlot}
      </>
    ) : (
      <>
        {iconSlot}
        {text}
      </>
    );

  const button = download ? (
    <a
      href={download.href}
      download={download.filename}
      className={classes}
      onClick={onClick}
      aria-label={iconOnly ? name : undefined}
    >
      {content}
    </a>
  ) : (
    <button
      type={type}
      className={classes}
      onClick={onClick}
      disabled={disabled || loading}
      aria-label={iconOnly ? name : props.ariaLabel}
      aria-pressed={active || undefined}
      aria-busy={loading || undefined}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
    >
      {content}
    </button>
  );

  if (!iconOnly || props.tooltip === false) return button;

  // The tooltip lives on a wrapper: DaisyUI shows it on hover or when anything
  // inside has keyboard focus, and a disabled button gets no hover of its own.
  return (
    <span
      className={`tooltip ${TOOLTIP_PLACEMENT_CLASSES[props.tooltipPlacement ?? "top"]} ${wide ? "w-full" : ""}`}
      data-tip={props.ariaLabel}
    >
      {button}
    </span>
  );
}
