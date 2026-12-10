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

// What the rest of the app may import from features/user-approval. Anything else
// in this folder is internal to it.
// Components read and answer through the hooks; `approvalStore` is for chat, whose
// connect()/disconnect() subscribe it to the event stream through approvalStore.connect()
// and approvalStore.disconnect() and whose sign-out calls clear(), and for tests that seed it.
export { approvalStore, useAnswerApproval, useApprovals } from "./store";
export type { ApprovalDecision, ApprovalEntry, ApprovalMap } from "./store";
export { ApprovalCard } from "./ApprovalCard";
export { ApprovalToasts } from "./ApprovalToasts";
