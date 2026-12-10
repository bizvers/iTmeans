// Words ready for detail, for the "contribute" page (public: the word files are public too).
import { contributeData } from "../../lib/contribute";

export const prerender = true;

export function GET() {
  return new Response(JSON.stringify(contributeData()), { headers: { "content-type": "application/json; charset=utf-8" } });
}
