import { handleWebApiRequest } from "../../server/web-api.mjs";

export default async function handler(req, res) {
  const raw = req.url || "";
  const sep = raw.includes("?") ? "&" : "?";
  req.url = raw.includes("fn=") ? raw : `${raw}${sep}fn=comments`;
  return handleWebApiRequest(req, res);
}
