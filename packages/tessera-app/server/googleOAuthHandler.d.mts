import type { IncomingMessage, ServerResponse } from "node:http";

export function handleGoogleOAuthRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean>;
