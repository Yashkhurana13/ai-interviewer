import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../generated/prisma/client";
import { configuration } from "./config";

const globalDatabase = globalThis as unknown as { protoDatabase?: PrismaClient };
export function database() {
  return globalDatabase.protoDatabase ??= new PrismaClient({
    adapter: new PrismaPg({ connectionString: configuration().DATABASE_URL }),
  });
}
