// The optional template database is not configured for the portfolio preview.
declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
  }
}
