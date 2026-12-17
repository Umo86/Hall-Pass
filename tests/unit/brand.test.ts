import { afterEach, describe, expect, it, vi } from "vitest";

describe("HallPass branding", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each([undefined, "  ", "Hall Pass", " Hall  Pass "])(
    "uses HallPass for empty or legacy configuration (%s)",
    async (name) => {
      vi.stubEnv("NEXT_PUBLIC_BRAND_NAME", name);
      const { brandName, organisationBrand } = await import("@/lib/config");
      expect(brandName).toBe("HallPass");
      expect(organisationBrand("Hall Pass")).toBe("HallPass");
      expect(organisationBrand("HallPass")).toBe("HallPass");
    },
  );

  it("preserves custom installation and organisation names", async () => {
    vi.stubEnv("NEXT_PUBLIC_BRAND_NAME", " Events HQ ");
    const { brandName, organisationBrand } = await import("@/lib/config");
    expect(brandName).toBe("Events HQ");
    expect(organisationBrand("Hall Pass")).toBe("Events HQ");
    expect(organisationBrand(null)).toBe("Events HQ");
    expect(organisationBrand(" Hall Pass Exhibitions ")).toBe("Hall Pass Exhibitions");
  });
});
