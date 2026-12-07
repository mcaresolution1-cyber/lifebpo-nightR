import { config } from "dotenv";

// Scripts read the same env files as Next.js: .env.local first, then .env.
config({ path: [".env.local", ".env"], quiet: true });
