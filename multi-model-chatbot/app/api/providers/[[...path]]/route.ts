import { env } from "cloudflare:workers";
import { providers } from "../../../../server/providers";
import type { Env } from "../../../../server/core";
export const GET = (request: Request) =>
  providers(request, env as unknown as Env);
export const POST = GET;
export const PUT = GET;
export const DELETE = GET;
