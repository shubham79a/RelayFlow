import { Router } from "express";
import { toolRegistry } from "./registry.js";

export const toolRouter = Router();

toolRouter.get("/", (_req, res) => {
  res.json({ tools: toolRegistry.listDescriptors() });
});
