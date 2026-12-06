import { describe, it, expect } from "vitest";
import { checkPermission } from "../lib/rbac.js";

const RUN = "/api/run/0b6e6c3e-2f7a-4c1e-9d5f-1a2b3c4d5e6f";

describe("run routes access", () => {
  it("lets admins rename a run with POST (the middleware blocks PATCH)", () => {
    expect(checkPermission("POST", `${RUN}/rename`, "admin")).toBe(true);
    expect(checkPermission("POST", `${RUN}/rename`, "viewer")).toBe(false);
    expect(checkPermission("PATCH", RUN, "admin")).toBe(false);
  });

  it("keeps start, view and delete as before", () => {
    expect(checkPermission("POST", "/api/run", "admin")).toBe(true);
    expect(checkPermission("POST", "/api/run", "viewer")).toBe(false);
    expect(checkPermission("GET", RUN, "viewer")).toBe(true);
    expect(checkPermission("DELETE", RUN, "viewer")).toBe(false);
    expect(checkPermission("DELETE", RUN, "admin")).toBe(true);
    // Only the rename sub-route is open to POST
    expect(checkPermission("POST", `${RUN}/anything`, "admin")).toBe(false);
  });
});
