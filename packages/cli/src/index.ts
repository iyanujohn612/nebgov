#!/usr/bin/env node

import { createProgram } from "./program.js";

const program = createProgram();

program.parseAsync(process.argv).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exit(1);
});
