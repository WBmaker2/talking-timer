import { describe, expect, it } from "vitest";
import { classifyWorkerInstall } from "../../src/platform/service-worker";

describe("classifyWorkerInstall", () => {
  it("ignores states other than installed", () => {
    expect(classifyWorkerInstall("installing", false, false)).toBe("ignore");
    expect(classifyWorkerInstall("activating", true, true)).toBe("ignore");
    expect(classifyWorkerInstall("activated", true, true)).toBe("ignore");
    expect(classifyWorkerInstall("redundant", true, true)).toBe("ignore");
  });

  it("activates immediately on first install (no controller at load)", () => {
    expect(classifyWorkerInstall("installed", false, false)).toBe("activate-first");
    expect(classifyWorkerInstall("installed", false, true)).toBe("activate-first");
  });

  it("offers an update when a page that already had a controller gets a new worker", () => {
    expect(classifyWorkerInstall("installed", true, true)).toBe("offer-update");
  });

  it("does not offer an update without a controlling worker", () => {
    expect(classifyWorkerInstall("installed", true, false)).toBe("ignore");
  });
});
