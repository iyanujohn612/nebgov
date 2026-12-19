import request from "supertest";
import app from "../index";
import pool from "../db/pool";

describe("Security Routes", () => {
  beforeEach(async () => {
    // Clean up test data
    await pool.query("DELETE FROM security_alerts");
  });

  afterAll(async () => {
    await pool.query("DELETE FROM security_alerts");
    await pool.end();
  });

  describe("GET /security/alerts", () => {
    it("should return all security alerts", async () => {
      // Insert test alerts
      await pool.query(
        "INSERT INTO security_alerts (severity, description, resolved) VALUES ($1, $2, $3)",
        ["HIGH", "Test alert 1", false]
      );
      await pool.query(
        "INSERT INTO security_alerts (severity, description, resolved) VALUES ($1, $2, $3)",
        ["CRITICAL", "Test alert 2", true]
      );

      const response = await request(app)
        .get("/security/alerts")
        .expect(200);

      expect(response.body).toHaveLength(2);
      expect(response.body[0].description).toBe("Test alert 2");
      expect(response.body[1].description).toBe("Test alert 1");
    });

    it("should filter alerts by severity", async () => {
      await pool.query(
        "INSERT INTO security_alerts (severity, description, resolved) VALUES ($1, $2, $3)",
        ["HIGH", "Test alert 1", false]
      );
      await pool.query(
        "INSERT INTO security_alerts (severity, description, resolved) VALUES ($1, $2, $3)",
        ["CRITICAL", "Test alert 2", false]
      );

      const response = await request(app)
        .get("/security/alerts?severity=HIGH")
        .expect(200);

      expect(response.body).toHaveLength(1);
      expect(response.body[0].severity).toBe("HIGH");
    });

    it("should filter alerts by resolved status", async () => {
      await pool.query(
        "INSERT INTO security_alerts (severity, description, resolved) VALUES ($1, $2, $3)",
        ["HIGH", "Test alert 1", false]
      );
      await pool.query(
        "INSERT INTO security_alerts (severity, description, resolved) VALUES ($1, $2, $3)",
        ["HIGH", "Test alert 2", true]
      );

      const response = await request(app)
        .get("/security/alerts?resolved=false")
        .expect(200);

      expect(response.body).toHaveLength(1);
      expect(response.body[0].resolved).toBe(false);
    });

    it("should respect limit parameter", async () => {
      for (let i = 0; i < 5; i++) {
        await pool.query(
          "INSERT INTO security_alerts (severity, description, resolved) VALUES ($1, $2, $3)",
          ["HIGH", `Test alert ${i}`, false]
        );
      }

      const response = await request(app)
        .get("/security/alerts?limit=3")
        .expect(200);

      expect(response.body).toHaveLength(3);
    });
  });

  describe("GET /security/stats", () => {
    it("should return security statistics", async () => {
      await pool.query(
        "INSERT INTO security_alerts (severity, description, resolved) VALUES ($1, $2, $3)",
        ["HIGH", "Test alert 1", false]
      );
      await pool.query(
        "INSERT INTO security_alerts (severity, description, resolved) VALUES ($1, $2, $3)",
        ["CRITICAL", "Test alert 2", true]
      );

      const response = await request(app)
        .get("/security/stats")
        .expect(200);

      expect(response.body).toHaveProperty("total");
      expect(response.body).toHaveProperty("unresolved");
      expect(response.body).toHaveProperty("bySeverity");
      expect(response.body.total).toBe(2);
      expect(response.body.unresolved).toBe(1);
    });
  });

  describe("POST /security/alerts/:id/resolve", () => {
    let alertId: number;

    beforeEach(async () => {
      const result = await pool.query(
        "INSERT INTO security_alerts (severity, description, resolved) VALUES ($1, $2, $3) RETURNING id",
        ["HIGH", "Test alert", false]
      );
      alertId = result.rows[0].id;
    });

    it("should return 403 when ADMIN_SECRET is not provided", async () => {
      const response = await request(app)
        .post(`/security/alerts/${alertId}/resolve`)
        .expect(403);

      expect(response.body.error).toContain("Admin authorization required");
    });

    it("should return 403 when invalid ADMIN_SECRET is provided", async () => {
      const response = await request(app)
        .post(`/security/alerts/${alertId}/resolve`)
        .set("ADMIN_SECRET", "wrong-secret")
        .expect(403);

      expect(response.body.error).toContain("Admin authorization required");
    });

    it("should return 403 when empty ADMIN_SECRET is provided", async () => {
      const response = await request(app)
        .post(`/security/alerts/${alertId}/resolve`)
        .set("ADMIN_SECRET", "")
        .expect(403);

      expect(response.body.error).toContain("Admin authorization required");
    });

    it("should return 401 if admin middleware not configured", async () => {
      // Test without setting ADMIN_SECRET env var
      delete process.env.ADMIN_SECRET;

      const response = await request(app)
        .post(`/security/alerts/${alertId}/resolve`)
        .set("ADMIN_SECRET", "test-secret")
        .expect(503);

      expect(response.body.error).toContain("ADMIN_SECRET is not configured");
    });

    it("should resolve an alert when authorized", async () => {
      // Set a test ADMIN_SECRET
      process.env.ADMIN_SECRET = "test-admin-secret";

      const response = await request(app)
        .post(`/security/alerts/${alertId}/resolve`)
        .set("ADMIN_SECRET", "test-admin-secret")
        .expect(200);

      expect(response.body.id).toBe(alertId);
      expect(response.body.resolved).toBe(true);
      expect(response.body.resolved_by).toBe("admin");
      expect(response.body.resolved_at).toBeDefined();

      // Clean up
      delete process.env.ADMIN_SECRET;
    });

    it("should return 404 for non-existent alert", async () => {
      process.env.ADMIN_SECRET = "test-admin-secret";

      const response = await request(app)
        .post("/security/alerts/99999/resolve")
        .set("ADMIN_SECRET", "test-admin-secret")
        .expect(404);

      expect(response.body.error).toBe("Alert not found");

      delete process.env.ADMIN_SECRET;
    });

    it("should handle admin secret passed in X-ADMIN-SECRET header", async () => {
      process.env.ADMIN_SECRET = "test-admin-secret";

      const response = await request(app)
        .post(`/security/alerts/${alertId}/resolve`)
        .set("X-ADMIN-SECRET", "test-admin-secret")
        .expect(200);

      expect(response.body.resolved).toBe(true);

      delete process.env.ADMIN_SECRET;
    });
  });

  describe("GET /security/guardian-log", () => {
    it("should return guardian veto history with pagination", async () => {
      const response = await request(app)
        .get("/security/guardian-log")
        .expect(200);

      expect(response.body).toHaveProperty("data");
      expect(response.body).toHaveProperty("pagination");
      expect(response.body.pagination).toHaveProperty("page");
      expect(response.body.pagination).toHaveProperty("limit");
      expect(response.body.pagination).toHaveProperty("total");
      expect(response.body.pagination).toHaveProperty("total_pages");
    });

    it("should respect page and limit parameters", async () => {
      const response = await request(app)
        .get("/security/guardian-log?page=1&limit=10")
        .expect(200);

      expect(response.body.pagination.page).toBe(1);
      expect(response.body.pagination.limit).toBe(10);
    });
  });
});
