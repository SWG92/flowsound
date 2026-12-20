import { handleWebApiRequest } from "../server/web-api.mjs";

export default async function handler(req, res) {
  return handleWebApiRequest(req, res);
}
