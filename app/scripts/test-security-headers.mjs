import assert from "node:assert/strict";
import { securityHeaders } from "../security-headers.mjs";

const values = Object.fromEntries(securityHeaders({
  NODE_ENV: "production",
  NEXT_PUBLIC_RPC_URL: "https://rpc.example.test/rpc",
  NEXT_PUBLIC_INDEXER_URL: "https://index.example.test/api",
  NEXT_PUBLIC_BACKEND_URL: "https://backend.example.test",
  NEXT_PUBLIC_IPFS_GATEWAY: "https://gateway.example.test/ipfs/",
}).map(({ key, value }) => [key, value]));
for (const source of ["https://rpc.example.test", "https://index.example.test", "https://backend.example.test", "https://gateway.example.test", "wss://index.example.test", "https://albedo.link"]) {
  assert.ok(values["Content-Security-Policy"].includes(source), source);
}
assert.ok(values["Content-Security-Policy"].includes("frame-ancestors 'none'"));
assert.equal(values["X-Frame-Options"], "DENY");
assert.equal(values["X-Content-Type-Options"], "nosniff");
assert.equal(values["Referrer-Policy"], "strict-origin-when-cross-origin");
assert.ok(!values["Content-Security-Policy"].includes("'unsafe-eval'"));
