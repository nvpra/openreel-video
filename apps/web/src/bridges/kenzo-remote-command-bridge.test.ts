import { describe, expect, it } from "vitest";
import { validateKenzoToolArguments } from "./kenzo-remote-command-bridge";

describe("validateKenzoToolArguments", () => {
  const schema = {
    type: "object",
    required: ["clipId", "start"],
    additionalProperties: false,
    properties: {
      clipId: { type: "string", minLength: 1 },
      start: { type: "number", minimum: 0 },
      end: { type: "number", minimum: 0 },
      mode: { type: "string", enum: ["ripple", "overwrite"] },
      enabled: { type: "boolean" },
      points: { type: "array", items: { type: "integer", minimum: 0 } },
    },
  };

  it("accepts valid editor arguments", () => {
    expect(validateKenzoToolArguments({
      clipId: "clip-01",
      start: 2.5,
      mode: "ripple",
      enabled: true,
      points: [0, 1, 3],
    }, schema)).toBeNull();
  });

  it("rejects missing required fields", () => {
    expect(validateKenzoToolArguments({ clipId: "clip-01" }, schema)).toContain("start is required");
  });

  it("rejects unexpected properties", () => {
    expect(validateKenzoToolArguments({
      clipId: "clip-01", start: 1, admin: true,
    }, schema)).toContain("admin is not allowed");
  });

  it("rejects invalid enum values and nested array items", () => {
    expect(validateKenzoToolArguments({
      clipId: "clip-01", start: 1, mode: "force",
    }, schema)).toContain("mode is not an allowed value");
    expect(validateKenzoToolArguments({
      clipId: "clip-01", start: 1, points: [0, 1.5],
    }, schema)).toContain("points[1] must be integer");
  });

  it("rejects non-finite numbers and values below minimum", () => {
    expect(validateKenzoToolArguments({
      clipId: "clip-01", start: Number.NaN,
    }, schema)).toContain("must be number");
    expect(validateKenzoToolArguments({
      clipId: "clip-01", start: -1,
    }, schema)).toContain("below minimum");
  });
});
