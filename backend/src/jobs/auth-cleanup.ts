import pool from "../db/pool";
import { logger } from "../logger";
import { jobHealthTracker } from "./health-tracker";

/** Deletes expired auth_challenges and refresh_tokens to prevent table bloat. */
export class AuthCleanupService {
  private interval: NodeJS.Timeout | null = null;
  private isProcessing = false;

  start() {
    const intervalMs = Number(process.env.AUTH_CLEANUP_INTERVAL_MS ?? "3600000");
    logger.info({ intervalMs }, "Starting auth cleanup job");
    jobHealthTracker.registerJob("auth-cleanup", intervalMs);
    this.interval = setInterval(() => this.tick(), intervalMs);
    this.tick();
  }

  stop() {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
  }

  private async tick() {
    if (this.isProcessing) return;
    this.isProcessing = true;
    jobHealthTracker.markJobStart("auth-cleanup");
    try {
      await this.cleanupExpiredTokens();
      jobHealthTracker.markJobSuccess("auth-cleanup");
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error({ err: error }, "Auth cleanup tick failed");
      jobHealthTracker.markJobError("auth-cleanup", errorMessage);
    } finally {
      this.isProcessing = false;
    }
  }

  private async cleanupExpiredTokens(): Promise<void> {
    const challengeResult = await pool.query(
      "DELETE FROM auth_challenges WHERE expires_at < NOW() OR (used_at IS NOT NULL AND expires_at < NOW() + INTERVAL '1 day')",
    );
    logger.info({ deleted: challengeResult.rowCount }, "Deleted expired auth challenges");

    const tokenResult = await pool.query(
      "DELETE FROM refresh_tokens WHERE expires_at < NOW()",
    );
    logger.info({ deleted: tokenResult.rowCount }, "Deleted expired refresh tokens");
  }
}

export const authCleanup = new AuthCleanupService();
