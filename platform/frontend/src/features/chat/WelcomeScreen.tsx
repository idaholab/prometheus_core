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

/**
 * The idle state of the chat panel (Figma dashboard-home 131:161): a session
 * strip, a hero, and a grid of suggestion cards.
 *
 * Visuals come from the redesign's `HomeWelcome`; the content is real —
 * intro/suggestion copy from the backend `/api/config` payload, gated to the
 * Beginner chat profile exactly as the pre-redesign welcome screen was. The
 * intro falls back to `src/config.ts`; the cards and their title don't, so a
 * deployment that sets no `workflow-suggestions` shows none (PPLT-640). It renders *above* Chat's own composer, so
 * there is deliberately no input here: file uploads, the stop button, and the
 * upload-descriptor path all stay on the single real composer.
 */

import { Atom, Flame, Network, ShieldCheck, SplitSquareHorizontal } from "lucide-react";
import { chatIntro as fallbackIntro } from "@/config";
import { StatusPill } from "@/components/ui/StatusPill";
import { useChatType } from "./useChatType";
import { useGetConfigQuery } from "./chatApi";
import { SuggestionCard } from "./SuggestionCard";

// `config.workflow_suggestions` is a plain string[], so icons are decorative
// and cycled positionally rather than carried by the data.
const CARD_ICONS = [
  <Flame size={14} />,
  <Network size={14} />,
  <ShieldCheck size={14} />,
  <SplitSquareHorizontal size={14} />,
];

export function WelcomeScreen({ onSelect }: { onSelect: (text: string) => void }) {
  const [chatType] = useChatType();
  const { data: config } = useGetConfigQuery();
  const intro = config?.chat_intro || fallbackIntro;
  const suggestions = chatType === "Beginner" ? (config?.workflow_suggestions ?? []) : [];
  const suggestionTitle = suggestions.length > 0 ? config?.chat_suggestion_title : "";

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
      <div className="flex shrink-0 items-center justify-between px-6 pb-4 pt-6">
        <div>
          <p className="m-0 text-base font-bold text-base-content">New Session</p>
          <p className="m-0 text-xs text-content-subtle">Initialize reactor planner agent</p>
        </div>
        <StatusPill tone="neutral" label="Idle" />
      </div>

      <div className="flex flex-1 flex-col items-center justify-center gap-8 px-6 py-10">
        <div className="rounded-full border border-primary bg-tint-primary p-3">
          <Atom size={28} className="text-accent" />
        </div>
        <div className="max-w-md space-y-2 text-center">
          <h2 className="m-0 text-2xl font-bold text-base-content">{intro}</h2>
          {suggestionTitle && <p className="m-0 text-sm text-content-subtle">{suggestionTitle}</p>}
        </div>
        {suggestions.length > 0 && (
          <div className="grid w-full max-w-2xl grid-cols-1 gap-3 sm:grid-cols-2">
            {suggestions.map((suggestion, i) => (
              <SuggestionCard
                key={suggestion}
                icon={CARD_ICONS[i % CARD_ICONS.length]}
                title={suggestion}
                onClick={() => onSelect(suggestion)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
