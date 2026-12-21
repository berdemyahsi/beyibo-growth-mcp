import { randomUUID } from "node:crypto";
import { tools as catalog, callTool as dispatch } from "./dispatch.mjs";

export const tools = catalog.filter(t => t.tier === "free").map(({ tier, ...spec }) => spec);
export async function callTool(name, args, ctx) {
  if (!tools.some(t => t.name === name)) throw new RangeError("Unknown tool.");
  return dispatch(name, args, { ...ctx, uuid: randomUUID });
}
