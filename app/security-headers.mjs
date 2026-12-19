function origin(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ["http:", "https:", "ws:", "wss:"].includes(url.protocol) ? url.origin : null;
  } catch {
    return null;
  }
}

export function securityHeaders(env = process.env) {
  const origins = [env.NEXT_PUBLIC_RPC_URL, env.NEXT_PUBLIC_INDEXER_URL,
    env.NEXT_PUBLIC_BACKEND_URL, env.NEXT_PUBLIC_IPFS_GATEWAY]
    .map(origin).filter(Boolean);
  const websocketOrigins = origins.map((value) => value.replace(/^http:/, "ws:").replace(/^https:/, "wss:"));
  const connect = ["'self'", "https://soroban-testnet.stellar.org", "https://soroban-rpc.mainnet.stellar.gateway.fm",
    "https://rpc-futurenet.stellar.org", "https://horizon.stellar.org", "https://horizon-testnet.stellar.org",
    "https://horizon-futurenet.stellar.org", "https://ipfs.io", "https://*.walletconnect.com",
    "wss://*.walletconnect.com", ...origins, ...websocketOrigins];
  if (env.NODE_ENV === "development") connect.push("http://localhost:3001", "ws://localhost:3001");
  const csp = [
    "default-src 'self'", "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'",
    "script-src 'self' 'unsafe-inline'" + (env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""),
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:",
    "font-src 'self' data:", "frame-src 'self' https://albedo.link https://*.walletconnect.com", `connect-src ${[...new Set(connect)].join(" ")}`,
  ].join("; ");
  return [
    { key: "Content-Security-Policy", value: csp },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  ];
}
