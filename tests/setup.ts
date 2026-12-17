import os from "node:os";
import path from "node:path";
import fs from "node:fs";

const mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), "fd-test-media-"));
Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/firas_test?host=/tmp",
  SESSION_SECRET: "test-session-secret-0123456789",
  MEDIA_DIR: mediaDir,
  PUBLIC_BASE_URL: "https://test.example.com",
  META_ACCESS_TOKEN: "test-meta-token-should-never-leak",
  IG_USER_ID: "17841423846852472",
  IG_USERNAME: "firasdigital_dental",
  ANTHROPIC_API_KEY: "",
  SCHEDULER_ENABLED: "false",
});
