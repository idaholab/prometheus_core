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

import { expect, test } from "vitest";
import { isAccepted, typeList } from "./fileTypes";

const file = (name: string, type: string) => new File([""], name, { type });

test("a file matches by extension, exact MIME type or MIME family, ignoring case", () => {
  expect(isAccepted(file("LOGO.SVG", ""), [".svg"])).toBe(true);
  expect(isAccepted(file("logo", "image/png"), ["image/png"])).toBe(true);
  expect(isAccepted(file("logo", "image/webp"), ["image/*"])).toBe(true);
  expect(isAccepted(file("logo.png", "image/png"), [" .PNG "])).toBe(true);
});

test("a file that matches nothing is turned away", () => {
  expect(isAccepted(file("photo.jpg", "image/jpeg"), [".svg", ".png", "image/png"])).toBe(false);
  expect(isAccepted(file("notes.txt", "text/plain"), ["image/*"])).toBe(false);
  expect(isAccepted(file("logo.png", "image/png"), [])).toBe(false);
});

test("the accepted extensions read as a list of words", () => {
  expect(typeList([".svg"])).toBe("SVG");
  expect(typeList([".svg", ".png", "image/png"])).toBe("SVG or PNG");
  expect(typeList([".svg", ".png", ".jpg"])).toBe("SVG, PNG, or JPG");
  expect(typeList([])).toBe("");
});

test("MIME types read as names too, without repeating an extension", () => {
  expect(typeList([".svg", "image/png"])).toBe("SVG or PNG");
  expect(typeList(["image/svg+xml", "image/png", ".PNG"])).toBe("SVG or PNG");
  expect(typeList(["image/*"])).toBe("any image");
  expect(typeList([".csv", "application/pdf", "image/*"])).toBe("CSV, PDF, or any image");
  expect(typeList(["application/vnd.ms-excel", "text/"])).toBe("");
});
