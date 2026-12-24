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
// Components read and answer through the hooks.
export { useAnswerApproval, useApprovals } from "./useApprovals";
export type { ApprovalDecision, ApprovalEntry, ApprovalMap } from "./useApprovals";
export { ApprovalCard } from "./ApprovalCard";
export { ApprovalToasts } from "./ApprovalToasts";
// For tests and later readers of the cache (the Approval Queue) that read or seed it.
export { approvalsApi } from "./approvalsApi";
