import request from "supertest";
import app from "../index";

describe("API security headers", () => {
  it("sets protective headers without exposing Express", async () => {
    const response = await request(app).get("/health");
    expect(response.headers["x-powered-by"]).toBeUndefined();
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["strict-transport-security"]).toContain("max-age=");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
  });
});
