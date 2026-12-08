import { env } from "cloudflare:workers";
import { chat } from "../../../../server/chat";
import type { Env } from "../../../../server/core";
export const POST = (request: Request) => chat(request, env as unknown as Env);
