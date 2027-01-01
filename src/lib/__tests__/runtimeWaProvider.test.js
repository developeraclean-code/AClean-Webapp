import { describe, expect, it } from "vitest";
import { validateRuntimeConfig } from "../../../server/runtime-config.mjs";

const env = {
  SUPABASE_URL: "https://db.invalid", SUPABASE_SERVICE_KEY: "fixture",
  SUPABASE_ANON_KEY: "fixture", INTERNAL_API_SECRET: "i".repeat(32),
  CRON_SECRET: "c".repeat(32), OWNER_PHONE: "628000000001",
  APP_URL: "https://app.invalid", ALLOWED_ORIGIN: "https://app.invalid",
};

describe("self-host startup with different WA providers", () => {
  it("starts without Fonnte credentials for another provider", () => {
    expect(validateRuntimeConfig({ ...env, WHACENTER_WEBHOOK_SECRET: "fixture" })).toBe(true);
    expect(validateRuntimeConfig({ ...env, WABLAS_WEBHOOK_SECRET: "fixture" })).toBe(true);
  });
  it("rejects short configured Fonnte and legacy webhook secrets", () => {
    expect(() => validateRuntimeConfig({ ...env, FONNTE_WEBHOOK_SECRET: "short" })).toThrow("FONNTE_WEBHOOK_SECRET");
    expect(() => validateRuntimeConfig({ ...env, WA_WEBHOOK_SECRET: "short" })).toThrow("WA_WEBHOOK_SECRET");
    expect(validateRuntimeConfig({ ...env, FONNTE_WEBHOOK_SECRET: "f".repeat(32) })).toBe(true);
  });
});
