import { defaultDeps, type Env } from "./env";
import { handleFetch } from "./routes";

export default {
  fetch: (req, env) => handleFetch(req, env, defaultDeps(env)),
} satisfies ExportedHandler<Env>;
